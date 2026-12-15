# Little Signal Shop follow-up experiment

The v1 results motivated a follow-up on selective information acquisition. The main outcome remains 90-day final net worth with the same prices, information fees, replenishment rule, reward, and simulator as v1. The fixed primary reference is the original uncertainty-threshold policy.

## Development

- Run a separate three-day positive control with profitable and unprofitable forecast purchases.
- Compare the original 32×32 DQN with a six-step DQN on the same 128 training markets and five learning seeds. Both use the same episode quota, network width, exploration schedule, and checkpoint episodes. The optional `n_step` field changes the backup length. Truncate at termination and mask illegal bootstrap actions.
- Fit a paired-return policy on distinct training markets. For a public decision state, estimate the terminal-wealth difference between buying a tool and stopping when both branches share the same market and continuation policy. The trained agent receives only the observation at inference.
- Use the same 24 development markets for both model families. Select within each family by mean final net worth on those markets, then select the final learned method by its highest development mean. Use the DQN in a tie between families. Preserve every candidate score. The original v1 leave-out seeds are excluded from tuning and the new comparison.

## Locked comparison

The evaluation seed IDs in `research/configs/baselines-v2.json` fix 512 previously unused market paths, 50001–50512. This file retains the v1 configuration schema and environment identifiers. Freeze the selected candidate and model artifact hashes before generating these markets. Evaluate the selected method and all three original baselines on each identical 90-day market input. Report the DQN ablation on development markets and identify whether the final policy is DQN or paired-return learning.

Record paired differences in final net worth against the fixed threshold reference, tool calls, fees, unfilled demand, and stops taken while a tool was available. Use 10,000 paired bootstrap resamples of markets, and independently resample learning seeds when the selected method has multiple separately deployed fits. A positive mean difference and a 95% interval above zero support higher final net worth. Selective behavior requires both paid calls and stops when an information purchase is possible. Record the evaluation once, without using its outcomes to select, tune, or rerun a policy on that split.
