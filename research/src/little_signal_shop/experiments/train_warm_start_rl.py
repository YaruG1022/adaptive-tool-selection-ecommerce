"""Train the uniform- or supervised-start policy with on-policy shop returns."""

import argparse
from dataclasses import asdict, dataclass
from hashlib import sha256
import json
from pathlib import Path

import torch
from torch import Tensor, nn

from ..controllers.warm_start import ACTION_ORDER, WarmStartPolicy, load_adjusted_policy, load_warm_controller
from ..environment import EnvironmentConfig, MarketInputs, ShopEnvironment, generate_market


TRAINING = range(20001, 24097)
VALIDATION = range(60001, 60129)


@dataclass(frozen=True)
class Settings:
    seed: int = 9173
    iterations: int = 20
    markets_per_iteration: int = 64
    rollouts_per_market: int = 4
    temperature: float = 0.20
    learning_rate: float = 0.0007
    teacher_kl: float = 0.02
    validate_every: int = 2
    epochs: int = 2
    minibatch_size: int = 1024
    clip_ratio: float = 0.15


@dataclass(frozen=True)
class Rollout:
    features: Tensor
    teacher_logits: Tensor
    legal: Tensor
    actions: Tensor
    old_log_probabilities: Tensor
    advantages: Tensor
    final_worth: Tensor


def _opening_worth(config: EnvironmentConfig) -> int:
    return config.opening_cash_cents + config.opening_stock * config.unit_cost_cents


@torch.no_grad()
def _rollout(policy: WarmStartPolicy, markets: list[MarketInputs], settings: Settings) -> Rollout:
    copies = settings.rollouts_per_market
    inputs = [market for market in markets for _ in range(copies)]
    envs = [ShopEnvironment(policy.config, record_transitions=False) for _ in inputs]
    active = [(index, env.reset(market)) for index, (env, market) in enumerate(zip(envs, inputs, strict=True))]
    trajectories: list[list[tuple[int, int, int]]] = [[] for _ in inputs]
    batches: list[tuple[Tensor, Tensor, Tensor, Tensor, Tensor]] = []
    row_offset = 0
    while active:
        observations = [observation for _, observation in active]
        features, teacher_logits, legal = policy.prepare(observations)
        distribution = (policy(features, teacher_logits, legal) / settings.temperature).log_softmax(1)
        actions = torch.multinomial(distribution.exp(), 1)
        old_log_probabilities = distribution.gather(1, actions).squeeze(1)
        batches.append((features, teacher_logits, legal, actions.squeeze(1), old_log_probabilities))
        next_active = []
        for row, ((index, observation), choice) in enumerate(zip(active, actions.squeeze(1).tolist(), strict=True)):
            step = envs[index].step(ACTION_ORDER[choice])
            trajectories[index].append((row_offset + row, observation.day - 1, step.reward_cents))
            if step.observation is not None:
                next_active.append((index, step.observation))
        row_offset += len(active)
        active = next_active

    episode_index = [0] * row_offset
    day_index = [0] * row_offset
    rewards_to_go = [0] * row_offset
    opening_returns = [[0] * (policy.config.days - 1) for _ in inputs]
    final_worth = []
    for index, trajectory in enumerate(trajectories):
        total = 0
        for row, day, reward in reversed(trajectory):
            total += reward
            rewards_to_go[row] = total
            episode_index[row] = index
            day_index[row] = day
            opening_returns[index][day] = total
        final_worth.append(_opening_worth(policy.config) + total)

    # An independent rollout of the same market shares demand shocks and gives an action-independent baseline.
    opening_returns = torch.tensor(opening_returns, dtype=torch.float32)
    episode = torch.tensor(episode_index)
    day = torch.tensor(day_index)
    market_sums = opening_returns.reshape(len(markets), copies, -1).sum(1)
    baseline = (market_sums[episode // copies, day] - opening_returns[episode, day]) / (copies - 1)
    features, teacher_logits, legal, actions, old_log_probabilities = [
        torch.cat(columns) for columns in zip(*batches, strict=True)
    ]
    choices = legal.sum(1) > 1
    advantages = (torch.tensor(rewards_to_go) - baseline)[choices]
    advantages = (advantages - advantages.mean()) / advantages.std(unbiased=False).clamp_min(1.0)
    return Rollout(features[choices], teacher_logits[choices], legal[choices], actions[choices],
                   old_log_probabilities[choices], advantages, torch.tensor(final_worth, dtype=torch.float32))


def _update(policy: WarmStartPolicy, optimizer: torch.optim.Optimizer, rollout: Rollout, settings: Settings) -> dict:
    losses = []
    divergences = []
    for _ in range(settings.epochs):
        for rows in torch.randperm(len(rollout.actions)).split(settings.minibatch_size):
            features = rollout.features[rows]
            teacher = rollout.teacher_logits[rows]
            legal = rollout.legal[rows]
            log_probabilities = (policy(features, teacher, legal) / settings.temperature).log_softmax(1)
            selected = log_probabilities.gather(1, rollout.actions[rows, None]).squeeze(1)
            ratio = (selected - rollout.old_log_probabilities[rows]).exp()
            clipped = ratio.clamp(1 - settings.clip_ratio, 1 + settings.clip_ratio)
            advantage = rollout.advantages[rows]
            policy_loss = -torch.minimum(ratio * advantage, clipped * advantage).mean()
            teacher_log_probabilities = (teacher / settings.temperature).log_softmax(1)
            log_ratio = log_probabilities.masked_fill(~legal, 0) - teacher_log_probabilities.masked_fill(~legal, 0)
            divergence = (log_probabilities.exp() * log_ratio).sum(1).mean()
            loss = policy_loss + settings.teacher_kl * divergence
            if not torch.isfinite(loss):
                raise RuntimeError("the reinforcement-learning objective became non-finite")
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            nn.utils.clip_grad_norm_(policy.residual.parameters(), 1.0)
            optimizer.step()
            losses.append(policy_loss.detach())
            divergences.append(divergence.detach())
    return {
        "optimizer_steps": len(losses),
        "policy_loss": torch.stack(losses).mean().item(),
        "teacher_kl": torch.stack(divergences).mean().item(),
    }


def _validate(policy: WarmStartPolicy, markets: list[MarketInputs]) -> list[int]:
    worth = [_opening_worth(policy.config) for _ in markets]
    envs = [ShopEnvironment(policy.config, record_transitions=False) for _ in markets]
    active = [(index, env.reset(market)) for index, (env, market) in enumerate(zip(envs, markets, strict=True))]
    while active:
        actions = policy.decide([observation for _, observation in active])
        next_active = []
        for (index, _), action in zip(active, actions, strict=True):
            step = envs[index].step(action)
            worth[index] += step.reward_cents
            if step.observation is not None:
                next_active.append((index, step.observation))
        active = next_active
    return worth


def train(teacher_dir: Path | None, output_dir: Path, settings: Settings) -> dict:
    if not 1 <= settings.iterations or not 1 <= settings.markets_per_iteration:
        raise ValueError("the training budget must be positive")
    if settings.iterations * settings.markets_per_iteration > len(TRAINING):
        raise ValueError("the training budget exceeds the reserved markets")
    if settings.rollouts_per_market < 2 or settings.validate_every < 1:
        raise ValueError("training requires at least two rollouts per market and periodic validation")
    if settings.temperature <= 0 or settings.learning_rate <= 0 or settings.teacher_kl < 0:
        raise ValueError("temperature and learning rate must be positive and the KL weight nonnegative")
    torch.set_num_threads(1)
    torch.manual_seed(settings.seed)
    config = EnvironmentConfig()
    policy = (
        WarmStartPolicy.from_scratch(config) if teacher_dir is None
        else WarmStartPolicy.from_supervised(teacher_dir, config)
    )
    output_dir.mkdir(parents=True, exist_ok=False)
    optimizer = torch.optim.Adam(policy.residual.parameters(), lr=settings.learning_rate)
    training_seeds = list(TRAINING[:settings.iterations * settings.markets_per_iteration])
    validation_markets = [generate_market(config, seed) for seed in VALIDATION]
    history = []
    candidates = []

    def validate(iteration: int, optimizer_steps: int) -> None:
        final_worth = _validate(policy, validation_markets)
        checkpoint = output_dir / f"checkpoint-{iteration:04d}.pt"
        torch.save({
            "supervised_id": policy.supervised_id,
            "residual": policy.residual.state_dict(),
            "iteration": iteration,
            "optimizer_steps": optimizer_steps,
        }, checkpoint)
        score = {
            "iteration": iteration,
            "optimizer_steps": optimizer_steps,
            "checkpoint": checkpoint.name,
            "checkpoint_sha256": sha256(checkpoint.read_bytes()).hexdigest(),
            "mean_final_net_worth_cents": sum(final_worth) / len(final_worth),
            "final_net_worth_cents": final_worth,
        }
        candidates.append(score)
        print(f"validation {iteration:>3}: ${score['mean_final_net_worth_cents'] / 100:,.2f}", flush=True)

    optimizer_steps = 0
    validate(0, optimizer_steps)
    for iteration in range(1, settings.iterations + 1):
        start = (iteration - 1) * settings.markets_per_iteration
        seeds = training_seeds[start:start + settings.markets_per_iteration]
        rollout = _rollout(policy, [generate_market(config, seed) for seed in seeds], settings)
        update = _update(policy, optimizer, rollout, settings)
        optimizer_steps += update["optimizer_steps"]
        history.append({"iteration": iteration, "optimizer_steps_total": optimizer_steps,
                        "rollout_mean_final_net_worth_cents": rollout.final_worth.mean().item(), **update})
        if iteration % settings.validate_every == 0 or iteration == settings.iterations:
            validate(iteration, optimizer_steps)

    selected = max(candidates[1:], key=lambda candidate: candidate["mean_final_net_worth_cents"])
    selection = {
        "method": f"{'cold' if teacher_dir is None else 'warm'}_start_residual_clipped_policy_gradient_v1",
        "environment": asdict(config),
        "torch_version": str(torch.__version__),
        "teacher_model_id": policy.supervised_id,
        "settings": asdict(settings),
        "discount_factor": 1.0,
        "reward": "actual simulator net-worth change per action",
        "advantage_baseline": "mean remaining reward at day open across the other rollouts of the same market",
        "training_seeds": training_seeds,
        "validation_seeds": list(VALIDATION),
        "selection_rule": "highest mean greedy validation final net worth among nonzero-update checkpoints, earliest at ties",
        "selected_iteration": selected["iteration"],
        "checkpoint": selected["checkpoint"],
        "checkpoint_sha256": selected["checkpoint_sha256"],
        "validation": candidates,
        "training": history,
    }
    (output_dir / "selection.json").write_text(json.dumps(selection, indent=2) + "\n", encoding="utf-8")
    print(f"selected update {selected['iteration']}: {selected['checkpoint']}", flush=True)
    return selection


def _selected_checkpoint(output_dir: Path, config: EnvironmentConfig) -> Path:
    output_dir = Path(output_dir).resolve()
    selection = json.loads((output_dir / "selection.json").read_text(encoding="utf-8"))
    if selection["environment"] != asdict(config):
        raise ValueError("RL environment does not match its training selection")
    checkpoint = (output_dir / selection["checkpoint"]).resolve()
    if not checkpoint.is_relative_to(output_dir) or sha256(checkpoint.read_bytes()).hexdigest() != selection["checkpoint_sha256"]:
        raise ValueError("RL weights failed exact checkpoint verification")
    return checkpoint


def load_ppo_policy(
    output_dir: Path, teacher_dir: Path | None, config: EnvironmentConfig,
) -> tuple[str, WarmStartPolicy]:
    """Load the verified validation-selected actor for batch evaluation."""
    return load_adjusted_policy(teacher_dir, _selected_checkpoint(output_dir, config), config)


def load_rl_controller(output_dir: Path, teacher_dir: Path, config: EnvironmentConfig):
    """Load the verified validation-selected warm-start actor as a scalar controller."""
    return load_warm_controller(teacher_dir, _selected_checkpoint(output_dir, config), config)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    start = parser.add_mutually_exclusive_group(required=True)
    start.add_argument("--teacher", type=Path)
    start.add_argument("--from-scratch", action="store_true", help="start from a uniform legal-action policy")
    parser.add_argument("--output", type=Path, required=True)
    defaults = Settings()
    for field in ("seed", "iterations", "markets_per_iteration", "rollouts_per_market", "temperature",
                  "learning_rate", "teacher_kl", "validate_every"):
        default = getattr(defaults, field)
        parser.add_argument(f"--{field.replace('_', '-')}", type=type(default), default=default)
    args = vars(parser.parse_args())
    teacher_dir = args.pop("teacher")
    args.pop("from_scratch")
    output_dir = args.pop("output")
    train(teacher_dir, output_dir, Settings(**args))


if __name__ == "__main__":
    main()
