# 电子商务智能体的自适应工具选择

[English](README.md) · [简体中文](README.zh-CN.md) · [验证实验结果](#验证实验结果) · [运行应用](#运行应用) · [实验指南](research/README.md)

**Little Signal Shop（小信号商店）** 模拟一家商店连续 90 天的经营。每天订货前，智能体可以花钱购买更准确的需求估计。每花 1 美元买信息，能用来进货的现金就少 1 美元。智能体学习**什么时候买信息、买哪一种、什么时候停止**。所有策略都按同一套规则计算订货量。

在最终实验的 512 个模拟测试市场上，**从零训练的 PPO 让商店的期末净资产比不确定性阈值策略平均多出 194.72 美元（+7.78%）**。每个市场平均少花 117.13 美元购买信息，同时多卖出 20.16 件商品。

## 一份预测怎样赚回成本

[两天的测试用例](tests/fixtures/worked-example-v1.json)从 100 美元现金和 5 件库存开始。今天无人购买。免费估计显示明天能卖出 5 件，实际需求却是 8 件。

```mermaid
flowchart LR
    A["现有库存 5 件"] --> B["免费估计为 5 件"]
    A --> C["花 2 美元购买预测，结果为 8 件"]
    B --> D["不进货，卖出 5 件"]
    C --> E["进货 3 件，卖出 8 件"]
    D --> F["期末净资产 145 美元"]
    E --> G["期末净资产 155 美元"]
    classDef gain fill:#dcfce7,stroke:#15803d,color:#14532d
    class G gain
```

商品进价 5 美元，售价 9 美元。多卖 3 件能多赚 12 美元，**扣掉 2 美元预测费，净增 10 美元**。如果现金不足，即使预测准确，商店也可能无法多进货，白白付出 2 美元。

## 智能体如何做决定

[Python 实验](contracts/environment-v1.md)只模拟一种商品。第 1 至 89 天，每天早上 9 点，智能体能看到现金、库存和两份免费估计。两种付费工具每天各能使用一次，先后顺序不限。商店必须付得起费用，并能在 10 点 30 分前拿到结果，恰好在截止时刻收到也有效。

```mermaid
flowchart TD
    A["09:00 收货，获取免费估计"] --> B{"选择可用动作"}
    B -->|MARKET_REPORT| C["今日需求估计 · 1 美元 · 30 分钟"]
    B -->|FORECAST| D["明日需求估计 · 2 美元 · 60 分钟"]
    C --> E["更新现金、时间和需求估计"]
    D --> E
    E --> B
    B -->|STOP| F["按补货规则预付明天的货款"]
    F --> G["用现有库存满足今天的需求"]
    classDef paid fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
    classDef trade fill:#dcfce7,stroke:#15803d,color:#14532d
    class C,D paid
    class F,G trade
```

`STOP` 表示当天不再购买信息。订购的商品次日到货。第 90 天只收货、销售和结算。每一步的奖励等于净资产的变化，期末剩余库存按每件 3 美元计价。

## 实验结果

阈值策略先估计一份信息可能让订货量改变多少，再判断潜在毛利能否覆盖工具费。下表列出各策略**每个市场经营 90 天后的平均净资产**，金额均为美元。每一行中的两种策略面对相同的需求和可获取的信息。

| 实验 | 测试市场数 | 学习策略 | 对照策略 | 平均差值 | 配对 95% 置信区间 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [深度 Q 网络（DQN）](docs/held-out-v1-results.md) | 64 | 2,503.09 | 阈值策略 2,550.33 | **−47.23** | −68.63 至 −26.36 |
| [从零训练的近端策略优化（PPO）](docs/ppo-initialization-results.md) | 512 | 2,697.40 | 阈值策略 2,502.68 | **+194.72** | 190.70 至 198.73 |

5 个 DQN 模型在 320 个测试回合中每次都选择 `STOP`，因缺货少赚的钱超过了省下的工具费。PPO 平均每个市场调用付费工具 86.32 次，阈值策略为 163.06 次。两次实验的测试市场和训练预算不同，因此无法单凭两行结果判断更换算法本身带来了多少提升。

### 后续实验

以下每项比较各用 512 个市场。前两项各自使用独立的测试集，最后一项沿用上表的 PPO 测试市场。

- [对同一市场模拟不同决策，训练监督学习模型](docs/held-out-v2-results.md)，比阈值策略平均多赚 **209.29 美元**。这项实验还测试了单步和六步 DQN 更新。
- [在监督学习模型上加入强化学习](docs/warm-start-rl-results.md)，比保持原模型不变平均多赚 **2.27 美元**。
- [在 PPO 中保留监督模型给出的动作分数](docs/ppo-initialization-results.md#how-the-supervised-starting-policy-affected-ppo)，在相同的三个训练种子下，比从零训练的 PPO 平均多赚 **14.07 美元**。

## 验证实验结果

在仓库根目录运行以下命令。只需 Python 3.10 或更高版本的标准库。

```sh
python -B scripts/verify_report.py
```

[验证脚本](scripts/verify_report.py)会重新生成 512 个市场，重跑三种固定策略，并读取[已保存的 3,072 个 PPO 回合结果](artifacts/ppo-initialization/ppo-markets.csv)，核对 CPTS 580 报告的表 5 和两个配对置信区间。无需重新训练。验证成功时，最后一行会显示 `Table 5 and both paired comparisons verified.`

如需重新训练，请参阅 [DQN 实验步骤](research/README.md#run-the-baseline-comparison)或 [PPO 复现指南](docs/ppo-initialization-results.md#rebuild-the-policies-from-training-data)。原实验使用 Python 3.12.4 和 CPU 版 PyTorch 2.8.0。

## 运行应用

**浏览器演示。** 保留仓库目录结构，用 Edge、Chrome 或 Firefox 打开 `index.html`。可以在「仓库小剧场」手动试玩，也可以在「研究台」运行内置对比。浏览器演示使用独立的 JavaScript 模拟，报告中的数据来自 Python 实验。顶部按钮可以切换中英文。

**训练和回放 DQN。** 在仓库根目录用 PowerShell 运行以下命令。其他终端的启动方法见[本地服务指南](research/README.md#run-the-web-research-app)。

```powershell
python -m pip install -r research/requirements-dqn.txt
$env:PYTHONPATH = (Resolve-Path 'research/src').Path
python -B -m little_signal_shop.web
```

1. 打开[本地应用](http://127.0.0.1:8000)，在「研究台」选择「开始训练并评估」。可以查看训练曲线、逐回合数据和已保存的配置，也可以下载评估记录。
2. 在「仓库小剧场」点击「观看智能体决策」，回放已保存的评估。切换「动画视图」和「数据视图」时，选中的日期会保留，便于对照工具费、缺货件数和净资产。
3. 要在新市场经营 90 天，展开「新市场实时推理」，输入市场随机种子，再点击「启动实时推理」。此功能需要已完成的 DQN 训练任务或本地第 4 阶段的模型归档。PPO 实验通过命令行运行。

本地服务把运行记录保存在 `artifacts/web-runs/`。刷新网页会重置手动试玩、内置演示和手动导入的记录。要回放历史实验，请先[导出浏览器数据包](research/README.md#export-research-records-for-the-browser)，再到研究台打开「导入评估 / 研究记录（JSON）」。完整运行记录和模型权重不随仓库发布。

## 项目文件

| 路径 | 内容 |
| --- | --- |
| [research/src/little_signal_shop/](research/src/little_signal_shop/) | 仿真环境、补货规则、控制器、实验和本地服务 |
| [research/configs/](research/configs/) 和 [contracts/](contracts/) | 市场划分、超参数、决策时间和评估规则 |
| [src/](src/) 和 [app.js](app.js) | 浏览器演示、仓库回放、训练界面和 JSON 校验 |
| [tests/](tests/README.md) | Python、Node.js 和浏览器测试 |
| [项目计划](FINAL_PROJECT_PLAN.md)和[实施记录](docs/implementation-plan.md) | CPTS 580 最初的研究计划及各阶段实现 |

本项目尚未选择许可证。
