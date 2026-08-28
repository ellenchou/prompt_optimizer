# Agent Note: Harness 原生自主 Prompt 优化器

Status: proposed

[English](2026-08-20-harness-native-autonomous-prompt-optimizer.md) | 中文

## 问题

Prompt 优化需要一个 agent，使其能够跨多个 Round 自主选择研究目标、假设、实验和预算分配，同时不能获得指标、protected 数据、硬预算或晋级的裁决权。将模型决策保留在固定工作流内部只能提供局部选择，不能形成持久化的自主研究循环。

项目还需要一个自包含仓库。通过运行时导入、共享产物或软链接依赖原 Prompt 优化仓库，会使构建和实验依赖未声明的外部状态。

## 提案

在本仓库内基于已经纳入的 DeepSeek Harness 源码基线建设 Prompt Optimizer。专用 Harness agent 负责研究决策，确定性优化内核负责持久化 Study 状态、动作校验、数据隔离、硬预算、评估和晋级证书。

每个模型可见命令最多执行一个战略动作。新的 Candidate、评估、Evidence、预算或 revision 事实产生后，控制权返回 Harness agent，由 Agent 观察新状态并选择下一步。Kernel 发布允许动作并拒绝非法选择，但不会在多个合法研究方向之间替 Agent 决策，强制安全转换和终态转换除外。

Experiment Worker 可以在一个 Job 内保留确定性的提交、轮询、对齐、指标计算和原子写入步骤，但不能把 hypothesis、Candidate 生成、Screen、selection evaluation、continuation 或 promotion evaluation 串成完整优化 Workflow。现有 Graph Node 可以转化为 Operator；原 Runner、Routing 和战略边不能成为 Harness 控制面。

通过 Cordis Service Definition、Service Provider、Consumer、策略、preset 和 opt-in 组合包增加该能力，不修改核心 agent loop。Service、Provider、Consumer、终态 Policy 和自主开发组合已经实现；该提案继续负责受支持的产品 preset 与 opt-in Bundle，以及明确的默认配置和生命周期策略。详细架构、分阶段实施和验收检查见 [ADR-0001](../../../../ADR/0001-harness-native-autonomous-prompt-optimization.md#strategic-routing-ownership)。

## 仓库所有权

所有生产源码、配置、提示词、schema、迁移、fixture 和产物均属于本仓库。原 Prompt 优化仓库可以为设计提供参考，但不是运行时依赖。`origin` 指向 Prompt Optimizer 仓库，`upstream` 用于有计划地同步 DeepSeek Harness 源码。

## 考虑过的替代方案

**扩展固定 Python 工作流。** 该方案保留现有拓扑，但不能让 agent 持久地掌握跨实验研究决策。

**让 Agent 启动完整 Graph。** 该方案只把启动权交给模型，启动后的战略边仍由 Graph 决定，因此本质上仍是 Workflow，而不是自主研究循环。

**从 Harness 调用原仓库。** 该方案减少初始实现工作，但会产生未声明的路径、环境和产物依赖，项目无法独立构建。

**让 agent 直接掌握评估和晋级。** 该方案表面自治程度最高，但无法强制保证 protected 数据隔离、可重复指标、硬预算和单调晋级。

**修改核心 agent loop。** Harness 已经提供 Goal、Job、Tool、Policy、Approval、Session Event 和 preset 扩展点，修改循环只会扩大不必要的影响范围。

## 验收条件

1. agent 自主选择假设、实验、继续探索、领域切换、预算分配和晋级申请。
2. 指标、数据隔离、候选持久化、protected 评估、硬预算和晋级裁决完全由确定性代码负责。
3. Study 状态能够承受 Harness 进程或 Job 丢失，且不会重复已经提交的工作或预算扣减。
4. 模型可见事件和工具结果不包含 protected 样本或 protected 文件路径。
5. 原 Prompt 优化仓库不存在时，本仓库仍能构建、测试和运行。
6. 不存在指向原 Prompt 优化仓库的软链接、导入路径、配置或产物路径。
7. 能力通过插件组合实现，不修改核心 agent loop。
8. 每个产生新研究证据的动作都在下一战略动作开始前将控制权返回 Agent。
9. 任何 Tool 或 Experiment Spec 都不能表达完整优化 Round、Graph 节点序列、自动 continuation 或自动 promotion request。
10. 受支持的产品 preset 与 opt-in Bundle 使用已记录的默认配置、升级行为和运维所有权暴露这项受治理能力。

## 风险

本仓库需要承担确定性优化内核的维护成本，不能在运行时复用原仓库。与完整 Graph Run 相比，原子战略动作会增加 Agent Turn、Session Event 和恢复点。维护 DeepSeek Harness 源码基线还需要有计划地同步上游并审查冲突。策略或观测脱敏缺陷可能向模型暴露 protected 证据，因此无人值守运行前必须依次通过 observe-only、shadow、bounded-control 和 autonomous 阶段。
