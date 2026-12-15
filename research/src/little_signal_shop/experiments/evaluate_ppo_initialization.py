"""Compare matched cold-start and supervised-start PPO policies on new markets."""

import argparse
from collections import Counter
from collections.abc import Sequence
from dataclasses import asdict
import json
import os
from pathlib import Path
from statistics import mean
from tempfile import TemporaryDirectory

import torch

from ..controllers.warm_start import WarmStartPolicy
from ..environment import Action, EnvironmentConfig, MarketInputs, ShopEnvironment, generate_market
from .baseline_comparison import METRIC_FIELDS, _episode_metrics, _source_revision, _write_csv, _write_json
from .evaluate_dqn import PRIMARY_METRIC, paired_bootstrap
from .evaluate_followup import FOLLOWUP_PROTOCOL, _digest, _read_json
from .protocol import load_protocol, market_bundle
from .train_warm_start_rl import load_ppo_policy


EXPERIMENT = "ppo-initialization-v1"
LEARNING_SEEDS = (9173, 9187, 9203)
TRAINING = range(20001, 21281)
VALIDATION = range(60001, 60129)
HOLDOUT = range(80001, 80513)
ARMS = ("cold", "warm")
FIELDS = (*METRIC_FIELDS, "stops_with_tool_available")
BOOTSTRAP = {"seed": 8801, "replicates": 10000, "confidence_level": 0.95}


def _measure(
    config: EnvironmentConfig, markets: Sequence[MarketInputs], controller_id: str, learning_seed: int,
    model_id: str, policy: WarmStartPolicy, revision: str, *, check_scalar: bool = False,
) -> list[dict]:
    """Collect standard ledger metrics while batching only the independent action calls."""
    envs = [ShopEnvironment(config) for _ in markets]
    active = [(index, env.reset(market)) for index, (env, market) in enumerate(zip(envs, markets, strict=True))]
    eligible_stops = [0] * len(markets)
    while active:
        observations = [observation for _, observation in active]
        actions = policy.decide(observations)
        if check_scalar and actions != [policy.decide([observation])[0] for observation in observations]:
            raise ValueError("batched decisions differ from single-observation inference")
        next_active = []
        for (index, observation), action in zip(active, actions, strict=True):
            eligible_stops[index] += action == Action.STOP and len(observation.legal_actions) > 1
            after = envs[index].step(action).observation
            if after is not None:
                next_active.append((index, after))
        active = next_active

    return [
        {**_episode_metrics(env.episode_record(revision, controller_id, model_id)),
         "learning_seed": learning_seed, "model_id": model_id, "stops_with_tool_available": eligible_stops[index]}
        for index, env in enumerate(envs)
    ]


def _selected_checkpoint(
    directory: Path, expected: dict, config: EnvironmentConfig, arm: str, learning_seed: int,
) -> tuple[dict, dict, Path]:
    record = _read_json(directory / "selection.json")
    settings = {**expected["settings"], "seed": learning_seed}
    shared_fields = ("torch_version", "discount_factor", "reward", "advantage_baseline", "selection_rule")
    teacher_id = expected["teacher_model_id"] if arm == "warm" else None
    if (
        record["settings"] != settings
        or any(record[key] != expected[key] for key in shared_fields)
        or record["environment"] != asdict(config)
        or record["training_seeds"] != list(TRAINING)
        or record["validation_seeds"] != list(VALIDATION)
        or record["teacher_model_id"] != teacher_id
        or record["method"] != f"{arm}_start_residual_clipped_policy_gradient_v1"
    ):
        raise ValueError(f"{arm} {learning_seed} differs from the matched development protocol")

    iterations = list(range(0, settings["iterations"] + 1, settings["validate_every"]))
    if iterations[-1] != settings["iterations"]:
        iterations.append(settings["iterations"])
    candidates = record["validation"]
    if (
        [item["iteration"] for item in candidates] != iterations
        or any(len(item[PRIMARY_METRIC]) != len(VALIDATION)
               or mean(item[PRIMARY_METRIC]) != item[f"mean_{PRIMARY_METRIC}"] for item in candidates)
    ):
        raise ValueError(f"{arm} {learning_seed} has incomplete or inconsistent validation results")

    score = max(candidates[1:], key=lambda item: item[f"mean_{PRIMARY_METRIC}"])
    checkpoint = (directory / record["checkpoint"]).resolve()
    if (
        not checkpoint.is_relative_to(directory)
        or score["iteration"] != record["selected_iteration"]
        or score["optimizer_steps"] < 1
        or score["checkpoint"] != record["checkpoint"]
        or score["checkpoint_sha256"] != record["checkpoint_sha256"]
        or _digest(checkpoint) != record["checkpoint_sha256"]
    ):
        raise ValueError(f"{arm} {learning_seed} is missing its strongest updated validation checkpoint")
    return record, score, checkpoint


def freeze(protocol_path: Path, teacher: Path, development: Path, original_warm: Path, output: Path) -> dict:
    """Verify the recorded validation choices and lock the model pair for each training seed."""
    _, config = load_protocol(protocol_path)
    teacher, development, original_warm = (path.resolve() for path in (teacher, development, original_warm))
    expected = _read_json(original_warm / "selection.json")
    if expected["settings"]["seed"] != LEARNING_SEEDS[0]:
        raise ValueError("the original warm run must use the first matched learning seed")
    revision, git_head, source_hash = _source_revision()
    files = [protocol_path, teacher / "selection.json", teacher / "weights.pt"]
    validation_indices = (0, 31, 63, 127)
    validation_sample = [generate_market(config, VALIDATION[index]) for index in validation_indices]
    models = []

    def relative(path: Path) -> str:
        return os.path.relpath(path.resolve(), output.parent.resolve())

    for learning_seed in LEARNING_SEEDS:
        for arm in ARMS:
            directory = development / f"{arm}-{learning_seed}"
            if arm == "warm" and learning_seed == LEARNING_SEEDS[0]:
                directory = original_warm
            record, score, checkpoint = _selected_checkpoint(directory, expected, config, arm, learning_seed)
            model_id, policy = load_ppo_policy(directory, teacher if arm == "warm" else None, config)
            if policy.supervised_id != record["teacher_model_id"]:
                raise ValueError("loaded weights have a different initialization source")
            rows = _measure(config, validation_sample, arm, learning_seed, model_id, policy, revision, check_scalar=True)
            if [row[PRIMARY_METRIC] for row in rows] != [score[PRIMARY_METRIC][index] for index in validation_indices]:
                raise ValueError(f"{arm} {learning_seed} does not replay its recorded validation results")
            files.extend((directory / "selection.json", checkpoint))
            models.append({
                "controller_id": arm, "learning_seed": learning_seed, "model_id": model_id,
                "directory": relative(directory), "checkpoint": relative(checkpoint),
                "selected_iteration": score["iteration"], "optimizer_steps": score["optimizer_steps"],
                "initial_validation_mean_final_net_worth_cents": record["validation"][0][f"mean_{PRIMARY_METRIC}"],
                "validation_mean_final_net_worth_cents": score[f"mean_{PRIMARY_METRIC}"],
            })

    locked = {
        "experiment": EXPERIMENT, "protocol": relative(protocol_path), "teacher": relative(teacher),
        "training_seeds": list(TRAINING), "validation_seeds": list(VALIDATION), "market_seeds": list(HOLDOUT),
        "scalar_validation_market_seeds": [market.seed for market in validation_sample],
        "learning_seeds": list(LEARNING_SEEDS), "models": models, "bootstrap": BOOTSTRAP,
        "settings": {key: value for key, value in expected["settings"].items() if key != "seed"},
        "file_sha256": {relative(path): _digest(path) for path in files},
        "code_revision": revision, "git_head": git_head, "source_sha256": source_hash,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(locked, stream, indent=2, allow_nan=False)
        stream.write("\n")
    return locked


def _outcomes(changes: Sequence[float]) -> dict[str, int]:
    counts = Counter("win" if change > 0 else "loss" if change < 0 else "tie" for change in changes)
    return {name: counts[name] for name in ("win", "tie", "loss")}


def _summarize(
    metrics: list[dict], markets: Sequence[MarketInputs], bootstrap: dict,
) -> tuple[dict, list[dict]]:
    indexed = {(row["market_seed"], row["learning_seed"], row["controller_id"]): row for row in metrics}
    inputs = {market.seed: market.input_id for market in markets}
    expected = {(seed, learning_seed, arm) for seed in inputs for learning_seed in LEARNING_SEEDS for arm in ARMS}
    if len(indexed) != len(metrics) or indexed.keys() != expected:
        raise ValueError("incomplete or duplicate seed-by-market outcomes")

    pairs = []
    by_learning_seed = []
    grid = []
    for learning_seed in LEARNING_SEEDS:
        rows = {arm: [indexed[seed, learning_seed, arm] for seed in inputs] for arm in ARMS}
        contrast = []
        for (seed, input_id), cold, warm in zip(inputs.items(), rows["cold"], rows["warm"], strict=True):
            if cold["input_id"] != input_id or warm["input_id"] != input_id:
                raise ValueError("the two policies received different market inputs")
            pair = {
                "market_seed": seed, "input_id": input_id, "learning_seed": learning_seed,
                "cold_model_id": cold["model_id"], "warm_model_id": warm["model_id"],
                **{f"delta_{field}": warm[field] - cold[field] for field in FIELDS},
            }
            pairs.append(pair)
            contrast.append(pair[f"delta_{PRIMARY_METRIC}"])
        grid.append(contrast)
        by_learning_seed.append({
            "learning_seed": learning_seed,
            **{f"{arm}_mean_{PRIMARY_METRIC}": mean(row[PRIMARY_METRIC] for row in rows[arm]) for arm in ARMS},
            "mean_delta": mean(contrast), "market_outcomes": _outcomes(contrast),
        })

    by_controller = {}
    for arm in ARMS:
        rows = [row for row in metrics if row["controller_id"] == arm]
        by_controller[arm] = {"episode_count": len(rows), **{
            f"mean_{field}": mean(row[field] for row in rows) for field in FIELDS
        }}
    market_average = [mean(changes) for changes in zip(*grid, strict=True)]
    all_changes = [change for row in grid for change in row]
    return {
        "experiment": EXPERIMENT, "split": "held_out", "market_count": len(markets),
        "learning_seed_count": len(LEARNING_SEEDS), "episode_count": len(metrics),
        "by_controller": by_controller, "by_learning_seed": by_learning_seed,
        "primary_contrast": {
            "candidate": "warm", "reference": "cold", "metric": PRIMARY_METRIC,
            "mean_delta": mean(all_changes), "confidence_level": bootstrap["confidence_level"],
            "confidence_interval": paired_bootstrap(grid, **bootstrap),
            "market_only_confidence_interval": paired_bootstrap([market_average], **bootstrap),
            "market_outcomes": _outcomes(market_average),
            "seed_market_outcomes": _outcomes(all_changes),
        },
    }, pairs


def evaluate(selection: Path, output: Path) -> dict:
    """Evaluate the locked checkpoint grid on common markets reserved for this run."""
    if output.exists() or output.is_symlink():
        raise FileExistsError(f"output directory already exists: {output}")
    locked = _read_json(selection)
    required_models = {(seed, arm) for seed in LEARNING_SEEDS for arm in ARMS}
    models = locked["models"]
    if (
        locked["experiment"] != EXPERIMENT or locked["market_seeds"] != list(HOLDOUT)
        or locked["learning_seeds"] != list(LEARNING_SEEDS) or locked["bootstrap"] != BOOTSTRAP
        or len(models) != len(required_models)
        or {(entry["learning_seed"], entry["controller_id"]) for entry in models} != required_models
    ):
        raise ValueError("selection does not use the locked markets and matched PPO seeds")
    base = selection.parent.resolve()
    if any(_digest(base / name) != digest for name, digest in locked["file_sha256"].items()):
        raise ValueError("a locked model or setting has changed")
    revision, _, source_hash = _source_revision()
    if source_hash != locked["source_sha256"]:
        raise ValueError("the evaluation source has changed since selection")

    _, config = load_protocol(base / locked["protocol"])
    policies = []
    for entry in models:
        teacher = base / locked["teacher"] if entry["controller_id"] == "warm" else None
        model_id, policy = load_ppo_policy(base / entry["directory"], teacher, config)
        if model_id != entry["model_id"]:
            raise ValueError("loaded model identity differs from the frozen selection")
        policies.append(policy)

    markets = tuple(generate_market(config, seed) for seed in HOLDOUT)
    rows = []
    for entry, policy in zip(models, policies, strict=True):
        arm = entry["controller_id"]
        learning_seed = entry["learning_seed"]
        print(f"Evaluating {arm} PPO seed {learning_seed} on {len(markets)} matched markets.", flush=True)
        for start in range(0, len(markets), 128):
            rows.extend(_measure(config, markets[start:start + 128], arm, learning_seed,
                                 entry["model_id"], policy, revision))

    opening = config.opening_cash_cents + config.opening_stock * config.unit_cost_cents
    if any(row[PRIMARY_METRIC] != opening + row["total_reward_cents"] for row in rows):
        raise ValueError("episode rewards do not reconcile to final net worth")
    summary, pairs = _summarize(rows, markets, locked["bootstrap"])
    summary["frozen_selection_sha256"] = _digest(selection)

    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent, prefix=".ppo-initialization-") as pending:
        staging = Path(pending) / "run"
        staging.mkdir()
        (staging / "frozen_selection.json").write_bytes(selection.read_bytes())
        _write_json(staging / "market_inputs.json", {**market_bundle(markets), "split": "held_out"})
        _write_csv(staging / "metrics.csv", rows)
        _write_csv(staging / "paired_differences.csv", pairs)
        _write_json(staging / "summary.json", summary)
        staging.rename(output)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    prepare = commands.add_parser("freeze")
    prepare.add_argument("--protocol", type=Path, default=FOLLOWUP_PROTOCOL)
    prepare.add_argument("--teacher", type=Path, default=Path("artifacts/v2-paired-dev"))
    prepare.add_argument("--development", type=Path, default=Path("artifacts/ppo-initialization/development"))
    prepare.add_argument("--original-warm", type=Path, default=Path("artifacts/warm-start-rl-dev"))
    prepare.add_argument("--output", type=Path, required=True)
    run = commands.add_parser("evaluate")
    run.add_argument("--selection", type=Path, required=True)
    run.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    torch.set_num_threads(1)
    try:
        if args.command == "freeze":
            locked = freeze(args.protocol, args.teacher, args.development, args.original_warm, args.output)
            print(f"Froze {len(locked['models'])} checkpoints and {len(locked['market_seeds'])} new test seeds.")
        else:
            summary = evaluate(args.selection, args.output)
            difference = summary["primary_contrast"]["mean_delta"] / 100
            print(f"Mean warm-minus-cold final net worth: {difference:+.2f} USD.", flush=True)
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
