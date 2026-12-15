# Experiment outputs

The repository includes three small files used by [the report verification script](../scripts/verify_report.py).

- [ppo-markets.csv](ppo-initialization/ppo-markets.csv) stores results for 512 markets, three training seeds and two PPO policies.
- [baseline-check.json](ppo-initialization/baseline-check.json) records the reference comparisons with the fixed policies.
- [held-out/summary.json](ppo-initialization/held-out/summary.json) records the PPO comparison with and without supervised scores.

Git ignores new experiment outputs here. Use a fresh directory for each run. The [research guide](../research/README.md) explains how to generate DQN checkpoints, browser bundles and web runs. The [PPO guide](../docs/ppo-initialization-results.md) explains how to rebuild the policies and verify a new evaluation.

Keep large logs, checkpoints and screenshots local. Small deterministic test inputs belong in [tests/fixtures/](../tests/fixtures/).
