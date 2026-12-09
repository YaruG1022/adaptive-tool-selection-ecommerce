# 电子商务智能体的自适应工具选择（Adaptive Tool Selection for E-Commerce Agents）

[English](README.md) | [简体中文](README.zh-CN.md)

本项目研究自主电子商务智能体（autonomous e-commerce agent）在存在不确定性和成本时，应何时获取信息、选择哪一种工具，以及何时停止调查。

Little Signal Shop（小信号商店）提供可独立运行的浏览器原型（browser prototype），包含仓库动画、研究台和只读经营回放（read-only business replay）。配套的 Python 环境用于训练和评估工具选择策略（tool-selection policies）。

**当前进度。** 第 0–6 阶段已完成，涵盖原型保留、策略训练与评估，以及将研究归档（research archive）接入研究台和经营回放。 [实施计划](docs/implementation-plan.md#phase-overview)

**首轮评估。** 三种基线策略（baseline policies）和五个选定的深度 Q 网络（Deep Q-Network, DQN）检查点（checkpoints）在 64 个合成留出市场（synthetic held-out markets）上共完成了 512 个回合。DQN 策略在对应的 320 个回合中均未调用工具。其平均期末净资产（mean final net worth）比不确定性阈值策略（uncertainty-threshold policy）低 47.23 美元，差值的 95% 配对自助法置信区间（paired bootstrap confidence interval）为 −68.63 至 −26.36 美元。 [留出评估报告（held-out evaluation report）](docs/held-out-v1-results.md)

## 研究方向（Research direction）

研究暂定题目为 *RL-Guided Adaptive Tool Selection for Long-Horizon Autonomous E-Commerce Agents*，属于 CPTS 580 的 Topic B: New Application。首轮实验采用强化学习（reinforcement learning, RL）训练工具选择策略。

首轮实验（initial experiment）在 Python 中运行，只模拟一种商品、固定售价和 90 天经营期。控制器（controller）在当日市场快报（same-day market report）、次日需求预测（next-day demand forecast）和停止调查之间选择。各方法共用固定补货规则（fixed replenishment rule）。评估使用匹配的市场条件、多个训练随机种子（training seeds）、留出市场（held-out markets）和配对置信区间（paired confidence intervals）。

项目总计划记录了决策时钟（decision clock）和结算算例（worked example）。 [项目总计划](FINAL_PROJECT_PLAN.md)

## 运行原型（Run the prototype）

下载或克隆（clone）这个公开仓库（public repository），保留目录结构，再用 Edge、Chrome 或 Firefox 打开根目录中的 `index.html`。仓库小剧场和内置演示可直接从本地运行，无需构建（build）。

要从网页训练模型或运行实时推理（live inference），在仓库根目录用 PowerShell 安装 Python 依赖（dependencies）并启动本地服务。

```powershell
python -m pip install -r research/requirements-dqn.txt
$env:PYTHONPATH = (Resolve-Path 'research/src').Path
python -B -m little_signal_shop.web
```

打开[本地网页](http://127.0.0.1:8000)。仓库小剧场可以发起从零训练、打开已完成的评估，或输入市场随机种子（market seed）让训练好的模型现场经营 90 天。切换**动画视图（Animation）**与**数据视图（Data）**可查看同一条记录和同一天。数据视图（data view）提供累计工具费、缺货件数、最新或期末净资产以及逐日表格。研究台提供详细的训练曲线、回放、历史和下载。网页发起的运行会保存到 `artifacts/web-runs/`。实时推理可使用已完成的训练结果或本地第 4 阶段归档。 [网页服务与研究环境](research/README.md#run-the-web-research-app)

在动画视图中，点击一次**观看智能体决策（Watch agent decisions）**，就会从第 1 天连续播到第 90 天。要检查特定日期，可用播放器中的日期选择框。

界面默认使用英文。顶部的 `中文` / `English` 按钮可切换语言，并保留当前页面、商店状态、实验设置、所选记录及播放状态。刷新后会重新开始一个英文会话（session）。

Lucide 1.17.0 图标（icons）通过固定版本的 unpkg 地址加载。如果该资源不可用，图标可能缺失，经营逻辑和操作控件仍可运行。

若已有归档文件，在**研究台（Research Lab） → 导入研究记录（Import research records）**选择 `artifacts/phase6-research-v1.json`，即可查看留出评估（held-out evaluation）结果。可通过结果表中的回放按钮打开单条经营记录。

Git 忽略生成的实验产物、检查点（checkpoints）和浏览器导入文件。从新副本复现时，先运行基线比较（baseline comparison），再训练并评估深度 Q 网络（Deep Q-Network, DQN），最后导出供浏览器导入的文件。 [复现实验](research/README.md#run-the-baseline-comparison) · [导出浏览器导入文件](research/README.md#export-research-records-for-the-browser)

## 已实现功能（Implemented features）

| 页面 | 当前功能 |
| --- | --- |
| 仓库小剧场（Warehouse） | 手动经营、发起训练，用仓库动画或逐日数据表查看已保存的评估和实时推理记录 |
| 研究台（Research Lab） | 通过本地服务训练并评估新模型、查看进度、回放训练及下载结果，也可导入归档或运行内置对比 |
| 经营回放（Business Replay） | 播放手动经营、浏览器演示、正式评估或实时推理的决策和账目，查看工具调用、销量、结算与事后需求 |

播放支持暂停、变速、跳过和减少动态效果（reduced motion）。实验暂停独立于仓库播放。手动商店从第 28 天开始，研究演示回合（episodes）覆盖第 1 至第 90 天。

手动经营、浏览器演示和手动导入的归档保存在浏览器内存（browser memory）中，刷新即重置。本地服务执行的训练和实时推理会保存到磁盘。退货、促销与更完整的会计模型（accounting model）仍属后续工作。浏览器示范采用独立的期末库存折价（ending inventory discount）设定。

## 实施阶段（Implementation phases）

0. 保留原有浏览器原型（browser prototype），验证主要交互。
1. 记录环境中决策、会计、奖励、随机性及回合记录（episode records）的规则。
2. 完成无界面 Python 环境（headless Python environment），并通过确定性测试样例（deterministic fixtures）核对结果。
3. 在 24 个验证市场（validation markets）上比较三种基线策略（baseline policies），随后冻结评估方案（evaluation protocol）。
4. 使用两种配置训练深度 Q 网络（Deep Q-Network, DQN）工具选择控制器（controller），每种配置使用五个训练随机种子（training seeds）。
5. 在 64 个留出市场（held-out markets）上完成评估，报告配对比较（paired comparison）、六种敏感性分析（sensitivity analysis）情景及局限。
6. 实现研究归档导入、评估与验证图表，以及原始经营记录回放。

详见[基线结果](docs/baseline-v1-results.md)、[训练与选型](docs/dqn-v1-training.md)和 [Python 运行与测试说明](research/README.md)。

## 仓库结构（Repository structure）

```text
index.html / styles.css / i18n.js / app.js   当前浏览器原型
FINAL_PROJECT_PLAN.md                       约定的研究方向
docs/implementation-plan.md                  实施阶段和验收标准
contracts/                                  研究环境与回合记录规范
src/                                        研究记录校验与浏览器展示
research/configs/                           冻结版环境设置与随机种子划分
research/src/little_signal_shop/             Python 研究环境、实验与浏览器导出
tests/                                      Python、JavaScript 与浏览器验证
scripts/                                    预留项目命令
artifacts/                                  忽略生成产物，保留目录说明
CODEX_SETUP_INSTRUCTIONS.md                  原始本地与 GitHub 设置说明
```

研究环境和固定基线策略使用 Python 标准库（standard library）。深度 Q 网络（Deep Q-Network, DQN）的训练、评估和相关测试使用 [PyTorch 依赖（dependency）](research/requirements-dqn.txt)。

## 验证与限制（Verification and limitations）

本地验证通过了 39 项 Python 测试、5 项 JavaScript 测试和 Chromium 集成测试（integration tests）。浏览器验证覆盖归档导入、双语回放、手动商店状态保留，以及网页发起训练、下载评估、仓库播放和保存 90 天实时运行。 [测试说明](tests/README.md)

实验结果适用于采用固定售价和补货规则（replenishment rule）的单商品仿真（single-product simulation）。 [适用范围与复现说明](docs/held-out-v1-results.md#limits-and-reproduction)

## 许可证（License）

项目尚未选择许可证（license）。所有者应在按开源许可证（open-source license）分发项目之前明确授权条款。
