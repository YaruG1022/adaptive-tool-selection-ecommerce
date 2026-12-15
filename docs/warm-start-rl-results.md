# Reinforcement learning after supervised training

The reinforcement-learning policy raised mean final net worth by **$2.27 per market (+0.083%)** over the frozen supervised policy across 512 paired, held-out markets. The 95% paired bootstrap interval was **[$1.39, $3.14]**. It finished ahead in 295 markets (57.6%), tied in 38, and finished behind in 179.

| Mean per 90-day market | Supervised | Supervised + RL | Difference |
| --- | ---: | ---: | ---: |
| Final net worth | $2,732.29 | $2,734.56 | +$2.27 |
| Tool fees | $126.82 | $125.06 | −$1.76 |
| Tool calls | 84.65 | 81.67 | −2.98 |
| Units sold | 684.60 | 684.71 | +0.11 |
| Unfilled units | 38.23 | 38.12 | −0.11 |

Lower tool fees accounted for $1.76 of the average increase. The change in units sold added $0.45 in gross margin. The smaller terminal inventory write-down added $0.05. These components are rounded separately.

## Training and test design

The control is the original v2 supervised ensemble from `artifacts/v2-paired-dev`. The learner uses the same frozen ensemble and a small trainable network that adjusts its action scores. The adjustment outputs start at zero. Before locking the models, the evaluation runner verified 4,136 matching decisions between the learner at initialization and the original control on 24 complete validation paths.

The learner used proximal policy optimization (PPO) with the simulator's per-action change in net worth as reward and a discount factor of 1. The full development run used 1,280 distinct training markets, four stochastic episodes per market, and one optimization seed. The 128 validation markets selected update 4 of 20. At selection, 312 optimizer steps had used 1,024 episodes across 256 training markets. Validation final net worth rose from $2,746.84 to $2,748.77, a paired mean increase of $1.92. At update 20, the validation mean was $2,744.05.

The models and code were locked before generating 512 new market paths. Each path covers 90 simulated days. Both policies use the same demand and potential tool signals on each path, along with the same prices, replenishment rule, and starting inventory and cash. A 95% paired bootstrap interval uses 10,000 market resamples. It covers market-to-market variation for the two locked policies. Repeating training with other optimization seeds would measure additional variation.

An independent check reconciled the 1,024 episode ledgers against both the reward totals and the cash-and-inventory formula. It verified the saved model and market identifiers, all 512 paired differences, and the reported interval.

## Reproduce the experiment

Run from the repository root with [PyTorch installed](../research/requirements-dqn.txt). Use a fresh output directory. The first command after setting the paths rebuilds the supervised model. If you already ran the [v2 experiment](held-out-v2-results.md#reproduce-the-follow-up), you can set `$teacher` to that run’s `paired` directory and skip that command.

```powershell
$env:PYTHONPATH = (Resolve-Path 'research/src').Path
$run = 'artifacts/warm-start-rl-replay'
$teacher = "$run/teacher"

python -B -m little_signal_shop.experiments.paired_advantage --protocol research/configs/baselines-v2.json --output $teacher

python -B -m little_signal_shop.experiments.train_warm_start_rl --teacher $teacher --output "$run/development"
python -B -m little_signal_shop.experiments.evaluate_warm_start_rl freeze --teacher $teacher --learner "$run/development" --output "$run/frozen_selection.json"
python -B -m little_signal_shop.experiments.evaluate_warm_start_rl evaluate --selection "$run/frozen_selection.json" --output "$run/held-out"
```

The run writes the training history to `development/selection.json`, the locked selection to `frozen_selection.json`, and the summary and paired differences to `held-out/` under `$run`. See the [evaluation protocol](../contracts/evaluation-warm-start-rl.md) for the data splits and decision rule.
