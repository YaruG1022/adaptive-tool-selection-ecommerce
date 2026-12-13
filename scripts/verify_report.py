"""Recompute report Table 5 and the two matched PPO comparisons. Run from the repository root."""

import argparse
import csv
from hashlib import sha256
import json
from math import isclose
from pathlib import Path
from statistics import mean
import sys

sys.path.insert(0, str(Path("research/src").resolve()))
from little_signal_shop.controllers.baselines import make_baselines
from little_signal_shop.environment import generate_market
from little_signal_shop.experiments.evaluate_dqn import paired_bootstrap
from little_signal_shop.experiments.evaluate_followup import FOLLOWUP_PROTOCOL, _measure
from little_signal_shop.experiments.protocol import load_protocol, market_bundle

ARCHIVE = Path("artifacts/ppo-initialization")
SEEDS = (9173, 9187, 9203)
FIELDS = ("final_net_worth_cents", "tool_fees_cents", "tool_calls", "unfilled_units")
WORTH = FIELDS[0]
# Mean final worth and fees in USD, tool calls and unfilled units, as printed in Table 5.
TABLE = {
    "no_tools": (2453.91, 0.00, 0.00, 134.91),
    "fixed_order": (2486.66, 267.00, 178.00, 60.54),
    "uncertainty_threshold": (2502.68, 251.92, 163.06, 60.31),
    "cold": (2697.40, 134.79, 86.32, 40.14),
}


def check(label, actual, expected):
    if actual != expected and not (
        isinstance(expected, float) and isclose(actual, expected, abs_tol=1e-8, rel_tol=0)
    ):
        raise ValueError(f"{label}: got {actual!r}, expected {expected!r}")


def read_ppo(path):
    """The compact archive preserves four integer fields for all 3,072 held-out episodes."""
    with path.open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    if rows and "controller_id" in rows[0]:
        # The full training run produces one row per episode instead of a wide table.
        wide = {}
        seen = set()
        for row in rows:
            mid = int(row["market_seed"])
            arm, seed = row["controller_id"], int(row["learning_seed"])
            if arm not in ("cold", "warm") or seed not in SEEDS or (mid, arm, seed) in seen:
                raise ValueError(f"Unexpected or duplicate record: {mid}, {arm}, {seed}")
            seen.add((mid, arm, seed))
            record = wide.setdefault(mid, {"market_seed": mid})
            record.update({f"{arm}_{seed}_{field}": row[field] for field in FIELDS})
        check("PPO episode count", len(seen), 3072)
        rows = [wide[k] for k in sorted(wide)]
    check("ordered market IDs", [int(r["market_seed"]) for r in rows], list(range(80001, 80513)))
    return {
        arm: [[{field: int(r[f"{arm}_{seed}_{field}"]) for field in FIELDS} for r in rows]
              for seed in SEEDS]
        for arm in ("cold", "warm")
    }


def compare(label, candidate, reference, expected_delta, expected_counts, bootstrap, interval=None):
    # Use the same market indices for every seed and pair policies before resampling.
    grid = [[a[WORTH] - b[WORTH] for a, b in zip(left, right, strict=True)]
            for left, right in zip(candidate, reference, strict=True)]
    by_market = [mean(column) for column in zip(*grid, strict=True)]
    delta = mean(by_market)
    counts = [sum(x > 0 for x in by_market), by_market.count(0), sum(x < 0 for x in by_market)]
    check(label, delta, expected_delta)
    check(label + " wins/ties/losses", counts, expected_counts)
    if interval is not None:
        bounds = paired_bootstrap(grid, **bootstrap)
        for actual, expected in zip(bounds, interval, strict=True):
            check(label + " confidence bound", actual, expected)
        print(f"{label}: ${delta/100:.2f}, 95% CI [${bounds[0]/100:.2f}, ${bounds[1]/100:.2f}], "
              f"wins/ties/losses {counts}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--markets", type=Path, default=ARCHIVE / "ppo-markets.csv")
    ppo = read_ppo(parser.parse_args().markets)
    saved = json.loads((ARCHIVE / "baseline-check.json").read_text(encoding="utf-8"))
    summary = json.loads((ARCHIVE / "held-out/summary.json").read_text(encoding="utf-8"))
    check("learning seeds", saved["ppo_learning_seeds"], list(SEEDS))
    check("market count", saved["market_count"], 512)
    check("bootstrap", saved["bootstrap"], {"seed": 8801, "replicates": 10000, "confidence_level": 0.95})
    _, config = load_protocol(FOLLOWUP_PROTOCOL)
    markets = tuple(generate_market(config, seed) for seed in range(80001, 80513))
    # Reconstruct the exact archived JSON serialization without shipping the 7.5 MB file.
    inputs = json.dumps({**market_bundle(markets), "split": "held_out"}, indent=2) + "\n"
    check("market input hash", sha256(inputs.encode()).hexdigest(), saved["market_inputs_sha256"])

    print("Replaying the fixed rules on 512 markets...", flush=True)
    rules = [(name, None, None, policy) for name, policy in make_baselines(config).items()]
    replay = _measure(config, markets, rules, "report-verification")
    groups = {name: [r for r in replay if r["controller_id"] == name] for name, *_ in rules}
    groups.update({arm: [row for run in runs for row in run] for arm, runs in ppo.items()})
    print(f"{'Policy':24} {'N':>5} {'Worth ($)':>11} {'Fees ($)':>10} {'Calls':>9} {'Unfilled':>10}")
    for name, rows in groups.items():
        check(name + " episodes", len(rows), 1536 if name in ppo else 512)
        values = [mean(row[key] for row in rows) for key in FIELDS]
        if name in ppo:
            for key, result in zip(FIELDS, values):
                check(name + " " + key, result, summary["by_controller"][name]["mean_" + key])
        display = tuple(round(v / scale, 2) for v, scale in zip(values, (100, 100, 1, 1)))
        if name in TABLE:
            check("Table 5 " + name, display, TABLE[name])
        print(f"{name:24} {len(rows):5} {display[0]:11.2f} {display[1]:10.2f} "
              f"{display[2]:9.2f} {display[3]:10.2f}")

    for name, *_ in rules:
        expected = saved["baseline_comparisons"][name]
        check(name + " worth", mean(r[WORTH] for r in groups[name]), expected["mean_" + WORTH])
        compare("Cold PPO minus " + name, ppo["cold"], [groups[name]] * len(SEEDS),
                expected["cold_minus_reference_mean_cents"], expected["cold_win_tie_loss_by_market_mean_across_seeds"],
                saved["bootstrap"], expected.get("confidence_interval_cents"))
    contrast = summary["primary_contrast"]
    compare("Supervised-start minus cold PPO", ppo["warm"], ppo["cold"], contrast["mean_delta"],
            [contrast["market_outcomes"][key] for key in ("win", "tie", "loss")],
            saved["bootstrap"], contrast["confidence_interval"])
    print("Table 5 and both paired comparisons verified.")


if __name__ == "__main__":
    main()
