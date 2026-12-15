# Project commands

## Verify the CPTS 580 results

From the repository root, run `python -B scripts/verify_report.py` with Python 3.10+ and the standard library. The script replays three fixed policies and checks the saved PPO metrics against Table 5 and both paired confidence intervals. Use `--markets path/to/metrics.csv` to check a fresh PPO evaluation. See the [PPO guide](../docs/ppo-initialization-results.md) for the full training commands.

## Train and export

Run the baseline comparison through its [Python module command](../research/README.md#run-the-baseline-comparison). The [training and evaluation commands](../research/README.md#train-and-evaluate-the-dqn) cover DQN selection, held-out evaluation, and replay.

The [browser export command](../research/README.md#export-research-records-for-the-browser) converts a saved comparison to a Research Lab import file.
