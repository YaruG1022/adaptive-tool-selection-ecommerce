# Adaptive Tool Selection for E-Commerce Agents

[English](README.md) | [简体中文](README.zh-CN.md)

A research project studying when an autonomous e-commerce agent should acquire information, which tool it should use, and when it should stop investigating under uncertainty and cost.

Little Signal Shop includes a standalone browser prototype with an animated warehouse, Research Lab, and read-only Business Replay, alongside a Python environment for training and evaluating tool-selection policies.

## Final report and PPO verification

Run `python -B scripts/verify_report.py` from the repository root to check Table 5 and the paired comparisons using the saved PPO outcomes. The [PPO reproduction guide](docs/ppo-initialization-results.md) also covers training from scratch and reproducing the supervised comparison. The browser demo shows the original DQN.

**Status.** Phases 0–6 are complete, from preserving the browser prototype through evaluating the trained policies and integrating the archived results into Research Lab and Business Replay. [Implementation plan](docs/implementation-plan.md#phase-overview)

**First evaluation.** The evaluation covered 512 episodes across 64 synthetic held-out markets, using three baseline policies and five selected Deep Q-Network (DQN) checkpoints. The DQN policies made zero tool calls across their 320 episodes. Their mean final net worth was $47.23 lower than the uncertainty-threshold baseline, with a 95% paired bootstrap interval of −$68.63 to −$26.36 for DQN minus baseline. [Held-out evaluation report](docs/held-out-v1-results.md)

## Research direction

The working research title is *RL-Guided Adaptive Tool Selection for Long-Horizon Autonomous E-Commerce Agents* (CPTS 580, Topic B: New Application).

The first experiment runs in Python with one product, a fixed selling price, and a 90-day horizon. The controller chooses between a same-day market report, a next-day demand forecast, and stopping. All compared methods use the same replenishment rule. The evaluation uses matched markets, multiple training seeds, held-out markets, and paired confidence intervals.

The project plan documents the decision clock and a worked example. [Project plan](FINAL_PROJECT_PLAN.md)

## Run the prototype

Download or clone this public repository and open `index.html` in Edge, Chrome, or Firefox. Keep the directory structure intact. The warehouse and built-in demonstration run directly from disk without a build step.

For web training and live model runs, install the Python research dependency and start the local server from the repository root in PowerShell.

```powershell
python -m pip install -r research/requirements-dqn.txt
$env:PYTHONPATH = (Resolve-Path 'research/src').Path
python -B -m little_signal_shop.web
```

Open [the local app](http://127.0.0.1:8000). Warehouse can start training, open a completed evaluation, or run a trained model for 90 days with a market seed. Choose **Animation** or **Data** to see the same operating record and selected day. The data view shows the total fees, unfilled units, and latest or final net worth alongside a daily table. Research Lab has detailed training charts, playback, history, and downloads. Web runs are saved under `artifacts/web-runs/`. Live runs use a completed training run or the local Phase 4 archive. [Web server and research setup](research/README.md#run-the-web-research-app)

In Animation view, **Watch agent decisions** plays the saved record from day 1 through day 90 in one click. Use the player's date selector to inspect a specific day.

The interface starts in English. The header's `中文` / `English` button switches languages without resetting the current screen, store, experiment settings, selected record, or playback. Reloading starts a fresh English session.

Lucide 1.17.0 icons load from a pinned unpkg URL. If the resource is unavailable, icons may be absent; business logic and controls still run.

To view the held-out evaluation, open **Research Lab → Import research records** and select `artifacts/phase6-research-v1.json` if you already have the archive. Use the replay buttons in the results table to open individual records in Business Replay.

Generated runs, checkpoints, and browser bundles are ignored by Git. In a fresh checkout, run the baseline comparison, train and evaluate the DQN, then export a bundle for import. [Reproduce the experiments](research/README.md#run-the-baseline-comparison) · [Export the browser bundle](research/README.md#export-research-records-for-the-browser)

## What works today

| Screen | Implemented behavior |
| --- | --- |
| Warehouse | Operate the manual shop, start training, or review saved and live agent runs with the warehouse animation or a daily data table |
| Research Lab | Train and evaluate a fresh model through the local server, follow or replay training progress, download results, import archives, and run the built-in browser comparison |
| Business Replay | Play recorded decisions and receipts from the manual shop, browser demonstration, formal evaluation, or a live model run. Inspect tool calls, sales, settlement, and post-hoc demand |

Playback supports pause, speed changes, skipping, and reduced motion. Experiment pause is independent of warehouse playback. The manual store starts on day 28; research demonstration episodes run from day 1 through day 90.

The manual shop, browser demonstration, and locally imported records stay in browser memory and reset on refresh. Server-side training and live model runs are saved on disk. Returns, promotions, and broader accounting remain future work. The browser demonstration applies its own ending inventory discount.

## Implementation phases

0. Preserved the original browser prototype and verified its core interactions.
1. Documented the environment rules for decisions, accounting, rewards, randomness, and episode records.
2. Built the headless Python environment and verified it against deterministic fixtures.
3. Compared three baseline policies on 24 validation markets and froze the evaluation protocol.
4. Trained the DQN tool-selection controller with two configurations and five training seeds per configuration.
5. Evaluated on 64 held-out markets and reported the paired comparison, six sensitivity scenarios, and limitations.
6. Added archive import, evaluation and validation charts, and Business Replay of recorded episodes.

See the [baseline results](docs/baseline-v1-results.md), [training and selection](docs/dqn-v1-training.md), and [Python run and test guide](research/README.md).

## Repository structure

```text
index.html / styles.css / i18n.js / app.js   Active browser prototype
FINAL_PROJECT_PLAN.md                       Agreed research direction
docs/implementation-plan.md                  Implementation phases and acceptance criteria
contracts/                                  Research environment and episode record specifications
src/                                        Research import validation and presentation
research/configs/                           Frozen environment settings and seed splits
research/src/little_signal_shop/             Python environment, experiments, and browser export
tests/                                      Python, JavaScript, and browser checks
scripts/                                    Reserved project commands
artifacts/                                  Ignored generated output; README remains tracked
CODEX_SETUP_INSTRUCTIONS.md                  Historical local/GitHub setup instructions
```

The environment and fixed baselines use the Python standard library. DQN training, evaluation, and their tests use the dependency in [requirements-dqn.txt](research/requirements-dqn.txt).

## Verification and limitations

Local verification passed 39 Python tests, five JavaScript tests, and Chromium integration checks for archive import, bilingual replay, and preservation of manual shop state. The web workflow was also verified with fresh training, result download, Warehouse playback, and a saved 90-day live run. [Test instructions](tests/README.md)

The experimental results apply to the single-product simulation with a fixed selling price and replenishment rule. [Scope and reproduction](docs/held-out-v1-results.md#limits-and-reproduction)

## License

No project license has been selected. The owner should choose a license before distributing the project under an open-source license.
