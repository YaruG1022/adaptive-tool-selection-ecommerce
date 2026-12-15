# Selective information acquisition on 512 new markets

The frozen paired-advantage policy earned **$209.29 more final net worth per episode** than the original uncertainty-threshold policy. The paired 95% bootstrap interval was **[$205.48, $213.06]**. It earned more in all 512 tested markets and bought approximately half as many signals. The comparison uses the same product, prices, fees, replenishment rule, and 90-day horizon as v1. Each policy faced the same saved input path on each synthetic market.

| Policy | Final net worth | Paid calls | Tool fees | Unfilled units |
| --- | ---: | ---: | ---: | ---: |
| No tools | $2,473.17 | 0.00 | $0.00 | 133.07 |
| Fixed order | $2,496.86 | 178.00 | $267.00 | 60.96 |
| Uncertainty threshold | $2,512.73 | 163.23 | $252.06 | 60.72 |
| Paired-advantage policy | **$2,722.02** | **84.74** | **$127.04** | **38.89** |

Values are episode means. The paired policy saved $125.01 in fees and fulfilled 21.83 additional units per episode relative to the threshold policy. It stopped with a paid action still available an average of 67.93 times per episode. The bootstrap resamples matched markets. The five learned networks are components of one frozen ensemble.

## Which changes mattered

In the three-day positive control, either one-step or six-step DQN bought the informative forecast on 18 of 18 beneficial opening decisions and stopped on 14 of 18 openings with a redundant forecast. In the full 90-day experiment, both DQN arms averaged $2,456.17 at each of the three checkpoints on the same 24 validation markets. Every saved model still chose STOP when replaying those opening states. Six-step targets brought the estimated first-day STOP return closer to the observed return, while raising the overestimate near day 89.

The selected method fit five supervised neural networks on 239,232 observations from 896 additional training markets. It learned the dollar difference between paired simulator branches that share a market and continuation. Its inputs at decision time are restricted to currently observable information. The ensemble averaged $2,688.13 on the 24 validation markets, compared with $2,469.42 for the threshold rule. The weights and the selected purchase margin were locked before generating markets 50001–50512.

The held-out result establishes an advantage for this trained policy in the specified simulator. The paired-advantage method uses more development markets and simulator-generated labels, so the two methods do not provide a compute- and data-matched comparison of learning algorithms.

## Reproduce the follow-up

Run from the repository root with Python and PyTorch installed. Use a new output directory.

### Three-day diagnostic

The diagnostic exits with status 1 if any opening decision is wrong or incurs regret. The recorded one-step and six-step models each bought the useful forecast in 18 of 18 cases but correctly skipped the redundant forecast in only 14 of 18. This produces `"passed": false` for both settings. Inspect the per-seed counts in the JSON. The 90-day runs below use their own markets and do not depend on this diagnostic.

```powershell
$env:PYTHONPATH = (Resolve-Path 'research/src').Path
python -B -m little_signal_shop.experiments.positive_control
```

### 90-day comparison

```powershell
$env:PYTHONPATH = (Resolve-Path 'research/src').Path
$runRoot = 'artifacts/selective-tool-v2-replay'
$protocol = 'research/configs/baselines-v2.json'

python -B -m little_signal_shop.experiments.baseline_comparison --config $protocol --output "$runRoot/baselines"
python -B -m little_signal_shop.experiments.train_dqn --protocol $protocol --config research/configs/dqn-v2.json --validation-inputs "$runRoot/baselines/market_inputs.json" --baseline-summary "$runRoot/baselines/summary.json" --output "$runRoot/dqn" --workers 4
python -B -m little_signal_shop.experiments.paired_advantage --protocol $protocol --output "$runRoot/paired"
python -B -m little_signal_shop.experiments.evaluate_followup freeze --protocol $protocol --dqn "$runRoot/dqn" --paired "$runRoot/paired" --output "$runRoot/frozen_selection.json"
python -B -m little_signal_shop.experiments.evaluate_followup evaluate --selection "$runRoot/frozen_selection.json" --output "$runRoot/held-out"
```

The [follow-up protocol](../contracts/evaluation-v2.md) specifies the split and primary comparison. The original follow-up records are in `artifacts/dqn-v2-reproduction/`, `artifacts/v2-paired-dev/`, and `artifacts/selective-tool-v2/`. The final directory contains the pinned selection, exact market inputs, 2,048 episode metrics, 512 paired differences, and the summary. The paired bootstrap interval and all episode ledgers reconcile from these records.
