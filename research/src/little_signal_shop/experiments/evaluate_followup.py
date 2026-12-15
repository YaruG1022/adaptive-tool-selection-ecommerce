"""Freeze a learned method on development markets and evaluate it on the v2 holdout."""

import argparse
from collections.abc import Callable, Iterable
from hashlib import sha256
import json
import os
from pathlib import Path
from statistics import mean

from ..controllers.baselines import make_baselines
from ..environment import Action, EnvironmentConfig, MarketInputs, Observation, ShopEnvironment
from .baseline_comparison import METRIC_FIELDS, _episode_metrics, _source_revision, _write_csv, _write_json
from .evaluate_dqn import (
    HELD_OUT, PRIMARY_METRIC, _held_out_markets, load_frozen_controller, load_frozen_selection, paired_bootstrap,
)
from .protocol import DEFAULT_CONFIG, load_protocol, market_bundle, validation_markets


REFERENCE = "uncertainty_threshold"
FOLLOWUP_PROTOCOL = DEFAULT_CONFIG.with_name("baselines-v2.json")
Policy = Callable[[Observation], Action]
Controller = tuple[str, int | None, str | None, Policy]


def _read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _digest(path: Path) -> str:
    return sha256(path.read_bytes()).hexdigest()


def _measure(
    config: EnvironmentConfig, markets: Iterable[MarketInputs], controllers: Iterable[Controller], revision: str,
) -> list[dict]:
    controllers = tuple(controllers)
    rows = []
    shop = ShopEnvironment(config)
    for market in markets:
        for name, learning_seed, model_id, policy in controllers:
            observation = shop.reset(market)
            eligible_stops = 0
            while observation is not None:
                action = policy(observation)
                eligible_stops += action == Action.STOP and len(observation.legal_actions) > 1
                observation = shop.step(action).observation
            record = shop.episode_record(revision, name, model_id)
            rows.append({
                **_episode_metrics(record), "learning_seed": learning_seed, "model_id": model_id,
                "stops_with_tool_available": eligible_stops,
            })
    return rows


def _family_files(dqn: Path, paired: Path, checkpoints: dict[int, Path]) -> dict[Path, str]:
    files = [
        dqn / "protocol.json", dqn / "selection.json", dqn / "training_config.json", *checkpoints.values(),
        paired / "selection.json", paired / "weights.pt",
    ]
    return {path: _digest(path) for path in files}


def freeze_followup(protocol_path: Path, dqn: Path, paired: Path, output: Path) -> dict:
    """Select two candidates using only archived validation inputs and write a new selection file."""
    from .paired_advantage import load_paired_controller

    dqn = dqn.resolve()
    paired = paired.resolve()
    protocol, config = load_protocol(protocol_path)
    selected_dqn, _, checkpoints = load_frozen_selection(dqn, protocol)
    if selected_dqn["primary_baseline"] != REFERENCE:
        raise ValueError("development must retain the original threshold reference")
    markets = validation_markets(protocol, config, dqn / "validation_market_inputs.json")
    paired_selection = _read_json(paired / "selection.json")
    paired_train = set(paired_selection["training_seeds"])
    if (
        paired_selection["validation_seeds"] != protocol["seeds"]["validation"]
        or not paired_train.isdisjoint(protocol["seeds"]["validation"])
        or not paired_train.isdisjoint(protocol["seeds"][HELD_OUT])
    ):
        raise ValueError("paired-policy development is inconsistent with the locked seed splits")
    paired_id, paired_policy = load_paired_controller(paired, config)
    revision, git_head, source_hash = _source_revision()
    paired_rows = _measure(config, markets, [("paired_advantage", None, paired_id, paired_policy)], revision)
    paired_mean = mean(row[PRIMARY_METRIC] for row in paired_rows)
    dqn_mean = selected_dqn["validation_mean_final_net_worth_cents"]
    chosen = "paired_advantage" if paired_mean > dqn_mean else "dqn"
    def relative(path: Path) -> str:
        return os.path.relpath(path.resolve(), output.parent.resolve())
    lock = {
        "experiment": "selective-tool-use-v2",
        "selected_method": chosen,
        "primary_baseline": REFERENCE,
        "development_market_count": len(markets),
        "development_mean_final_net_worth_cents": {
            "dqn": dqn_mean, "paired_advantage": paired_mean,
            REFERENCE: selected_dqn["baseline_validation_mean_final_net_worth_cents"],
        },
        "development_dqn_ranking": _read_json(dqn / "validation_ranking.json")["ranking"],
        "dqn_checkpoint": {
            "candidate_id": selected_dqn["candidate_id"],
            "checkpoint_episode": selected_dqn["checkpoint_episode"],
            "learning_seeds": selected_dqn["learning_seeds"],
        },
        "paired_model_id": paired_id,
        "protocol": relative(protocol_path),
        "protocol_sha256": _digest(protocol_path),
        "dqn_directory": relative(dqn),
        "paired_directory": relative(paired),
        "model_file_sha256": {relative(path): digest for path, digest in _family_files(dqn, paired, checkpoints).items()},
        "holdout_market_count": len(protocol["seeds"][HELD_OUT]),
        "code_revision": revision,
        "git_head": git_head,
        "source_sha256": source_hash,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(lock, stream, indent=2, allow_nan=False)
        stream.write("\n")
    return lock


def _summarize(rows: list[dict], method: str, analysis: dict) -> tuple[dict, list[dict]]:
    by_controller = {}
    fields = (*METRIC_FIELDS, "stops_with_tool_available")
    for name in sorted({row["controller_id"] for row in rows}):
        arm = [row for row in rows if row["controller_id"] == name]
        by_controller[name] = {
            "episode_count": len(arm),
            **{f"mean_{key}": mean(row[key] for row in arm) for key in fields},
        }
    reference = {row["market_seed"]: row for row in rows if row["controller_id"] == REFERENCE}
    candidate = [row for row in rows if row["controller_id"] == method]
    pairs = []
    for learned in candidate:
        baseline = reference[learned["market_seed"]]
        if learned["input_id"] != baseline["input_id"]:
            raise ValueError("paired policies used different market inputs")
        pairs.append({
            "market_seed": learned["market_seed"], "learning_seed": learned["learning_seed"],
            "model_id": learned["model_id"], "input_id": learned["input_id"], "reference_id": REFERENCE,
            **{f"delta_{key}": learned[key] - baseline[key] for key in fields},
        })
    seeds = tuple(dict.fromkeys(row["learning_seed"] for row in pairs))
    delta = f"delta_{PRIMARY_METRIC}"
    grid = [[row[delta] for row in pairs if row["learning_seed"] == seed] for seed in seeds]
    interval = paired_bootstrap(
        grid, seed=analysis["bootstrap_seed"], replicates=analysis["bootstrap_replicates"],
        confidence_level=analysis["confidence_level"],
    )
    return {
        "split": HELD_OUT, "market_count": len(reference), "episode_count": len(rows),
        "selected_method": method, "by_controller": by_controller,
        "primary_contrast": {
            "reference_id": REFERENCE, "metric": PRIMARY_METRIC,
            "mean_delta": mean(row[delta] for row in pairs), "confidence_interval": interval,
            "confidence_level": analysis["confidence_level"],
        },
    }, pairs


def evaluate_followup(frozen: Path, output: Path) -> dict:
    """Evaluate the frozen method once on matched, explicitly locked market seed IDs."""
    from .paired_advantage import load_paired_controller

    lock = _read_json(frozen)
    parent = frozen.parent.resolve()
    protocol_path = parent / lock["protocol"]
    if _digest(protocol_path) != lock["protocol_sha256"]:
        raise ValueError("locked evaluation settings have changed")
    protocol, config = load_protocol(protocol_path)
    if (
        lock["experiment"] != "selective-tool-use-v2"
        or protocol["seeds"][HELD_OUT] != list(range(50001, 50513))
        or lock["primary_baseline"] != REFERENCE
    ):
        raise ValueError("final comparison must use the predeclared v2 protocol")
    unchanged = all(_digest(parent / path) == digest for path, digest in lock["model_file_sha256"].items())
    if not unchanged:
        raise ValueError("a model artifact has changed since selection was frozen")
    revision, _, source_hash = _source_revision()
    if source_hash != lock["source_sha256"]:
        raise ValueError("the experiment source has changed since selection was frozen")
    controllers: list[Controller] = [
        (name, None, None, policy) for name, policy in make_baselines(config).items()
    ]
    method = lock["selected_method"]
    if method == "dqn":
        dqn = (parent / lock["dqn_directory"]).resolve()
        selection, _, checkpoints = load_frozen_selection(dqn, protocol)
        for seed, checkpoint in checkpoints.items():
            model_id, policy = load_frozen_controller(selection, seed, checkpoint, config)
            controllers.append((method, seed, model_id, policy))
    elif method == "paired_advantage":
        model_id, policy = load_paired_controller(parent / lock["paired_directory"], config)
        if model_id != lock["paired_model_id"]:
            raise ValueError("paired-model identity differs from the frozen selection")
        controllers.append((method, None, model_id, policy))
    else:
        raise ValueError("unsupported frozen method")

    output.mkdir(parents=True, exist_ok=False)
    (output / "frozen_selection.json").write_bytes(frozen.read_bytes())
    markets = _held_out_markets(protocol, config, None)
    _write_json(output / "market_inputs.json", {**market_bundle(markets), "split": HELD_OUT})
    rows = _measure(config, markets, controllers, revision)
    summary, pairs = _summarize(rows, method, protocol["analysis"])
    _write_csv(output / "metrics.csv", rows)
    _write_csv(output / "paired_differences.csv", pairs)
    _write_json(output / "summary.json", summary)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    freeze = commands.add_parser("freeze")
    freeze.add_argument("--protocol", type=Path, default=FOLLOWUP_PROTOCOL)
    freeze.add_argument("--dqn", type=Path, required=True)
    freeze.add_argument("--paired", type=Path, required=True)
    freeze.add_argument("--output", type=Path, required=True)
    evaluate = commands.add_parser("evaluate")
    evaluate.add_argument("--selection", type=Path, required=True)
    evaluate.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.command == "freeze":
            lock = freeze_followup(args.protocol, args.dqn, args.paired, args.output)
            print(f"Frozen {lock['selected_method']} using {lock['development_market_count']} validation markets.")
        else:
            summary = evaluate_followup(args.selection, args.output)
            contrast = summary["primary_contrast"]
            print(f"Evaluated {summary['selected_method']} across {summary['market_count']} new markets.")
            print(f"Mean paired difference in USD: {contrast['mean_delta'] / 100:+.2f}")
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
