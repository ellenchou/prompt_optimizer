# ADR-0001：基于 DeepSeek Harness 的原生自主 Prompt 优化项目

- 状态：Proposed
- 日期：2026-08-20
- 决策范围：DeepSeek Harness 内的 Prompt 自优化能力、自治协议、数据隔离、预算治理和晋级机制
- 目标仓库：`/Users/zhoufenghan.1/Documents/10 工作/prompt_optimizer`
- 上游基线：`https://github.com/deepseek-ai/deepseek-harness.git`，初始提交 `99f6f02`
- 参考仓库：`/Users/zhoufenghan.1/Documents/10 工作/self_evolve_prompt_graph_agent`

## 背景

现有 Prompt 自优化系统已经具备候选生成、失败案例分析、假设管理、领域 episode、候选筛选、晋级评估、protected veto、因果账本和多轮 continuation 等能力，但模型决策仍嵌入固定的 Python 图节点。系统能够在工作流内部做局部选择，却不能作为一个持久、自主、可恢复的研究 Agent，从目标出发自行组织多轮假设、实验、预算和晋级申请。

DeepSeek Harness 提供 Goal、Goal Round Driver、Job、Tool、Policy、Approval、Session Event、Agent Preset、Cordis 插件组合和受控 subprocess 等能力。它适合承载自主研究循环，但 Harness 的 Goal 和 Job 不承担实验事实、硬预算、指标权威或 protected 数据隔离，因此不能单独替代确定性实验系统。

本项目需要同时保留两类能力：Agent 对研究方向和下一步实验拥有自主性；确定性系统对数据、指标、预算和晋级拥有最终裁决权。

## 决策

在 `prompt_optimizer` 仓库内部，以纳入本仓库的 DeepSeek Harness 源码基线建设一个完整、可独立安装、运行、测试和演进的 Prompt 自优化项目。DeepSeek Harness Agent 作为自主研究员，项目内部的 Prompt Optimization Kernel 作为持久化实验控制面，受控实验实现作为确定性执行面。

原始 Prompt 自优化仓库只用于阅读和设计参考。新项目不得通过软链接、运行时 Python 路径、动态导入、相对目录穿越、共享虚拟环境、共享配置目录或共享 artifact 目录依赖原始仓库。需要复用的算法、数据结构或测试思想必须以新项目自身的代码、文档和测试重新实现，并保留适合 DeepSeek Harness 架构的明确所有权。

新能力通过 Cordis 插件和已有扩展点组合，不修改核心 agent loop。能力按照 Service Definition、Service Provider 和 Consumer 三个角色建设，并由专用 Policy 和 Agent Preset 限制权限。

## 权责划分

| 自主 Agent 掌握 | 确定性系统掌握 |
|---|---|
| 优化什么 | 指标如何计算 |
| 提出什么假设 | 数据如何隔离 |
| 下一步执行什么实验 | Candidate 如何持久化 |
| 是否继续探索、拆分问题或切换领域 | protected 数据如何执行和脱敏 |
| 是否申请晋级 | 是否满足晋级条件 |
| 如何在剩余资源内分配实验预算 | 是否超过硬预算 |

Agent 只能提交结构化研究动作，不能提交节点名、脚本、Shell 命令或任意文件路径。确定性系统只执行封闭动作集合，并在执行前验证状态 revision、控制权、预算、数据权限和动作前置条件。

## 目标架构

```mermaid
flowchart TD
    Human["人类：目标、约束和授权"] --> Goal["Harness Goal"]
    Goal --> Agent["Prompt Optimizer Agent"]
    Agent --> Tools["Prompt Optimization Tools"]
    Tools --> Policy["Prompt Optimization Policy"]
    Policy --> Service["Prompt Optimization Service"]
    Service --> Provider["Local Provider"]
    Provider --> Kernel["Durable Optimization Kernel"]
    Kernel --> Protocols["Deterministic Experiment Protocols"]
    Protocols --> Metrics["Metrics and Candidate Artifacts"]
    Protocols --> Protected["Dev and Protected Evaluation"]
    Metrics --> Store["Study Store and Artifact Store"]
    Protected --> Store
    Store --> Tools
```

### Harness Agent

Agent 负责理解目标、读取盲化观测、维护研究假设、选择下一步动作、分配软预算、决定继续或停止探索，并对满足条件的候选申请晋级。Agent 不拥有实验数据库、指标实现和 promotion 写权限。

### Prompt Optimization Service

Service Definition 暴露稳定的 TypeScript 能力接口。Provider 在同一仓库内调用项目自带的确定性优化运行时。Consumer 将能力投影为模型工具。调用结果使用可验证的 typed JSON，不要求模型解析自然语言状态。

### Optimization Kernel

Kernel 保存 Study、Action、Hypothesis、Budget、Controller Lease、Job 和 Certificate。它使用事务、CAS revision、幂等键和 prepared/committed 状态保证多轮实验能够在模型重试、工具取消或 Harness 重启后恢复。

### Deterministic Experiment Protocols

实验协议负责数据装载与隔离、baseline、失败聚类、候选生成、candidate screening、selection evaluation、重复 dev/protected 评估、晋级裁决和 artifact 写入。Harness 不能直接调用内部步骤，只能提交 Kernel 允许的高层动作。

## 独立项目约束

以下条件是架构不变量：

1. Prompt 自优化源码全部位于 `prompt_optimizer` 仓库。
2. 运行配置、schema、prompt 模板、测试 fixture、数据库迁移和示例全部位于 `prompt_optimizer` 仓库。
3. 运行时不得读取参考仓库中的 Python module、配置、prompt、数据索引或 artifact。
4. Git 工作树不得包含指向参考仓库的软链接。
5. package manifest、Cordis 配置和 subprocess 配置不得出现参考仓库绝对路径。
6. CI 和 keyless snapshot 必须在参考仓库不存在的环境中通过。
7. 独立性检查必须进入仓库顶层 gate，拒绝软链接和禁止路径引用。

## 自主循环

每个 Goal Round 先调用 `prompt_optimization_observe` 获取当前 revision、研究状态、证据摘要、剩余预算和允许动作。没有可执行假设时，Agent 调用 `prompt_optimization_hypothesis` 提出或修订可证伪假设；存在可执行假设时，Agent 调用 `prompt_optimization_experiment` 发起有界实验。

长实验由 Harness Job 承载进程生命周期，但 Python 持久化状态是实验事实来源。Job 完成通知触发下一轮观察，Agent 不进行忙轮询。Agent 根据新证据选择继续、拆分失败簇、重构假设、切换领域、申请晋级或标记资源耗尽。

Agent 可以申请 Goal 完成，但 Policy 只有在 Kernel 返回与当前 Study revision 匹配的 completion certificate 时才允许 `update_goal` 进入完成状态。

## 模型工具

第一阶段只向 Prompt Optimizer Agent 暴露以下工具：

| 工具 | 作用 | 主要限制 |
|---|---|---|
| `prompt_optimization_observe` | 返回盲化 Study 观测 | 不返回 dev/protected 原始内容或文件路径 |
| `prompt_optimization_hypothesis` | 提出、修订或淘汰假设 | 必须包含证伪条件并使用 expected revision |
| `prompt_optimization_experiment` | 启动有界研究动作 | 动作必须属于返回的 allowed actions |
| `prompt_optimization_request_gate` | 申请确定性晋级评估 | 仅接受 gate-ready candidate，并受审批策略控制 |
| `prompt_optimization_recover` | 恢复中断动作 | 不得重复扣减已提交预算或重复实验 |

Study 创建、附着、Controller Lease 转移和强制终止只允许直接人类操作，不向普通自主回合开放。

## 封闭动作集合

Kernel 接受 `prepare`、`propose_hypothesis`、`open_episode`、`continue`、`split_cluster`、`reframe_hypothesis`、`switch_domain`、`request_gate`、`mark_exhausted` 和 `recover`。新增动作必须先扩展类型、状态转换、预算规则、Policy、文档和测试，不得通过通用执行动作绕过这一集合。

每个写动作携带 `study_id`、`expected_revision`、`action_id`、`idempotency_key`、`harness_session_id`、`goal_id`、研究理由、证据引用和预算请求。成功结果返回新 revision、预算变化、artifact hash 和下一步允许动作。

## 状态和持久化

Study 使用 `CREATED`、`PREPARING`、`READY`、`EXPLORING`、`JOB_RUNNING`、`GATE_READY`、`GATE_RUNNING`、`COMPLETED`、`EXHAUSTED`、`BLOCKED` 和 `FAILED` 状态。

项目使用自身的 SQLite 数据库保存 Study 状态和控制记录，建议采用 WAL。数据库至少包含 studies、controller_leases、actions、action_attempts、hypotheses、budget_reservations、jobs、certificates 和 study_events。Prompt、metrics、candidate 和 evaluation 结果由项目自己的 Artifact Store 保存，数据库只保存索引、状态、hash 和引用。

Harness Session Event 记录 Goal、Study 绑定和模型可见交互；SQLite 记录实验事实；Artifact Store 记录实验产物。三个来源通过 opaque ID 和 hash 关联，不复制各自拥有的完整状态。

## 数据隔离

Agent 的观测只包含目标、约束、prompt hash、checkpoint hash、领域优先级、聚合失败簇、假设状态、frontier 摘要、selection 指标、gate-ready candidate ID、剩余预算、允许动作和 opaque artifact reference。

模型输入、Session Event、工具结果和普通日志不得包含 dev/protected 样本、逐样本输出、protected 路径或可反推出 protected 内容的细粒度值。`request_gate` 只返回 candidate ID、重复次数、聚合指标、pass/veto、稳定 reason code 和 certificate hash。

工具返回在写入 Session Event 前执行递归泄漏检查。protected 执行只存在于确定性协议内部，Agent 无法请求读取其中间状态。

## 预算治理

Harness Goal Round 是外层思考轮数限制，不是硬预算。Kernel 强制执行最大 episode 数、candidate 数、模型调用数、selection 样本数、gate 请求数、protected 执行次数、并发 Job 数和 wall time。

Agent 可以在剩余硬预算内分配资源，但预算请求在动作开始前预留，动作提交后结算，取消或失败按稳定规则释放。并发动作不能通过分别读取旧余额突破总预算。

## 并发与恢复

每个 Study 只有一个 Controller Lease，Lease 绑定 Harness session、Goal 和 revision。Session fork 默认只读，新 Session 必须经过人类授权才能取得控制权。

实验动作先写入 `PREPARED`，节点或阶段完成后写入持久化 checkpoint，最终原子写入 `COMMITTED` 和新 Study revision。Harness Job 丢失不等于实验事实丢失；恢复操作根据持久化 action、checkpoint 和 artifact 判断继续、提交或失败，不重复执行已经提交的步骤。

## 晋级和完成证书

Agent 只能对 gate-ready candidate 申请晋级。确定性系统验证 candidate identity、重复次数、dev/protected 结果、单 finalist 约束、阈值、veto 和硬预算，然后原子提交 promotion。

Kernel 仅在候选成功晋级、满足 exhaustion policy 或人类显式终止时生成 completion certificate。证书包含 Study ID、revision、terminal state、candidate ID 或 exhaustion reason、metrics summary hash、protected decision hash、budget audit hash 和 artifact manifest hash。

Prompt Optimization Policy 拒绝没有有效 completion certificate 的 Goal 完成请求。

## Harness 包结构

计划新增以下独立包和配置：

| 路径 | 职责 |
|---|---|
| `packages/prompt-optimization/prompt-optimization/` | Service Definition 和公共类型 |
| `packages/prompt-optimization/prompt-optimization-local/` | 本地确定性运行时 Provider |
| `packages/prompt-optimization/tool-prompt-optimization/` | 模型工具 Consumer 和展示逻辑 |
| `packages/prompt-optimization/prompt-optimization-policy/` | 权限、审批、Goal 完成和控制权策略 |
| `packages/bundle/prompt-optimizer/` | opt-in 组合包 |
| `apps/cli/config/agent-presets/prompt-optimizer/` | 最小权限 Agent Preset |
| `examples/prompt-optimizer/` | 可运行示例和 keyless snapshot 场景 |
| `python/deepseek_harness/prompt_optimization/` | 独立确定性优化内核和实验协议 |

实际包名遵守 `@deepseek-ai/dsh-<name>` 命名规则，每个新 package 包含 invariant companion、严格 TypeScript 配置、README 和必要测试。

## Agent 权限

专用 Preset 包含 Goal、Job、Prompt Optimization tools、Ask User 和 compaction。第一阶段不包含 bash、通用文件系统、Web、subagent 或运行时自修改工具，防止 Agent 绕过确定性接口。

Provider 使用 `ctx.subprocess` 管理本地进程、取消和进程树。配置仅允许项目内部入口和明确的环境变量引用，不允许模型提交 executable、cwd、module path 或任意环境变量。

## 实施阶段

### 阶段一：独立基础和 Observe-only

建立项目内部 Python package、Artifact Store、SQLite schema、RPC 协议、Service Definition、Local Provider 和只读观测工具。加入独立性 gate，并验证所有测试在参考仓库不可见时运行。

### 阶段二：Shadow

Agent 生成假设和动作但不直接控制实验，系统记录 Agent 决策并与基准策略对比。该阶段验证观测质量、数据泄漏、动作可解释性和预算建议。

### 阶段三：Bounded control

Agent 可以执行有界 episode 和 continuation，晋级评估需要人工批准。该阶段验证事务、幂等、并发拒绝、Job 取消、崩溃恢复和硬预算。

### 阶段四：Autonomous

Agent 自主组织多轮实验并申请晋级，确定性系统独立裁决，Policy 使用 completion certificate 结束 Goal。只有前述阶段的验收条件全部满足后才启用该模式。

## 验证策略

Python 测试覆盖 schema migration、CAS、幂等、Controller Lease、预算竞争、假设转换、观测脱敏、protected 泄漏、实验恢复、candidate identity、重复晋级评估和 completion certificate。

TypeScript 测试覆盖 Service/Provider composition、RPC framing、配置验证、输出限制、取消、HMR dispose、工具 schema、Session resume、fork 只读、Policy 拒绝和 Job ownership。

真实 Loader 组合测试证明包在无模型密钥环境下正确装配。Keyless snapshot 使用可重放模型输出覆盖完整的 observe、hypothesis、experiment、gate 和 complete 交互。真实模型 E2E 在没有密钥时自跳过。

独立性测试扫描 Git symlink、禁止路径字符串、package dependency、Cordis 配置、Python import path 和产物目录，并在临时环境中仅复制 `prompt_optimizer` 仓库运行关键集成测试。

## 验收条件

1. Agent 能够从一个人类目标连续执行多个实验，无需人类逐轮编排。
2. Agent 自主选择领域、假设、实验动作和预算分配。
3. 指标、数据隔离、candidate 落盘、protected 执行、晋级和硬预算始终由确定性系统裁决。
4. Harness 的模型请求、Session Event、工具结果和普通日志不包含 protected 原始内容。
5. stale revision、无 Lease、越权、超预算和非法动作均被拒绝并返回稳定错误码。
6. Harness 重启或 Job 丢失后能够恢复 Study，且不会重复实验、重复晋级或重复扣减预算。
7. 没有 completion certificate 时 Agent 不能结束 Goal。
8. 项目不包含指向参考仓库的软链接、运行时依赖或绝对路径配置。
9. 删除或移动参考仓库不影响构建、测试、示例和运行。
10. 新能力通过插件扩展实现，不修改核心 agent loop。

## 备选方案

### 继续扩展固定 Python 工作流

该方案可以继续增加智能节点，但研究决策仍受固定拓扑控制，难以获得跨实验的持久目标、自主预算分配和通用恢复能力，因此不采用。

### 让 Harness 直接调用现有仓库

该方案开发速度快，但会形成跨仓库运行时依赖、环境耦合和不可独立验证的隐式接口，也会鼓励使用软链接或路径注入，因此不采用。

### 将所有评估逻辑交给 Agent

该方案表面自治程度更高，但无法稳定保证指标一致性、protected 隔离、硬预算和 promotion 单调性，因此不采用。

### 修改 Harness 核心 agent loop

该方案会扩大变更范围，并绕过 Harness 已有 Goal、Job、Tool、Policy 和插件扩展点，因此不采用。

## 影响

该决策使 Prompt 优化从固定工作流升级为受治理的自主研究系统，同时保留确定性裁决、审计和恢复能力。项目需要承担独立实现实验内核、持久化、工具协议、策略和完整测试的成本，不能通过直接复用原仓库运行时来缩短交付时间。

项目初期允许参考原仓库的概念、算法和失败经验，但任何进入产品的能力必须在 `prompt_optimizer` 仓库中拥有明确源码、配置、文档、测试和维护责任。

## 实施清单

1. 建立独立性检查并禁止软链接及参考仓库路径。
2. 建立 Python Prompt Optimization package 和公共领域模型。
3. 建立 SQLite Study Store、事务、CAS 和 Controller Lease。
4. 建立 Hypothesis Ledger 和硬预算账本。
5. 建立盲化 Observation Builder 和 protected 泄漏检查。
6. 建立封闭动作状态机、实验 Executor 和恢复协议。
7. 建立 Artifact Store、候选身份和 completion certificate。
8. 建立版本化 RPC 协议和本地运行入口。
9. 建立 Prompt Optimization Service Definition。
10. 建立 Local Provider 和 Harness Job 适配。
11. 建立模型工具和 typed JSON 输出。
12. 建立权限、审批、Lease 和 Goal 完成 Policy。
13. 建立专用 Prompt Optimizer Preset 和 opt-in Bundle。
14. 建立独立可运行 example、keyless fixture 和 snapshot。
15. 完成 Observe-only、Shadow、Bounded control 和 Autonomous 四阶段验证。
16. 通过独立性、数据隔离、预算、恢复、晋级和 Goal 完成验收。
