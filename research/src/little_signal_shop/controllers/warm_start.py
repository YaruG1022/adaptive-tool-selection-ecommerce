"""Provide matched actors with supervised or uniform starting policies."""

from collections.abc import Sequence
from dataclasses import asdict
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path

import torch
from torch import Tensor, nn

from ..environment import Action, EnvironmentConfig, Observation
from ..experiments.paired_advantage import (
    _FEATURES, _LEARNING_SEEDS, _TARGET_SCALE, _can_buy_both, _features, _network,
)
from .dqn import ACTION_ORDER


class WarmStartPolicy(nn.Module):
    """Learn action scores relative to a fixed supervised or uniform prior."""

    def __init__(
        self, config: EnvironmentConfig, networks: Sequence[nn.Sequential], margin_cents: int,
        supervised_id: str | None,
    ) -> None:
        super().__init__()
        self.config = config
        self.supervised_id = supervised_id
        self.margin = margin_cents / _TARGET_SCALE
        self.teacher = nn.ModuleList(networks).requires_grad_(False)
        self.teacher.eval()
        self.residual = nn.Sequential(nn.Linear(_FEATURES, 32), nn.Tanh(), nn.Linear(32, len(ACTION_ORDER)))
        nn.init.zeros_(self.residual[-1].weight)
        nn.init.zeros_(self.residual[-1].bias)

    @classmethod
    def from_scratch(cls, config: EnvironmentConfig) -> "WarmStartPolicy":
        # Match the RNG draws of the supervised architecture so the trainable weights
        # and first sampling RNG state match within each paired training seed.
        for _ in _LEARNING_SEEDS:
            _network()
        return cls(config, (), 0, None)

    @classmethod
    def from_supervised(cls, directory: Path, config: EnvironmentConfig) -> "WarmStartPolicy":
        directory = Path(directory)
        selection = json.loads((directory / "selection.json").read_text(encoding="utf-8"))
        if selection["environment"] != asdict(config):
            raise ValueError("warm-start environment does not match the supervised selection")
        weights = (directory / "weights.pt").read_bytes()
        digest = sha256(weights).hexdigest()
        if digest != selection["weights_sha256"]:
            raise ValueError("supervised starting weights failed exact checkpoint verification")
        networks = []
        for state in torch.load(BytesIO(weights), map_location="cpu", weights_only=True):
            network = _network()
            network.load_state_dict(state)
            networks.append(network)
        if not networks:
            raise ValueError("the supervised ensemble must contain at least one network")
        margin = selection["margin_cents"]
        return cls(config, networks, margin, f"paired-advantage:margin-{margin}:sha256:{digest}")

    @torch.no_grad()
    def prepare(self, observations: Sequence[Observation]) -> tuple[Tensor, Tensor, Tensor]:
        """Encode raw observations and the original legal action scores, without retaining gradients."""
        features = torch.tensor(
            [_features(observation, self.config) for observation in observations], dtype=torch.float32,
        ).reshape(-1, _FEATURES)
        legal = torch.tensor(
            [[action in observation.legal_actions for action in ACTION_ORDER] for observation in observations],
            dtype=torch.bool,
        ).reshape(-1, len(ACTION_ORDER))
        if not self.teacher:
            reference = features.new_zeros(legal.shape)
            return features, reference.masked_fill(~legal, -torch.inf), legal
        report, forecast, both = torch.stack([network(features) for network in self.teacher]).mean(dim=0).unbind(1)
        both_legal = torch.tensor(
            [_can_buy_both(observation, self.config) for observation in observations], dtype=torch.bool,
        )
        both = both.masked_fill(~both_legal, -torch.inf)
        report_score = torch.maximum(report, both)
        # The original policy buys the report first when the two-tool package strictly wins.
        # At a tie with a better forecast-only score, retain the forecast-only choice.
        tied_package = both_legal & (both == forecast) & (report < forecast)
        report_score = torch.where(
            tied_package, torch.nextafter(report_score, torch.full_like(report_score, -torch.inf)), report_score,
        )
        logits = torch.stack([torch.full_like(report_score, self.margin), report_score, forecast], dim=1)
        return features, logits.masked_fill(~legal, -torch.inf), legal

    def forward(self, features: Tensor, teacher_logits: Tensor, legal: Tensor) -> Tensor:
        return (teacher_logits + self.residual(features)).masked_fill(~legal, -torch.inf)

    @torch.inference_mode()
    def decide(self, observations: Sequence[Observation]) -> list[Action]:
        logits = self(*self.prepare(observations))
        return [ACTION_ORDER[index] for index in logits.argmax(dim=1).tolist()]


def load_adjusted_policy(
    supervised_directory: Path | None, checkpoint: Path, config: EnvironmentConfig,
) -> tuple[str, WarmStartPolicy]:
    """Load a frozen adjustment and verify the identity of its starting policy."""
    policy = (
        WarmStartPolicy.from_scratch(config) if supervised_directory is None
        else WarmStartPolicy.from_supervised(supervised_directory, config)
    )
    contents = checkpoint.read_bytes()
    saved = torch.load(BytesIO(contents), map_location="cpu", weights_only=True)
    if saved["supervised_id"] != policy.supervised_id:
        raise ValueError("RL checkpoint does not match the requested starting policy")
    policy.residual.load_state_dict(saved["residual"])
    policy.eval()
    prefix = "cold-start-rl" if supervised_directory is None else "warm-start-rl"
    return f"{prefix}:sha256:{sha256(contents).hexdigest()}", policy


def load_warm_controller(supervised_directory: Path, checkpoint: Path, config: EnvironmentConfig):
    """Load the warm-start policy as a scalar controller."""
    model_id, policy = load_adjusted_policy(supervised_directory, checkpoint, config)

    def choose(observation: Observation) -> Action:
        if len(observation.legal_actions) == 1:
            return observation.legal_actions[0]
        return policy.decide([observation])[0]

    return model_id, choose
