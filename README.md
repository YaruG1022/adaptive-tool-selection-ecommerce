# Adaptive Tool Selection for E-Commerce Agents

[English](README.md) · [简体中文](README.zh-CN.md) · [Verify the results](#verify-the-results) · [Run the app](#run-the-app) · [Experiment guide](research/README.md)

**Little Signal Shop** is a 90-day retail simulation. An agent can pay for better demand estimates before the shop orders stock. Every dollar spent on information leaves one less dollar for inventory. The agent learns **which estimates to buy and when to stop**. All policies use the same rule to decide how many units to order.

In the final experiment, **PPO trained from scratch increased average final net worth by $194.72 per market (+7.78%)** over the uncertainty-threshold rule. It spent $117.13 less on information and sold 20.16 more units per market across 512 simulated test markets.

## How a forecast can pay for itself

The [two-day test case](tests/fixtures/worked-example-v1.json) starts with $100 and five units. Nobody buys today. The free estimate predicts five sales tomorrow, but eight customers will arrive.

```mermaid
flowchart LR
    A["5 units in stock"] --> B["Use free estimate of 5"]
    A --> C["Pay $2 for a forecast of 8"]
    B --> D["Order 0, sell 5"]
    C --> E["Order 3, sell 8"]
    D --> F["Finish with $145"]
    E --> G["Finish with $155"]
    classDef gain fill:#dcfce7,stroke:#15803d,color:#14532d
    class G gain
```

Each extra sale earns $4 after the $5 purchase cost. Three extra sales earn $12, leaving **$10 after the forecast fee**. If the shop lacks the cash to change the order, the same forecast can cost $2 without generating a single extra sale.

## How the agent decides

In the [Python experiment](contracts/environment-v1.md), the shop sells one product for $9 per unit. On days 1–89 the agent sees cash, stock and two free estimates at 09:00. It can buy each tool once, in either order, if it can pay the fee and receive the result by 10:30.

```mermaid
flowchart TD
    A["09:00 · Receive stock and free estimates"] --> B{"Choose a legal action"}
    B -->|MARKET_REPORT| C["Estimate for today · $1 · 30 min"]
    B -->|FORECAST| D["Estimate for tomorrow · $2 · 60 min"]
    C --> E["Update cash, time and estimates"]
    D --> E
    E --> B
    B -->|STOP| F["Prepay tomorrow's order"]
    F --> G["Serve today's customers from stock"]
    classDef paid fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
    classDef trade fill:#dcfce7,stroke:#15803d,color:#14532d
    class C,D paid
    class F,G trade
```

`STOP` ends the information search for that day. The shop receives the order the next morning. Day 90 has only the final delivery, sales and settlement. Each step rewards the change in net worth. Unsold units are worth $3 each at the end.

## Results

The threshold rule estimates how much a tool might change the order and buys it when the estimated margin exceeds the fee. The table shows **mean final net worth per 90-day market**. Each difference compares policies on identical demand and signals **within that row**.

| Experiment | Test markets | Learned policy | Comparison policy | Mean difference | Paired 95% CI |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Deep Q-Network (DQN)](docs/held-out-v1-results.md) | 64 | $2,503.09 | Threshold $2,550.33 | **−$47.23** | −$68.63 to −$26.36 |
| [Proximal Policy Optimization (PPO) from scratch](docs/ppo-initialization-results.md) | 512 | $2,697.40 | Threshold $2,502.68 | **+$194.72** | $190.70 to $198.73 |

All five DQN checkpoints chose `STOP` at every decision in 320 test episodes. Lost sales outweighed the saved fees. PPO averaged 86.32 paid calls per market versus 163.06 for the threshold rule. The two studies used different test markets and training budgets, so their results cannot isolate the effect of switching algorithms.

### Follow-up experiments

Each comparison below uses 512 markets. The first two use separate test sets. The last reuses the PPO markets above.

- [Learning from paired simulations](docs/held-out-v2-results.md) improved net worth by **$209.29** over the threshold rule. The study also tests one-step and six-step DQN updates.
- [Adding reinforcement learning to the supervised policy](docs/warm-start-rl-results.md) gained **$2.27** over the same frozen policy.
- [Keeping supervised scores in PPO](docs/ppo-initialization-results.md#how-the-supervised-starting-policy-affected-ppo) gained **$14.07** over PPO from scratch with the same three training seeds.

## Verify the results

From the repository root, run this check with Python 3.10+ and the standard library.

```sh
python -B scripts/verify_report.py
```

The [script](scripts/verify_report.py) regenerates the 512 markets, reruns three fixed rules and reads [3,072 saved PPO outcomes](artifacts/ppo-initialization/ppo-markets.csv). It checks Table 5 of the CPTS 580 report and both paired confidence intervals without retraining. A successful run ends with `Table 5 and both paired comparisons verified.`

To train the policies yourself, follow the [DQN instructions](research/README.md#run-the-baseline-comparison) or the [PPO reproduction guide](docs/ppo-initialization-results.md#rebuild-the-policies-from-training-data). The experiments used Python 3.12.4 and CPU PyTorch 2.8.0.

## Run the app

**Browser demo.** Open `index.html` in Edge, Chrome or Firefox with the repository folders intact. Try manual play in **Warehouse** or run the built-in comparison in **Research Lab**. This JavaScript demo uses its own simulation. The reported results come from Python. Switch between English and Chinese in the header.

**Train and replay a DQN.** From the repository root in PowerShell, run the following commands. For other shells see the [server guide](research/README.md#run-the-web-research-app).

```powershell
python -m pip install -r research/requirements-dqn.txt
$env:PYTHONPATH = (Resolve-Path 'research/src').Path
python -B -m little_signal_shop.web
```

1. Open [the local app](http://127.0.0.1:8000). In **Research Lab**, choose **Train and evaluate**. Inspect the training curves, per-episode data and saved configuration, or download the evaluation JSON.
2. In **Warehouse**, select **Watch agent decisions** to replay a saved evaluation. Switch between **Animation** and **Data** on the same day to check fees, unfilled demand and net worth.
3. For a fresh 90-day run, expand **Run live inference**, enter a market seed and choose **Run agent**. This requires a completed DQN training run or a local Phase 4 checkpoint archive. PPO runs from the command line.

The server saves runs in `artifacts/web-runs/`. Manual play, demo state and imported records reset on reload. To inspect a previous experiment, [export a browser bundle](research/README.md#export-research-records-for-the-browser) and open **Import evaluation / research records (JSON)** in Research Lab. Full runs and model weights are excluded from Git.

## Project files

| Path | Contents |
| --- | --- |
| [research/src/little_signal_shop/](research/src/little_signal_shop/) | Environment, replenishment rule, controllers, experiments and web server |
| [research/configs/](research/configs/) and [contracts/](contracts/) | Market splits, hyperparameters, decision timing and evaluation protocols |
| [src/](src/) and [app.js](app.js) | Browser demo, warehouse playback, training views and JSON validation |
| [tests/](tests/README.md) | Python, Node.js and browser checks |
| [Project plan](FINAL_PROJECT_PLAN.md) and [implementation history](docs/implementation-plan.md) | Original CPTS 580 proposal and development phases |

No project license has been selected.
