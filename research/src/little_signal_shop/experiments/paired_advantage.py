"""Fit a tool policy from paired simulator branches with a common STOP continuation."""

import argparse
from dataclasses import asdict
from hashlib import sha256
import json
from pathlib import Path
from random import Random
from statistics import mean

import torch
from torch import Tensor, nn

from ..controllers.baselines import make_baselines
from ..environment import Action, EnvironmentConfig, MarketInputs, Observation, ShopEnvironment, generate_market
from ..policies.replenishment import replenishment_units
from .protocol import DEFAULT_CONFIG, load_protocol, validation_markets

_REPORT = Action.MARKET_REPORT
_FORECAST = Action.FORECAST
_STOP = Action.STOP
_PACKAGES = ((), (_REPORT,), (_FORECAST,), (_REPORT, _FORECAST))
_TRAIN_START = 10001
_TRAIN_MARKETS = 896
_LEARNING_SEEDS = (701, 702, 703, 704, 705)
_MARGINS = (-100, -50, 0, 50, 100, 150)
_TARGET_SCALE = 1000
_FEATURES = 16
_HIDDEN = 64
_EPOCHS = 24


def _features(obs: Observation, config: EnvironmentConfig) -> list[float]:
    today = obs.public_today if obs.market_report is None else obs.market_report
    tomorrow = obs.public_tomorrow if obs.forecast is None else obs.forecast
    order = replenishment_units(
        stock=obs.stock, expected_today=today, target_tomorrow=tomorrow,
        cash_cents=obs.cash_cents, unit_cost_cents=config.unit_cost_cents,
    )
    return [
        obs.stock / 16,
        obs.public_today / 16,
        obs.public_tomorrow / 16,
        today / 16,
        tomorrow / 16,
        max(obs.stock - today, 0) / 16,
        (obs.stock - today) / 16,
        order / 16,
        (obs.sales_yesterday or 0) / 16,
        obs.remaining_days / config.days,
        min(obs.cash_cents // config.unit_cost_cents, 32) / 32,
        float(obs.day == 1),
        float(obs.market_report is not None),
        float(obs.forecast is not None),
        float(_REPORT in obs.legal_actions),
        float(_FORECAST in obs.legal_actions),
    ]


def _can_buy_both(obs: Observation, config: EnvironmentConfig) -> bool:
    return (
        _REPORT in obs.legal_actions
        and _FORECAST in obs.legal_actions
        and obs.cash_cents >= config.market_report_fee_cents + config.forecast_fee_cents
        and obs.clock_minute + config.market_report_minutes + config.forecast_minutes <= config.cutoff_minute
    )


def _network() -> nn.Sequential:
    return nn.Sequential(
        nn.Linear(_FEATURES, _HIDDEN), nn.ReLU(),
        nn.Linear(_HIDDEN, _HIDDEN), nn.ReLU(), nn.Linear(_HIDDEN, 3),
    )


def _terminal_values(
    markets: list[MarketInputs], openings: list[list[Observation]], config: EnvironmentConfig,
) -> Tensor:
    """Settle parallel paired branches over identical markets through the last day."""
    # Axis 0 is market, axis 1 is the day from which we branch, and axis 2 is purchase package.
    fields = torch.tensor([
        [[row.demand, row.public_today, row.public_tomorrow, row.market_report, row.forecast]
         for row in market.days]
        for market in markets
    ], dtype=torch.int32)
    stock = torch.tensor([[obs.stock for obs in market] for market in openings], dtype=torch.int32)
    cash = torch.tensor([[obs.cash_cents for obs in market] for market in openings], dtype=torch.int32)
    purchasable = torch.tensor([
        [[True, _REPORT in obs.legal_actions, _FORECAST in obs.legal_actions, _can_buy_both(obs, config)]
         for obs in market]
        for market in openings
    ])
    fees = torch.tensor([
        0, config.market_report_fee_cents, config.forecast_fee_cents,
        config.market_report_fee_cents + config.forecast_fee_cents,
    ], dtype=torch.int32)
    cash = cash.unsqueeze(-1) - torch.where(purchasable, fees, 0)
    stock = stock.unsqueeze(-1)
    initial = torch.arange(config.days - 1)
    for offset in range(config.days):
        day = initial + offset
        last = day >= config.days - 1
        available = (day < config.days).view(1, -1, 1)
        demand, public_today, public_tomorrow, report, forecast = (
            fields.index_select(1, day.clamp_max(config.days - 1)).unbind(dim=2)
        )
        today = public_today.unsqueeze(-1)
        tomorrow = public_tomorrow.unsqueeze(-1)
        if offset == 0:
            today = torch.where(
                purchasable & torch.tensor([False, True, False, True]), report.unsqueeze(-1), today,
            )
            tomorrow = torch.where(
                purchasable & torch.tensor([False, False, True, True]), forecast.unsqueeze(-1), tomorrow,
            )
        leftovers = (stock - today).clamp_min(0)
        orders = torch.minimum((tomorrow - leftovers).clamp_min(0), cash // config.unit_cost_cents)
        orders = torch.where(last.view(1, -1, 1), 0, orders)
        sold = torch.minimum(stock, demand.unsqueeze(-1))
        cash = torch.where(available, cash + sold * config.selling_price_cents - orders * config.unit_cost_cents, cash)
        stock = torch.where(available, stock + orders - sold, stock)
    residual_value = min(config.unit_cost_cents, config.terminal_unit_nrv_cents)
    return cash + stock * residual_value


def _opening_states(markets: list[MarketInputs], config: EnvironmentConfig) -> list[list[Observation]]:
    threshold = make_baselines(config)["uncertainty_threshold"]
    env = ShopEnvironment(config, record_transitions=False)
    result = []
    for market in markets:
        behavior = Random(f"paired-advantage-v1:behavior:{market.seed}")
        obs = env.reset(market)
        states = []
        while obs is not None:
            states.append(obs)
            choice = behavior.randrange(10)
            if choice < 7:
                action = threshold(obs)
                while action is not _STOP:
                    obs = env.step(action).observation
                    action = threshold(obs)
            elif choice == 7 and _REPORT in obs.legal_actions:
                obs = env.step(_REPORT).observation
            elif choice == 8 and _FORECAST in obs.legal_actions:
                obs = env.step(_FORECAST).observation
            obs = env.step(_STOP).observation
        result.append(states)
    return result


def _post_tool_observation(
    obs: Observation, market: MarketInputs, action: Action, config: EnvironmentConfig,
) -> Observation:
    # Fork just for the tool reveal. The simulator keeps the action clock and legal mask authoritative.
    branch = ShopEnvironment(config, record_transitions=False)
    branch.reset(market)
    branch._observation = obs
    return branch.step(action).observation


def _check_terminal_values(
    markets: list[MarketInputs], openings: list[list[Observation]], values: Tensor, config: EnvironmentConfig,
) -> None:
    # Reconcile the vectorized ledger with the normal simulator at the first, middle and final decisions.
    for index in range(min(3, len(markets))):
        market = markets[index]
        for day in (0, (config.days - 2) // 2, config.days - 2):
            initial = openings[index][day]
            for package_index, actions in enumerate(_PACKAGES):
                if len(actions) == 2 and not _can_buy_both(initial, config):
                    continue
                if actions and actions[0] not in initial.legal_actions:
                    continue
                env = ShopEnvironment(config, record_transitions=False)
                env.reset(market)
                env._observation = initial
                worth = initial.cash_cents + initial.stock * config.unit_cost_cents
                for action in actions:
                    worth += env.step(action).reward_cents
                while env.observe() is not None:
                    worth += env.step(_STOP).reward_cents
                if worth != values[index, day, package_index].item():
                    raise RuntimeError("Paired vector ledger diverged from the reference simulator")


def _dataset(markets: list[MarketInputs], config: EnvironmentConfig) -> tuple[Tensor, Tensor, Tensor]:
    x, targets, masks = [], [], []
    for first in range(0, len(markets), 96):
        batch = markets[first:first + 96]
        openings = _opening_states(batch, config)
        values = _terminal_values(batch, openings, config)
        _check_terminal_values(batch, openings, values, config)
        for market, states, outcomes in zip(batch, openings, values.tolist(), strict=True):
            for obs, (stop, report, forecast, both) in zip(states, outcomes, strict=True):
                report_legal = _REPORT in obs.legal_actions
                forecast_legal = _FORECAST in obs.legal_actions
                both_legal = _can_buy_both(obs, config)
                x.append(_features(obs, config))
                targets.append([report - stop, forecast - stop, both - stop])
                masks.append([report_legal, forecast_legal, both_legal])
                if both_legal:
                    after_report = _post_tool_observation(obs, market, _REPORT, config)
                    after_forecast = _post_tool_observation(obs, market, _FORECAST, config)
                    x.extend((_features(after_report, config), _features(after_forecast, config)))
                    targets.extend(([0, both - report, 0], [both - forecast, 0, 0]))
                    masks.extend(([False, True, False], [True, False, False]))
        print(f"Generated paired branches for {first + len(batch)} / {len(markets)} training markets", flush=True)
    return torch.tensor(x, dtype=torch.float32), torch.tensor(targets, dtype=torch.float32) / _TARGET_SCALE, torch.tensor(masks)


def _fit(data: tuple[Tensor, Tensor, Tensor], seed: int) -> nn.Sequential:
    torch.manual_seed(seed)
    network = _network()
    optimizer = torch.optim.Adam(network.parameters(), lr=0.002)
    inputs, labels, mask = data
    for epoch in range(_EPOCHS):
        for group in torch.randperm(len(inputs)).split(1024):
            estimates = network(inputs[group])
            included = mask[group]
            loss = (estimates[included] - labels[group][included]).square().mean()
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
        if epoch in (7, 15):
            optimizer.param_groups[0]["lr"] *= 0.5
    return network.eval()


def _controller(networks: list[nn.Sequential], margin_cents: int, config: EnvironmentConfig):
    def choose(obs: Observation) -> Action:
        if len(obs.legal_actions) == 1:
            return _STOP
        inputs = torch.tensor(_features(obs, config), dtype=torch.float32)
        with torch.inference_mode():
            report, forecast, both = torch.stack([network(inputs) for network in networks]).mean(dim=0).tolist()
        best, value = _STOP, margin_cents / _TARGET_SCALE
        if _REPORT in obs.legal_actions and report > value:
            best, value = _REPORT, report
        if _FORECAST in obs.legal_actions and forecast > value:
            best, value = _FORECAST, forecast
        if both > value and _can_buy_both(obs, config):
            best = _REPORT
        return best

    return choose


def _score(simulators: tuple[MarketInputs, ...], config: EnvironmentConfig, choose) -> dict:
    env = ShopEnvironment(config, record_transitions=False)
    results, calls = [], []
    for market in simulators:
        obs = env.reset(market)
        worth = config.opening_cash_cents + config.opening_stock * config.unit_cost_cents
        paid = 0
        while obs is not None:
            action = choose(obs)
            paid += action is not _STOP
            step = env.step(action)
            obs = step.observation
            worth += step.reward_cents
        calls.append(paid)
        results.append(worth)
    return {"mean_final_net_worth_cents": mean(results), "mean_tool_calls": mean(calls)}


def load_paired_controller(output_dir: Path, config: EnvironmentConfig):
    """Load the validation-selected ensemble without inspecting any evaluation market."""
    selection = json.loads((output_dir / "selection.json").read_text(encoding="utf-8"))
    if selection["environment"] != asdict(config):
        raise ValueError("Paired policy environment does not match its frozen selection")
    weights = output_dir / "weights.pt"
    digest = sha256(weights.read_bytes()).hexdigest()
    if digest != selection["weights_sha256"]:
        raise ValueError("Paired policy failed exact checkpoint verification")
    networks = []
    for state in torch.load(weights, map_location="cpu", weights_only=True):
        network = _network()
        network.load_state_dict(state)
        networks.append(network.eval())
    margin = selection["margin_cents"]
    return f"paired-advantage:margin-{margin}:sha256:{digest}", _controller(networks, margin, config)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--protocol", type=Path, default=DEFAULT_CONFIG)
    parser.add_argument("--train-markets", type=int, default=_TRAIN_MARKETS)
    args = parser.parse_args()
    protocol, config = load_protocol(args.protocol)
    training_seeds = list(range(_TRAIN_START, _TRAIN_START + args.train_markets))
    if not training_seeds or set(training_seeds).intersection(
        seed for split in protocol["seeds"].values() for seed in split
    ) or training_seeds[-1] >= 50001:
        parser.error("training markets must be nonempty and disjoint from protocol and final evaluation markets")
    args.output.mkdir(parents=True, exist_ok=False)
    torch.set_num_threads(1)
    markets = [generate_market(config, seed) for seed in training_seeds]
    data = _dataset(markets, config)
    networks = []
    for seed in _LEARNING_SEEDS:
        networks.append(_fit(data, seed))
        print(f"Fit paired advantage model for seed {seed}", flush=True)
    validation = validation_markets(protocol, config, None)
    baselines = {name: _score(validation, config, policy) for name, policy in make_baselines(config).items()}
    scores = [
        {"margin_cents": margin, **_score(validation, config, _controller(networks, margin, config))}
        for margin in _MARGINS
    ]
    winner = max(scores, key=lambda score: (score["mean_final_net_worth_cents"], score["margin_cents"]))
    weights = args.output / "weights.pt"
    torch.save([network.state_dict() for network in networks], weights)
    selection = {
        "method": "paired_counterfactual_advantage_v1",
        "environment": asdict(config),
        "training_seeds": training_seeds,
        "learning_seeds": list(_LEARNING_SEEDS),
        "epochs": _EPOCHS,
        "training_rows": len(data[0]),
        "continuation": "STOP after the day of the paired purchase",
        "validation_seeds": [market.seed for market in validation],
        "validation_baselines": baselines,
        "validation_candidates": scores,
        "margin_cents": winner["margin_cents"],
        "weights_sha256": sha256(weights.read_bytes()).hexdigest(),
    }
    (args.output / "selection.json").write_text(json.dumps(selection, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"validation_baselines": baselines, "validation_candidates": scores, "selected": winner}, indent=2))


if __name__ == "__main__":
    main()
