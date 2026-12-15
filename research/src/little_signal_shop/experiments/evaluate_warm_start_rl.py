"""Freeze and compare the unchanged supervised policy and its RL-trained successor."""

import argparse
from collections import Counter
from dataclasses import asdict
import json
import os
from pathlib import Path
from statistics import mean

from ..environment import EnvironmentConfig, ShopEnvironment, generate_market
from .baseline_comparison import METRIC_FIELDS, _source_revision, _write_csv, _write_json
from .evaluate_dqn import PRIMARY_METRIC, paired_bootstrap
from .evaluate_followup import FOLLOWUP_PROTOCOL, _digest, _measure, _read_json
from .paired_advantage import load_paired_controller
from .protocol import load_protocol, market_bundle


TRAINING = range(20001, 24097)
VALIDATION = range(60001, 60129)
HOLDOUT = range(70001, 70513)
SUPERVISED = "supervised"
WARM_RL = "warm_start_rl"
EXPERIMENT = "supervised-then-rl-v1"


def _initial_agreement(teacher: Path, config: EnvironmentConfig) -> int:
    from ..controllers.warm_start import WarmStartPolicy

    _, baseline = load_paired_controller(teacher, config)
    initialized = WarmStartPolicy.from_supervised(teacher, config)
    markets = [generate_market(config, seed) for seed in list(VALIDATION)[:24]]
    envs = [ShopEnvironment(config, record_transitions=False) for _ in markets]
    active = [(env, env.reset(market)) for env, market in zip(envs, markets, strict=True)]
    count = 0
    while active:
        expected = [baseline(obs) for _, obs in active]
        if initialized.decide([obs for _, obs in active]) != expected:
            raise ValueError("the zero-update learner did not reproduce the supervised policy")
        next_active = []
        for (env, _), action in zip(active, expected, strict=True):
            observation = env.step(action).observation
            if observation is not None:
                next_active.append((env, observation))
        count += len(active)
        active = next_active
    return count


def freeze(protocol_path: Path, teacher: Path, learner: Path, output: Path) -> dict:
    """Record a validation-selected, genuinely updated checkpoint before test generation."""
    from .train_warm_start_rl import load_rl_controller

    _, config = load_protocol(protocol_path)
    teacher = teacher.resolve()
    learner = learner.resolve()
    teacher_id, _ = load_paired_controller(teacher, config)
    training_record = learner / "selection.json"
    training = _read_json(training_record)
    if (
        not training["training_seeds"]
        or not set(training["training_seeds"]).issubset(TRAINING)
        or training["validation_seeds"] != list(VALIDATION)
        or training["teacher_model_id"] != teacher_id
        or training["environment"] != asdict(config)
        or training["selected_iteration"] < 1
    ):
        raise ValueError("the warm-start selection does not meet the development protocol")
    checkpoint = (learner / training["checkpoint"]).resolve()
    if not checkpoint.is_relative_to(learner) or _digest(checkpoint) != training["checkpoint_sha256"]:
        raise ValueError("the selected checkpoint does not match its training record")
    learner_id, _ = load_rl_controller(learner, teacher, config)
    checked = _initial_agreement(teacher, config)
    revision, git_head, source_hash = _source_revision()

    def relative(path: Path) -> str:
        return os.path.relpath(path.resolve(), output.parent.resolve())

    files = (protocol_path, teacher / "selection.json", teacher / "weights.pt", training_record, checkpoint)
    locked = {
        "experiment": EXPERIMENT,
        "protocol": relative(protocol_path),
        "teacher": relative(teacher), "learner": relative(learner),
        "supervised_model_id": teacher_id, "rl_model_id": learner_id,
        "rl_iteration": training["selected_iteration"],
        "market_seeds": list(HOLDOUT),
        "bootstrap": {"seed": 8801, "replicates": 10000, "confidence_level": 0.95},
        "initial_action_comparisons": checked,
        "file_sha256": {relative(path): _digest(path) for path in files},
        "code_revision": revision, "git_head": git_head, "source_sha256": source_hash,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(locked, stream, indent=2, allow_nan=False)
        stream.write("\n")
    return locked


def _summary(metrics: list[dict], bootstrap: dict) -> tuple[dict, list[dict]]:
    fields = (*METRIC_FIELDS, "stops_with_tool_available")
    controllers = {}
    by_arm = {}
    for name in (SUPERVISED, WARM_RL):
        rows = {row["market_seed"]: row for row in metrics if row["controller_id"] == name}
        if sorted(rows) != list(HOLDOUT):
            raise ValueError("a policy is missing test markets")
        by_arm[name] = rows
        controllers[name] = {
            "episode_count": len(rows),
            **{f"mean_{key}": mean(row[key] for row in rows.values()) for key in fields},
        }
    if len(metrics) != 2 * len(HOLDOUT):
        raise ValueError("unexpected or duplicate test episode")
    pairs = []
    for seed in HOLDOUT:
        baseline = by_arm[SUPERVISED][seed]
        learned = by_arm[WARM_RL][seed]
        if baseline["input_id"] != learned["input_id"]:
            raise ValueError("the two policies used different inputs")
        pairs.append({
            "market_seed": seed, "input_id": baseline["input_id"],
            **{f"delta_{key}": learned[key] - baseline[key] for key in fields},
        })
    changes = [row[f"delta_{PRIMARY_METRIC}"] for row in pairs]
    signs = Counter("win" if change > 0 else "loss" if change < 0 else "tie" for change in changes)
    return {
        "experiment": EXPERIMENT, "split": "held_out", "market_count": len(pairs),
        "episode_count": len(metrics), "by_controller": controllers,
        "primary_contrast": {
            "candidate": WARM_RL, "reference": SUPERVISED, "metric": PRIMARY_METRIC,
            "mean_delta": mean(changes),
            "confidence_level": bootstrap["confidence_level"],
            "confidence_interval": paired_bootstrap([changes], **bootstrap),
            "market_outcomes": {name: signs[name] for name in ("win", "tie", "loss")},
        },
    }, pairs


def evaluate(selection: Path, output: Path) -> dict:
    """Load the exact frozen policies and evaluate their matched market outcomes."""
    from .train_warm_start_rl import load_rl_controller

    locked = _read_json(selection)
    if locked["experiment"] != EXPERIMENT or locked["market_seeds"] != list(HOLDOUT):
        raise ValueError("selection does not use the locked confirmatory markets")
    base = selection.parent.resolve()
    if any(_digest(base / name) != digest for name, digest in locked["file_sha256"].items()):
        raise ValueError("a frozen model or setting has changed")
    revision, _, source_hash = _source_revision()
    if source_hash != locked["source_sha256"]:
        raise ValueError("the evaluation source has changed since selection")
    _, config = load_protocol(base / locked["protocol"])
    teacher, learner = base / locked["teacher"], base / locked["learner"]
    teacher_id, teacher_policy = load_paired_controller(teacher, config)
    learner_id, learner_policy = load_rl_controller(learner, teacher, config)
    if (teacher_id, learner_id) != (locked["supervised_model_id"], locked["rl_model_id"]):
        raise ValueError("loaded model identities differ from the frozen selection")
    output.mkdir(parents=True, exist_ok=False)
    (output / "frozen_selection.json").write_bytes(selection.read_bytes())
    markets = tuple(generate_market(config, seed) for seed in HOLDOUT)
    _write_json(output / "market_inputs.json", {**market_bundle(markets), "split": "held_out"})
    rows = _measure(config, markets, [
        (SUPERVISED, None, teacher_id, teacher_policy), (WARM_RL, None, learner_id, learner_policy),
    ], revision)
    opening = config.opening_cash_cents + config.opening_stock * config.unit_cost_cents
    if any(row["final_net_worth_cents"] != opening + row["total_reward_cents"] for row in rows):
        raise ValueError("episode rewards do not reconcile to final net worth")
    summary, pairs = _summary(rows, locked["bootstrap"])
    _write_csv(output / "metrics.csv", rows)
    _write_csv(output / "paired_differences.csv", pairs)
    _write_json(output / "summary.json", summary)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    prepare = commands.add_parser("freeze")
    prepare.add_argument("--protocol", type=Path, default=FOLLOWUP_PROTOCOL)
    prepare.add_argument("--teacher", type=Path, required=True)
    prepare.add_argument("--learner", type=Path, required=True)
    prepare.add_argument("--output", type=Path, required=True)
    run = commands.add_parser("evaluate")
    run.add_argument("--selection", type=Path, required=True)
    run.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    import torch

    torch.set_num_threads(1)
    try:
        if args.command == "freeze":
            locked = freeze(args.protocol, args.teacher, args.learner, args.output)
            print(f"Frozen iteration {locked['rl_iteration']}; "
                  f"{locked['initial_action_comparisons']} matching initial decisions.", flush=True)
        else:
            summary = evaluate(args.selection, args.output)
            print(f"Evaluated {summary['market_count']} new paired markets. "
                  f"Mean RL-minus-supervised net worth: {summary['primary_contrast']['mean_delta']/100:+.2f} USD.")
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
