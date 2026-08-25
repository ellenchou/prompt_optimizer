# ADR-0001：基于 DeepSeek Harness 的原生自主 Prompt 优化项目

- 状态：Accepted；盲化观测、Controller Lease、Hypothesis Ledger、Candidate/Artifact Foundation、Atomic Screen 与 Selection Evaluation 开发切片已实现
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

新能力通过 Cordis 插件和已有扩展点组合，不修改核心 agent loop。能力按照 Service Definition、Service Provider 和 Consumer 三个角色建设；产品级 Policy、Agent Preset 与 Bundle 必须等待 protected evaluation、晋级和完成证书形成完整治理闭环后才能授予写权限。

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

<a id="strategic-routing-ownership"></a>

## 战略路由所有权与原子动作

Harness Agent 是研究策略的唯一主动路由器。每次模型工具调用最多提交一个会改变研究状态的原子动作；动作产生新的 Candidate、指标、Evidence、预算事实或状态 revision 后，控制权必须返回 Agent，由 Agent 重新 `observe` 并选择下一步。系统不得在一次工具调用内部自动跨越 hypothesis、candidate generation、screen、selection evaluation、continuation 和 gate request 等多个研究决策点。

Kernel 返回当前 revision 下的 `allowed_actions`，并验证 Agent 选择的动作、预算、证据引用、数据权限和状态前置条件。Kernel 不在多个合法研究方向之间替 Agent 选择，只有非法输入、硬预算耗尽、Job 完成事实、Gate 裁决和原子提交结果等确定性情况可以强制状态转换。

`ExperimentRequest` 只能被解析为一个 `AtomicExperimentSpec`。该 Spec 描述一次有界实验的输入 identity、假设引用、候选或证据范围、资源预留、执行参数和期望产物，不得携带后继节点、整轮执行路线、自动 continuation、自动 finalist 选择或自动 Gate 请求。Job 完成只提交该原子实验的事实和 artifact，然后唤醒下一轮 Agent 决策。

原 Prompt 自优化 Graph 以“复用算子、不复用战略连线”的方式迁移。指标计算、数据对齐、批任务提交与恢复、Candidate 物化、Screen、selection evaluation、Artifact 写入和其他确定性节点可以成为内部 Operator；`runner.py`、`routing.py`、端到端 `workflow.py` 和内嵌 LLM 决策节点不得成为新系统的顶层控制器。一个 Operator 内部可以保留提交、轮询、对齐、计算和原子落盘等机械步骤，但不能自动选择下一个研究动作。

| Agent 动作 | 确定性系统职责 | 控制权归还点 |
|---|---|---|
| 提出、修订或淘汰 hypothesis | 校验 schema、证伪条件、revision 和引用 | Hypothesis Ledger 提交后 |
| 生成或物化 Candidate | 校验作用域、lineage、配额和 Artifact identity | Candidate 提交后 |
| 请求 Screen 或 selection evaluation | 预留硬预算、隔离数据、执行评估并计算指标 | 评估事实提交后 |
| continue、reframe 或 switch domain | 校验父代、Cluster、预算和合法状态转换 | Directive 提交后 |
| request gate | 校验 gate-ready identity 并执行隔离评估 | Gate 结果与终态提交后 |

模型工具不得暴露 `run_optimization`、Graph 节点名、任意脚本或可以表达整轮固定路线的通用执行参数。自主性的验收依据不是 Agent 是否启动了旧 Workflow，而是每个新证据点之后，下一条战略边是否由 Agent 在当时的 Observation 上选择。

## 模型工具

完整架构的目标工具集合如下。当前开发切片实现 `prompt_optimization_observe`、`prompt_optimization_hypothesis`、`prompt_optimization_experiment` 与 `prompt_optimization_recover`；实验工具支持 `materialize_candidate`、`screen_candidate` 和 `evaluate_candidate`，并且只在 `examples/prompt-optimizer/` 开发组合中通过人工 Controller attach 授予写权限：

| 工具 | 作用 | 主要限制 |
|---|---|---|
| `prompt_optimization_observe` | 返回盲化 Study 观测 | 不返回 dev/protected 原始内容或文件路径 |
| `prompt_optimization_hypothesis` | 提出、修订或淘汰假设 | 必须包含证伪条件并使用 expected revision |
| `prompt_optimization_experiment` | 提交一个有界研究动作 | 当前允许物化 Candidate、启动 `static-v1` Screen 或启动 `selection-v1` 配对评估 |
| `prompt_optimization_request_gate` | 申请确定性晋级评估 | 仅接受 gate-ready candidate，并受审批策略控制 |
| `prompt_optimization_recover` | 恢复丢失 Job 的非终态 Evaluation Run | 仅在原 Job 不存在时递增 attempt，不重复 Run、实验或预算预留 |

Study 创建、附着、Controller Lease 转移和强制终止只允许直接人类操作，不向普通自主回合开放。

## 封闭动作集合

完整架构的封闭动作集合包括 `prepare`、`propose_hypothesis`、`materialize_candidate`、`screen_candidate`、`open_episode`、`continue`、`split_cluster`、`reframe_hypothesis`、`switch_domain`、`request_gate`、`mark_exhausted` 和 `recover`。当前 Kernel 实现 Controller Lease、Hypothesis Ledger、`materialize_candidate`、`screen_candidate`、`evaluate_candidate` 与 Evaluation recovery；新增动作必须先扩展类型、状态转换、预算规则、Policy、文档和测试，不得通过通用执行动作绕过该集合。

每个写动作携带 `study_id`、`expected_revision`、`action_id`、`idempotency_key`、`harness_session_id`、`goal_id`、研究理由、证据引用和预算请求。成功结果返回新 revision、预算变化、artifact hash 和下一步允许动作。

## 状态和持久化

Study 使用 `CREATED`、`PREPARING`、`READY`、`EXPLORING`、`JOB_RUNNING`、`GATE_READY`、`GATE_RUNNING`、`COMPLETED`、`EXHAUSTED`、`BLOCKED` 和 `FAILED` 状态。

项目使用自身的 SQLite 数据库保存 Study 状态和控制记录，并启用 WAL。当前 schema version 7 在 Controller、Hypothesis 与 Candidate 表之外维护 `selection_manifests`、`selection_samples`、`evaluation_runs`、`evaluation_actions`、`evaluation_call_results` 和 `budget_reservations`。Checkpoint Prompt、Selection manifest、Candidate Prompt 与成功 Evaluation 的聚合 Evidence JSON 由项目自己的私有内容寻址 Artifact Store 保存；数据库保存 Candidate identity 与 lineage、Evaluation scope 与 attempt、冻结 evaluator route、私有调用结果、状态、hash、预算结算和 opaque reference。Harness Job identity 只记录为某个 Evaluation attempt 的进程内执行句柄，并通过 `prompt-optimization/evaluation-job` Session Event 与持久化 Run 关联。作为模型可见 Tool 输入，Candidate 提交参数也会按 Harness 规则保留在 Session 日志中。原始 Selection 输入、期望输出和逐调用输出不会进入 Session；每次 Selection 模型调用前会写入 `prompt-optimization/evaluation-llm-request` 重建事件，其中只包含 Artifact reference、template identity、调用坐标、冻结 evaluator 配置及 system/user Prompt hash。Gate 与 completion certificate 表仍未实现。

Harness Session Event 记录 Goal、Study 绑定和模型可见交互；SQLite 记录实验事实；Artifact Store 记录实验产物。三个来源通过 opaque ID 和 hash 关联，不复制各自拥有的完整状态。

## 数据隔离

Agent 的观测只包含目标、约束、prompt hash、checkpoint hash、领域优先级、聚合失败簇、假设状态、frontier 摘要、selection 指标、gate-ready candidate ID、剩余预算、允许动作和 opaque artifact reference。

模型输入、Session Event、工具结果和普通日志不得包含 dev/protected 样本、逐样本输出、protected 路径或可反推出 protected 内容的细粒度值。`request_gate` 只返回 candidate ID、重复次数、聚合指标、pass/veto、稳定 reason code 和 certificate hash。

工具返回在写入 Session Event 前执行递归泄漏检查。protected 执行只存在于确定性协议内部，Agent 无法请求读取其中间状态。

## 预算治理

Harness Goal Round 是外层思考轮数限制，不是硬预算。Kernel 强制执行最大 episode 数、candidate 数、模型调用数、selection 样本数、gate 请求数、protected 执行次数、并发 Job 数和 wall time。

Agent 可以在剩余硬预算内分配资源。`materialize_candidate` 在 Candidate、Artifact metadata、Study Artifact scope 与 revision 提交的同一 SQLite transaction 中原子扣减一个 `candidates` 单位。`screen_candidate` 在启动 Job 前原子预留一个 `episodes` 单位。`evaluate_candidate` 根据冻结 Selection manifest 的样本数与重复次数，在同一 transaction 中预留一个 `episodes` 单位、两组配对调用所需的 `model_calls`，以及 baseline/Candidate 两侧所需的 `selection_samples`。成功 settlement 提交全部预留。Selection 每次首次持久化调用结果时，会在同一 transaction 中提交对应的 `model_calls` 与 `selection_samples` 用量；后续取消、超时或 worker 失败保留这些已消费额度，只释放未消费余额。Job admission、绑定失败或尚无完成调用的失败会释放全部预留。余额按 `hard_limit - used - reserved` 计算，幂等重放与 recovery 不会重复预留或扣减，并发动作不能通过分别读取旧余额突破总预算。

## 并发与恢复

每个 Study 只有一个 Controller Lease，Lease 绑定 Harness session、Goal 和 revision。Session fork 默认只读，新 Session 必须经过人类授权才能取得控制权。

Candidate 物化先写入唯一 `prepared` action，再原子写入 Artifact，最后在第二个 SQLite transaction 中提交 Candidate、lineage、Artifact metadata、预算和新 Study revision。相同幂等键可恢复该 prepared action；其他 Study mutation 会返回 `ACTION_IN_PROGRESS`，不能越过未完成动作。Screen 与 Selection preparation 都在一个 transaction 中创建持久化 Evaluation Run、首个 attempt 与全部预算 reservation，再由 Local Provider 启动并绑定 Harness Job。Selection Run 还冻结 checkpoint/Candidate Prompt reference、可信 manifest hash 与 evaluator route；每个完成的模型调用先写入私有 `evaluation_call_results`，崩溃恢复只重放缺失调用。Kernel settlement 先于 Job 终态；持久化 Run 是实验事实，Job ID 只是进程内 attempt handle。Harness 重启后，只有在记录的 Job 已不存在时才能显式 `recover`，恢复会沿用 Run、reservation 与已有调用结果并递增 attempt。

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
| `packages/prompt-optimization/tool-prompt-optimization/` | 模型工具 Consumer、参数校验和 typed JSON 投影 |
| `packages/prompt-optimization/command-prompt-optimization/` | 人工 Controller Lease 查询、附着、转移和释放命令 |
| `packages/client/ui-prompt-optimization/` | 基于持久 Session 事件的 Web 会话行展示 |
| `packages/prompt-optimization/prompt-optimization-policy/` | 权限、审批和 Goal 完成策略 |
| `packages/bundle/prompt-optimizer/` | opt-in 组合包 |
| `apps/cli/config/agent-presets/prompt-optimizer/` | 完整治理闭环验收后再引入的最小权限 Agent Preset |
| `examples/prompt-optimizer/` | 可运行示例和 keyless snapshot 场景 |
| `python/prompt-optimization/` | 独立确定性优化内核和实验协议 |

实际包名遵守 `@deepseek-ai/dsh-<name>` 命名规则，每个新 package 包含 invariant companion、严格 TypeScript 配置、README 和必要测试。

## Agent 权限

目标专用 Preset 包含 Goal、Job、Prompt Optimization tools、Ask User 和 compaction，并排除 bash、通用文件系统、Web tool、subagent 与运行时自修改工具。当前开发组合能够物化 Candidate，执行 `static-v1` Screen 与 `selection-v1` 配对评估，为 episode、模型调用与 Selection 样本原子预留／结算硬预算，并显式恢复丢失 Job，但 protected evaluation、Gate、晋级、completion certificate 与多轮自主 continuation 尚未形成完整闭环，因此仓库仍不发布可写产品 Preset。写工具、人工 Controller 命令和实验 Preset 只存在于开发示例中；Web Bundle 可以加载只读展示插件，但不会因此向 Agent 授予 Prompt Optimization 能力。

Provider 使用 `ctx.subprocess` 管理本地进程、取消和进程树。配置仅允许项目内部入口和明确的环境变量引用，不允许模型提交 executable、cwd、module path 或任意环境变量。

## 实施阶段

### 2026-08-24 实施记录

当前开发切片落地了盲化观测、Controller Lease、Hypothesis Ledger、Candidate/Artifact Foundation、Atomic Screen 与 Selection Evaluation。仓库自有的 Python/SQLite Study Store 使用 schema version 7，拒绝旧数据库且不提供 pre-release migration。`selection_manifests` 与 `selection_samples` 保存可信非 protected 数据集，`evaluation_runs` 保存 scope、冻结 identity 与 attempt，`evaluation_actions` 保存 Screen、Selection 或 recovery 动作及绑定 Job，`evaluation_call_results` 私下保存可恢复的逐调用输出，`budget_reservations` 保存每项资源的预留总量、已提交量、已释放量与 `reserved`、`committed`、`released` 或 `partially_committed` 状态。

版本化 RPC 除 `observe`、`controller_lease`、`hypothesis` 与 `experiment` 外，还提供内部 `evaluation_bind`、`evaluation_execute`、`evaluation_settle`、`evaluation_abandon` 和 `evaluation_recover`。`ctx.promptOptimization` Service Definition 暴露 `observe(agent, request)`、`commitControllerLease(agent, request)`、`commitHypothesis(agent, request)`、`commitExperiment(agent, request)` 与 `recoverEvaluation(agent, request)`。本地 Provider 只接受 exact live Agent，从 `ctx.goals` 取得当前 Goal，并把可信 Session ID、Goal ID 与 Goal phase 传给 Kernel；模型和命令参数不能提供或覆盖这些 identity。

Controller 的 `acquire`、`transfer` 与 `release` 只能通过人工 `/prompt-optimizer` 命令提交。假设、Candidate、Screen 与 recovery 写入都要求调用 Session 和 active Goal 拥有 active Controller Lease。`materialize_candidate` 持久化 Candidate Prompt、lineage、Artifact metadata 与一个 `candidates` 单位；`screen_candidate` 创建 Screen Run 并预留一个 `episodes` 单位；`evaluate_candidate` 要求已成功 Screen 的 Candidate，冻结 checkpoint、manifest 与 evaluator identity，并一起预留 `episodes`、`model_calls` 和 `selection_samples`。Local Provider 启动 `prompt-optimization-evaluation` Job、先绑定 Job identity，再执行 `static-v1` worker 或通过 `ctx.llm` 执行 checkpoint/Candidate 配对调用。Kernel 从可信输入或持久化调用结果重新计算 canonical evidence，并在 Job 进入终态前完成预算 settlement；Provider 不能提交自称成功的 metrics 或 evidence。

Evaluation Run identity 跨进程重启保持稳定，Harness Job ID 只标识当前进程中的 attempt。Job admission 失败会通过 `evaluation_abandon` 释放 reservation；所有者取消、worker 超时与 worker 失败分别以稳定 reason code 结算并释放预算。记录的 Job 消失后，Agent 只能通过单独的 `prompt_optimization_recover` 动作启动新 attempt；同一 Run 不会重复创建或重复预留预算。

开发示例执行 Goal 创建、人工 attach、observe、一次 hypothesis 写入、Candidate 物化、Screen Job 与 Selection Job，并在每个 mutation 或 settlement 后重新 observe。Study revision 从 3 依次增至 4、5、6、7、8、9 和 10。成功路径将 `episodes` used 从 2 增至 4、`model_calls` 从 0 增至 2、`selection_samples` 从 0 增至 4，将 reservation 清零，并持久化 checkpoint Prompt、Selection manifest、Candidate Prompt 与两个 Evaluation evidence Artifact。

开发专用 Web 入口复用现有 Web 应用、新 Session 的 Agent Preset 选择器和会话 Tool 行。`@deepseek-ai/dsh-client-ui-prompt-optimization` 只根据持久化 Tool 与 `command/run` 事件展示观测、假设、Candidate、Screen、Selection、recovery 和人工 Controller 命令；Evaluation 行显示 Run、Candidate、scope、profile、attempt、Job、冻结 Selection identity、聚合证据、多资源预算状态与 revision，不显示 Prompt 原文、Selection 输入、期望输出、逐调用输出、worker 日志或文件路径。它不调用 Prompt Optimization Service、不读取 SQLite 或 Artifact Store，也不直接修改 Study。

该切片仍不执行 protected evaluation、Gate、晋级 Candidate、签发 completion certificate 或产品级多轮自主 continuation，因此仓库不发布产品级 Prompt Optimizer Preset 或 Bundle。当前 Web 能力不是独立 Dashboard，也不提供 Candidate 对比、直接 Job 控制、晋级控制或浏览器写操作。

### 阶段一：独立基础、账本、Candidate 与原子 Evaluation Foundation

建立项目内部 Python package、SQLite Study Store、版本化 RPC、Service Definition、Local Provider、盲化观测工具、人工 Controller 命令、原子假设写工具、Candidate/Artifact 持久化、`static-v1` Screen 与 `selection-v1` 配对评估协议、Harness Job 适配、多资源预算预留／结算、私有调用 checkpoint、显式 Job 丢失恢复和独立性 gate。Protected evaluation、Gate、晋级、完成证书与产品级多轮自治属于后续阶段。

### 阶段二：Shadow

Agent 生成假设和动作但不直接控制实验，系统记录 Agent 决策并与基准策略对比。该阶段验证观测质量、数据泄漏、动作可解释性和预算建议。

### 阶段三：Bounded control

Agent 可以执行有界 episode 和 continuation，晋级评估需要人工批准。该阶段验证事务、幂等、并发拒绝、Job 取消、崩溃恢复和硬预算。

### 阶段四：Autonomous

Agent 自主组织多轮实验并申请晋级，确定性系统独立裁决，Policy 使用 completion certificate 结束 Goal。只有前述阶段的验收条件全部满足后才启用该模式。

## 验证策略

当前 Python 测试覆盖 schema version 7、旧版本拒绝、bootstrap、Controller 与 Hypothesis 状态机、Candidate identity 与 lineage、Artifact 完整性与 reparse metadata 拒绝、Screen/Selection preparation、重复 Screen 拒绝、target/guard 覆盖、三资源 reservation、逐调用预算提交、私有调用 checkpoint、canonical settlement、伪造结果拒绝、确定性评分、Job bind、成功／取消／失败 settlement、abandon、recovery、幂等重放、stale attempt、大型合法 work 和 protected/Selection 泄漏检查。

当前 TypeScript 测试覆盖 strict RPC parsing、Evaluation/Candidate 与 reservation invariant、exact live Agent 与 active Goal 要求、Job bind-before-worker、settlement-before-terminal、owner cancellation、timeout/failure 分类、admission rollback、live-Job recovery rejection、Session Job correlation、工具参数约束与 Web replay projection。

真实 Loader keyless e2e 与 `test:snapshot` 场景覆盖人工 attach 后的 observe → hypothesis → Candidate → Screen Job → observe → Selection Job → settled observe，并从 Session JSONL、SQLite 和 Artifact Store 核对 revision 3 → 10、两条 Job event、三资源预算、私有调用结果和五个内容 hash。真实 Web composition e2e 覆盖新 Session 选择实验 Preset、模式锁定、Screen/Selection 专属会话行、Selection 与 protected 数据排除和刷新恢复；组件测试覆盖 Run/Job、多预算与 aggregate-only 投影。真实模型 e2e 在没有密钥时自跳过，并以持久化状态而不是模型声明判定 Screen 与 Selection settlement。Protected evaluation、晋级和 completion certificate 的验证随对应能力一起实现。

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
7. 建立 Artifact Store、Candidate identity 和 lineage。
8. 建立版本化 RPC 协议和本地运行入口。
9. 建立 Prompt Optimization Service Definition。
10. 建立 Local Provider 和 Harness Job 适配。
11. 建立模型工具和 typed JSON 输出。
12. 建立权限、审批、Lease、completion certificate 和 Goal 完成 Policy。
13. 建立专用 Prompt Optimizer Preset 和 opt-in Bundle。
14. 建立独立可运行 example、keyless fixture 和 snapshot。
15. 完成基础观测与账本、Shadow、Bounded control 和 Autonomous 四阶段验证。
16. 通过独立性、数据隔离、预算、恢复、晋级和 Goal 完成验收。
