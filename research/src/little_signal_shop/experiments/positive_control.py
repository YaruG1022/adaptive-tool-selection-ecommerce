"""Check whether DQN buys an informative forecast in a three-day shop."""

import argparse
from collections.abc import Callable
from dataclasses import asdict
import json
from random import Random
from statistics import mean

import torch

from ..controllers.dqn import DQNTrainer, greedy_actions, observation_features
from ..environment import Action, DayInput, EnvironmentConfig, MarketInputs, Observation, ShopEnvironment


SEEDS = (401, 402, 403)
CONFIG = EnvironmentConfig(days=3)
TRAINING = {
    "gamma": 1.0,
    "batch_size": 32,
    "replay_capacity": 4096,
    "learning_starts": 128,
    "train_every_steps": 1,
    "target_update_steps": 50,
    "reward_scale_cents": 1000,
    "gradient_clip_norm": 10.0,
}


def _markets(
    first_demands: tuple[int, ...], second_demands: tuple[int, ...], low_estimates: tuple[int, ...],
) -> dict[str, tuple[MarketInputs, ...]]:
    groups: dict[str, list[MarketInputs]] = {"profitable": [], "unprofitable": []}
    for today in first_demands:
        for tomorrow, low in zip(second_demands, low_estimates, strict=True):
            for label, estimate in (("profitable", low), ("unprofitable", tomorrow)):
                groups[label].append(MarketInputs((
                    DayInput(today, today, estimate, today, tomorrow),
                    DayInput(tomorrow, tomorrow, 0, tomorrow, 0),
                    DayInput(0),
                )))
    return {label: tuple(markets) for label, markets in groups.items()}


def _rollout(
    market: MarketInputs, policy: Callable[[Observation], Action],
) -> tuple[int, Action]:
    env = ShopEnvironment(CONFIG, record_transitions=False)
    observation = env.reset(market)
    first_action = action = policy(observation)
    total = 0
    while True:
        step = env.step(action)
        total += step.reward_cents
        if step.observation is None:
            return total, first_action
        action = policy(step.observation)


def _audit(markets: dict[str, tuple[MarketInputs, ...]]) -> dict:
    results = {}
    for label, cases in markets.items():
        differences = []
        for market in cases:
            stop, _ = _rollout(market, lambda _: Action.STOP)
            forecast, _ = _rollout(market, lambda observation: (
                Action.FORECAST if observation.day == 1 and Action.FORECAST in observation.legal_actions
                else Action.STOP
            ))
            differences.append(forecast - stop)
        if label == "profitable" and min(differences) <= 0:
            raise RuntimeError("the profitable control must earn back its forecast fee")
        if label == "unprofitable" and set(differences) != {-CONFIG.forecast_fee_cents}:
            raise RuntimeError("the redundant forecast must only cost its fee")
        results[label] = {
            "case_count": len(cases),
            "forecast_minus_stop_cents": differences,
        }
    return results


def _train(markets: tuple[MarketInputs, ...], n_step: int, seed: int, episodes: int) -> DQNTrainer:
    candidate = {"id": f"control_n{n_step}", "hidden_sizes": [32, 32], "learning_rate": 0.001, "n_step": n_step}
    trainer = DQNTrainer(CONFIG, TRAINING, candidate, seed)
    schedule = Random(seed)
    env = ShopEnvironment(CONFIG, record_transitions=False)
    for episode in range(episodes):
        observation = env.reset(schedule.choice(markets))
        features = observation_features(observation, CONFIG)
        epsilon = max(0.1, 1.0 - 0.9 * episode / max(1, episodes * 0.75))
        while observation is not None:
            action = trainer.choose(observation, features, epsilon)
            step = env.step(action)
            next_observation = step.observation
            next_features = observation_features(next_observation, CONFIG) if next_observation is not None else None
            trainer.learn(features, action, step.reward_cents, next_features, next_observation)
            observation, features = next_observation, next_features
    trainer.model.eval()
    return trainer


def run_positive_control(episodes: int = 1000, steps: tuple[int, ...] = (1, 6)) -> dict:
    """Train on balanced observable cases, then check disjoint three-day paths."""
    if episodes < 1 or not steps or any(step not in (1, 6) for step in steps):
        raise ValueError("a positive episode budget and target lengths 1 and/or 6 are required")
    torch.set_num_threads(1)
    torch.use_deterministic_algorithms(True)
    training = _markets((5, 7), (9, 11, 13), (0, 2, 4))
    validation = _markets((6, 8), (10, 12, 14), (1, 3, 4))
    train_cases = training["profitable"] + training["unprofitable"]
    toy_audit = {"train": _audit(training), "validation": _audit(validation)}
    results = []
    for n_step in steps:
        for seed in SEEDS:
            trainer = _train(train_cases, n_step, seed, episodes)
            by_case = {}
            for label, markets in validation.items():
                outcomes = [
                    _rollout(market, lambda observation: greedy_actions(trainer.model, [observation], CONFIG)[0])
                    for market in markets
                ]
                expected = Action.FORECAST if label == "profitable" else Action.STOP
                correct = sum(first is expected for _, first in outcomes)
                expected_gains = (
                    toy_audit["validation"][label]["forecast_minus_stop_cents"]
                    if expected is Action.FORECAST else [0] * len(markets)
                )
                regret = [
                    _rollout(market, lambda _: Action.STOP)[0] + gain - reward
                    for market, gain, (reward, _) in zip(markets, expected_gains, outcomes, strict=True)
                ]
                by_case[label] = {
                    "correct_first_actions": correct,
                    "case_count": len(markets),
                    "mean_regret_cents": mean(regret),
                    "passed": correct == len(markets) and all(value == 0 for value in regret),
                }
            results.append({
                "n_step": n_step, "learning_seed": seed, "optimizer_updates": trainer.optimizer_steps,
                "cases": by_case, "passed": all(case["passed"] for case in by_case.values()),
            })
    return {
        "config": asdict(CONFIG),
        "training_settings": TRAINING,
        "episodes_per_run": episodes,
        "case_audit": toy_audit,
        "runs": results,
        "passed": all(run["passed"] for run in results),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--episodes", type=int, default=1000)
    parser.add_argument("--n-step", type=int, choices=(1, 6), nargs="+", default=(1, 6))
    args = parser.parse_args()
    result = run_positive_control(args.episodes, tuple(args.n_step))
    print(json.dumps(result, indent=2, allow_nan=False))
    raise SystemExit(0 if result["passed"] else 1)


if __name__ == "__main__":
    main()
