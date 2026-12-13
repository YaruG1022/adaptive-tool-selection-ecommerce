# PPO results and reproduction guide

## Verify the final report

Run the following command from the repository root with Python 3.10 or newer. The check uses the standard library and the [recorded PPO outcomes](../artifacts/ppo-initialization/ppo-markets.csv). It requires no training or downloaded weights.

```sh
python -B scripts/verify_report.py
```

The script regenerates markets 80001–80512 and checks their combined hash. It replays the three fixed rules, recalculates Table 5 and checks both paired confidence intervals with 10,000 bootstrap draws. The CSV stores each policy’s final net worth and fees in cents, tool calls and unfilled demand for all six PPO runs. Each row identifies one market. Each column after the ID identifies the starting policy, training seed and measure.

## Table 5. Mean results per 90-day market

| Policy | Episodes | Final net worth | Tool fees | Calls | Unfilled units |
| --- | ---: | ---: | ---: | ---: | ---: |
| No tools | 512 | $2,453.91 | $0.00 | 0.00 | 134.91 |
| Fixed order | 512 | $2,486.66 | $267.00 | 178.00 | 60.54 |
| Uncertainty threshold | 512 | $2,502.68 | $251.92 | 163.06 | 60.31 |
| PPO from scratch | 1,536 | $2,697.40 | $134.79 | 86.32 | 40.14 |

PPO from scratch finished $194.72 (7.78%) above the threshold rule, with a paired 95% interval of $190.70 to $198.73. It saved $117.13 in fees and sold 20.16 more units per market on average. The [fixed-rule comparison](../artifacts/ppo-initialization/baseline-check.json) uses the same 512 test paths as the comparison below. The [original DQN test](held-out-v1-results.md) used 64 different markets.

## How the supervised starting policy affected PPO

The supervised starting policy increased mean final net worth by **$14.07 per 90-day market (+0.52%)** under the same PPO procedure. The 95% paired bootstrap interval was **[$11.17, $17.40]**, resampling the three matched training seeds and 512 matched test markets. The warm arm led in all three training-seed pairs. Averaging across seeds on each market, it led in 417 markets, tied in 1, and trailed in 94.

| Mean per market | Cold PPO | Supervised-start PPO | Warm minus cold |
| --- | ---: | ---: | ---: |
| Final net worth | $2,697.40 | $2,711.47 | **+$14.07** |
| Tool fees | $134.79 | $124.72 | −$10.07 |
| Tool calls | 86.32 | 81.64 | −4.67 |
| Units sold | 677.86 | 678.89 | +1.03 |
| Unfilled units | 40.14 | 39.11 | −1.03 |

| Training seed | Selected update, cold / warm | Final net worth, cold | Final net worth, warm | Warm minus cold |
| ---: | :---: | ---: | ---: | ---: |
| 9173 | 20 / 4 | $2,694.62 | $2,712.08 | +$17.46 |
| 9187 | 20 / 6 | $2,698.47 | $2,710.70 | +$12.22 |
| 9203 | 18 / 4 | $2,699.11 | $2,711.65 | +$12.54 |

Differences are calculated before rounding. Lower tool fees accounted for $10.07 of the gain. The cold arm learned to buy tools selectively, making 86.32 calls per test episode on average. On validation, its mean final net worth rose from $2,490.52 at initialization to $2,729.55–$2,733.38 at the selected updates across seeds. This contrasts with the earlier all-STOP DQN outcome and shows that PPO can learn from scratch in this simulator. The $14.07 estimate applies to this shared PPO training budget, these three training seeds, and continued access to the supervised prior. Diagnosing the original DQN run would require comparisons within DQN.

## Experimental design

Both arms used the same proximal policy optimization (PPO) settings and the same net-worth reward in the single-product, 90-day simulator. Each training seed had the same trainable network weights at initialization and the same random generator state before sampling. The cold arm began with a uniform distribution over legal actions. The warm arm began with the original supervised scores, which remained a fixed additive component. Both arms applied the same KL penalty relative to their respective starting policies. The warm arm's supervised pretraining is the source of the prior.

The three matched training seeds were 9173, 9187, and 9203. Each run used 1,280 training markets, with four episodes per market, and the same 128 validation markets to select the best checkpoint after an update. Seed 9173 reused the archived warm run. The other five runs used the same training code and settings. The six selected checkpoints were locked before generating 512 fresh test markets. All six policies faced each saved path under the same replenishment rule and accounting.

An independent check verified the locked file hashes, regenerated the 512 market fingerprints from the saved paths, and checked that they were disjoint from prior test sets. All 3,072 episode ledgers, 1,536 paired differences, and the 10,000-draw confidence interval reconciled with the archived results.

## Rebuild the policies from training data

The [protocol](../contracts/evaluation-ppo-initialization.md) gives the selection rules. The [archived summary](../artifacts/ppo-initialization/held-out/summary.json) reports the six runs. The commands below regenerate the supervised ensemble before training PPO and use a fresh directory for every output. They recreate the original warm run for seed 9173. The original environment used Python 3.12.4 and CPU PyTorch 2.8.0. Use a fresh Python environment and run these commands in PowerShell at the repository root. The final command compares the regenerated metrics against the recorded results. Numerical differences across environments may affect checkpoint selection.

```powershell
python -m pip install -r research/requirements-dqn.txt --index-url https://download.pytorch.org/whl/cpu
$env:PYTHONPATH = (Resolve-Path 'research/src').Path
$run = 'artifacts/ppo-initialization-replay'
$teacher = "$run/teacher"
python -B -m little_signal_shop.experiments.paired_advantage --protocol research/configs/baselines-v2.json --output $teacher
foreach ($seed in 9173, 9187, 9203) {
    python -B -m little_signal_shop.experiments.train_warm_start_rl --from-scratch --seed $seed --output "$run/development/cold-$seed"
    python -B -m little_signal_shop.experiments.train_warm_start_rl --teacher $teacher --seed $seed --output "$run/development/warm-$seed"
}
python -B -m little_signal_shop.experiments.evaluate_ppo_initialization freeze --teacher $teacher --development "$run/development" --original-warm "$run/development/warm-9173" --output "$run/frozen_selection.json"
python -B -m little_signal_shop.experiments.evaluate_ppo_initialization evaluate --selection "$run/frozen_selection.json" --output "$run/held-out"
python -B scripts/verify_report.py --markets "$run/held-out/metrics.csv"
```

The two sets of IDs in the output refer to different sources of variation. Each training seed produces a policy. Every policy faces the same 512 test markets. The script pairs policies by market before resampling market IDs and training seeds.
