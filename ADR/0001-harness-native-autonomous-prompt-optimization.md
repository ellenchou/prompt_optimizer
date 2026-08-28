# ADR-0001：基于 DeepSeek Harness 的原生自主 Prompt 优化项目

- 状态：Accepted；自主多轮 continuation、确定性 exhaustion Completion Certificate 与双终态 Goal 完成开发切片已实现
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

新能力通过 Cordis 插件和已有扩展点组合，不修改核心 agent loop。能力按照 Service Definition、Service Provider 和 Consumer 三个角色建设；当前开发组合通过独立 Gate Policy 实施一次性人工审批，通过 Goal Round admission policy 驱动多轮自治，并通过 Completion Certificate Policy 约束 Goal 完成。产品级 Agent Preset 与 Bundle 尚未发布；其包装、默认配置、生命周期支持和升级策略需要独立决策。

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

Kernel 保存 Study、Action、Hypothesis、Budget、Controller Lease、Evaluation Run、Gate decision、promotion 和 Completion Certificate。它使用事务、CAS revision、幂等键和 prepared/committed 状态保证多轮实验能够在模型重试、工具取消或 Harness 重启后恢复。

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

长实验由 Harness Job 承载进程生命周期，但 Python 持久化状态是实验事实来源。Job 完成通知触发下一轮观察，Agent 不进行忙轮询。Agent 根据新证据选择继续、重构假设、切换领域、申请晋级或请求标记资源耗尽。Prompt Optimization autonomy policy 在每个自动 Round 前重新观察 Kernel：Controller 尚未绑定或 live Job 存在时返回 `defer`，其他所有者、不可执行状态或当前 Goal revision 的 Gate 拒绝返回 `block`，可执行动作存在时返回 `allow`。Prompt Optimization 提交与 Evaluation settlement 使用 `goal-round/wake` 触发重新准入，不进行定时轮询。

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
| continue、reframe、switch domain 或 mark exhausted | 校验来源 Episode、Evidence、状态、最小完整漏斗预算和合法终态 | Directive 或 exhaustion Certificate 原子提交后 |
| request gate | 校验 gate-ready identity 并执行隔离评估 | Gate 结果与终态提交后 |

模型工具不得暴露 `run_optimization`、Graph 节点名、任意脚本或可以表达整轮固定路线的通用执行参数。自主性的验收依据不是 Agent 是否启动了旧 Workflow，而是每个新证据点之后，下一条战略边是否由 Agent 在当时的 Observation 上选择。

## 模型工具

完整架构的目标工具集合如下。当前开发切片实现 `prompt_optimization_observe`、`prompt_optimization_hypothesis`、`prompt_optimization_experiment`、`prompt_optimization_directive`、`prompt_optimization_request_gate` 与 `prompt_optimization_recover`；实验工具支持 Episode、Candidate、Screen Top-K、opt_val Selection、Pareto finalist 与独立 dev Evaluation，Gate 工具只接受唯一 dev-eligible `gate_ready` finalist，并且这些写能力只在 `examples/prompt-optimizer/` 开发组合中通过人工 Controller attach 授予：

| 工具 | 作用 | 主要限制 |
|---|---|---|
| `prompt_optimization_observe` | 返回盲化 Study 观测 | 不返回 dev/protected 原始内容或文件路径 |
| `prompt_optimization_hypothesis` | 提出、修订或淘汰假设 | 必须包含证伪条件并使用 expected revision |
| `prompt_optimization_experiment` | 提交一个有界研究动作 | 允许打开 Episode、物化 Candidate、启动 `opt-train-screen-v1`、提交 Screen Top-K、启动 `selection-v1`、选择 Pareto finalist 或启动 `dev-v1` |
| `prompt_optimization_directive` | 记录失败 Episode 后的研究方向或预算终态 | continue、reframe、switch domain 只记录建议；exhaustion 必须由 Kernel 证明并原子签发 Certificate |
| `prompt_optimization_request_gate` | 申请确定性晋级评估 | 仅接受 gate-ready candidate，并受审批策略控制 |
| `prompt_optimization_recover` | 恢复丢失 Job 的非终态 Evaluation Run | 仅在原 Job 不存在时递增 attempt，不重复 Run、实验或预算预留 |

Study 创建、附着、Controller Lease 转移和强制终止只允许直接人类操作，不向普通自主回合开放。

## 封闭动作集合

完整架构的封闭动作集合包括 `prepare`、`propose_hypothesis`、`open_episode`、`materialize_candidate`、`screen_candidate`、`select_candidates`、`evaluate_candidate`、`select_finalist`、`evaluate_finalist`、`continue`、`reframe_hypothesis`、`switch_domain`、`request_gate`、`mark_exhausted` 和 `recover`。当前 Kernel 已实现 Controller Lease、Hypothesis Ledger、上述 CandidatePool 与 Evaluation 动作、continuation directive、确定性 hard-budget exhaustion、protected Gate 与 recovery；新增动作必须先扩展类型、状态转换、预算规则、Policy、文档和测试，不得通过通用执行动作绕过该集合。

每个写动作携带 `study_id`、`expected_revision`、`action_id`、`idempotency_key`、`harness_session_id`、`goal_id`、研究理由、证据引用和预算请求。成功结果返回新 revision、预算变化、artifact hash 和下一步允许动作。

## 状态和持久化

Study 使用 `CREATED`、`PREPARING`、`READY`、`EXPLORING`、`JOB_RUNNING`、`GATE_READY`、`COMPLETED`、`EXHAUSTED`、`BLOCKED` 和 `FAILED` 状态。

项目使用自身的 SQLite 数据库保存 Study 状态和控制记录，并启用 WAL。当前 schema version 18 在 Controller、Hypothesis 与 Candidate 表之外维护 Episode、CandidatePool action/ranking、Screen、opt_val、dev 与 protected manifest/sample、Evaluation Run/action/call result、budget reservation、Causal Ledger、finalist decision、continuation directive、Gate decision 和 promotion 表。Checkpoint Prompt、各阶段 manifest、Candidate Prompt、普通 Evaluation Evidence、CandidatePool/Pareto/finalist report 和私有 protected Evidence 由项目自己的内容寻址 Artifact Store 保存；数据库保存 Candidate identity 与 lineage、Evaluation scope 与 attempt、冻结 evaluator backend id、evidence grade、execution mode、非敏感 execution identity、私有调用结果、状态、hash、预算结算、策略 decision、Gate decision、promotion 和 opaque reference。Harness Job identity 只记录为某个 Evaluation attempt 的进程内执行句柄，并通过 Session Event 与持久化 Run 关联。原始可信输入、期望输出和逐调用输出不会进入模型 Tool 结果或 Web；各模型评估阶段在派发前写入不含原始内容的重建事件。`completion_certificates` 与 `exhaustion_certificates` 表分别保存 promotion 和硬预算耗尽的私有 canonical payload、Session/Goal/objective 绑定和公开审计 hash。

Harness Session Event 记录 Goal、Study 绑定和模型可见交互；SQLite 记录实验事实；Artifact Store 记录实验产物。三个来源通过 opaque ID 和 hash 关联，不复制各自拥有的完整状态。

## 数据隔离

Agent 的观测只包含目标、约束、prompt hash、checkpoint hash、聚合失败簇、假设状态、Episode 与 ranking、frontier 摘要、Screen/opt_val/dev 的决策级聚合指标、opt_val Causal Ledger、finalist eligibility、continuation directive、gate-ready Candidate ID、剩余预算、允许动作和 opaque Artifact reference。完整普通指标保存在 evidence Artifact 中；protected 指标始终不公开。

可信 bootstrap 必须保证 opt_train Screen、opt_val Selection、dev 与 protected 四个 split 的输入互斥；跨 split 复用同一输入会在写入 Study 前失败，诊断只包含 split、sample identity 与输入 SHA-256，不回显输入文本。模型输入、工具结果、Web 投影和普通日志不得包含 dev/protected 样本、期望输出、逐调用输出、protected 路径、protected 指标、protected evidence reference 或可反推出 protected 内容的细粒度值。`request_gate` 的启动结果只返回 Candidate/Run identity、公开执行 metadata、预算 reservation、Job identity 和 revision；终态 Job output 与 Observation 只返回 pass/veto、稳定 reason code、decision hash、promotion 状态、预算结算和 revision。Session 中的 protected evaluator 重建事件只保存 opaque Artifact identity、调用坐标、冻结 evaluator 配置和 Prompt hash，不保存原始私有内容。

工具返回在写入 Session Event 前执行递归泄漏检查。protected 执行只存在于确定性协议内部，Agent 无法请求读取其中间状态。

## 预算治理

Harness Goal Round 是外层思考轮数限制，不是硬预算。Kernel 强制执行最大 episode 数、candidate 数、模型调用数、screening、selection 与 development 样本数、gate 请求数、protected 执行次数、并发 Job 数和 wall time。

Agent 可以在剩余硬预算内分配资源。`materialize_candidate` 在 Candidate、Artifact metadata、Study Artifact scope 与 revision 提交的同一 SQLite transaction 中原子扣减一个 `candidates` 单位。模型驱动 Screen、opt_val Selection 与独立 dev 根据各自冻结 manifest 的样本数与重复次数，在同一 transaction 中预留一个 `episodes` 单位、两组配对调用所需的 `model_calls`，以及对应的 `screening_samples`、`selection_samples` 或 `development_samples`。`request_gate` 只在人工批准后根据冻结 protected manifest 原子预留一个 `gate_requests`、一个 `protected_runs` 和两组配对调用所需的 `model_calls`。每次首次持久化调用结果都会提交对应模型调用与样本用量；成功 settlement 提交剩余 reservation。Gate 请求一旦进入 Kernel 就提交 `gate_requests`；Job 发布前 abandon 会释放 `protected_runs` 与全部未消费调用，Job 绑定后的失败会提交 `protected_runs` 并只释放未消费调用。余额按 `hard_limit - used - reserved` 计算，幂等重放与 recovery 不会重复预留或扣减，并发动作不能通过分别读取旧余额突破总预算。

## 并发与恢复

每个 Study 只有一个 Controller Lease，Lease 绑定 Harness session、Goal 和 revision。Session fork 默认只读，新 Session 必须经过人类授权才能取得控制权。

Candidate 物化先写入唯一 `prepared` action，再原子写入 Artifact，最后在第二个 SQLite transaction 中提交 Candidate、Episode ordinal、lineage、Artifact metadata、预算和新 Study revision。相同幂等键可恢复该 prepared action；其他 Study mutation 会返回 `ACTION_IN_PROGRESS`，不能越过未完成动作。Screen、Selection、dev 与 protected Gate preparation 都在一个 transaction 中创建持久化 Evaluation Run、首个 attempt 与全部预算 reservation，再由 Local Provider 启动并绑定 Harness Job。模型驱动 Run 冻结 checkpoint/Candidate Prompt reference、可信 manifest hash、evaluator route、输出 token 上限、部署拥有的可选 temperature 与解析后的可选 reasoning effort；每个完成的模型调用先写入私有 `evaluation_call_results`，崩溃恢复只重放缺失调用并继续使用同一组设置。Selection settlement 只能把 shortlisted Candidate 改为 evaluated；Pareto action 选择 finalist；只有独立 dev 的 eligible decision 能产生 gate-ready。未成功 Episode 结算后，来源 Hypothesis 在提交 continuation directive 前不能重新打开 Episode、修订或淘汰；其他 Hypothesis 的独立工作不受影响。Kernel settlement 先于 Job 终态；protected pass 会在同一 transaction 中提交 Gate decision、Candidate promotion、Prompt identity 和 Study `completed` revision，veto 则记录 decision、标记 Candidate 并返回 `exploring`。持久化 Run 是实验事实，Job ID 只是进程内 attempt handle。Harness 重启后，只有在记录的 Job 已不存在时才能显式 `recover`；running Run 会沿用 reservation 与已有调用结果并递增 attempt。终态 failed 或 killed 的 Screen、Selection 与 dev Run 也可显式重试：同一 Run 保留冻结 evaluator route、已有调用结果与已提交预算，只重新预留上次失败释放的单位。Protected failure 必须重新申请 Gate，`EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS` 必须人工核对，二者都不能自动重放。

## 晋级和完成证书

Agent 只能对经过 Pareto 选择且独立 dev decision 为 eligible 的唯一 gate-ready Candidate 申请晋级。现行确定性系统验证 Candidate identity、K 次重复、Screen 与 opt_val 前置证据、Causal Ledger、单 finalist 与 dev eligibility、protected 阈值、veto 和硬预算；pass 时在同一 transaction 中提交 Gate decision、promotion、Candidate 状态、Prompt identity 与 Study `completed` revision，veto 时不创建 promotion 并返回 `exploring`。

Kernel 为两类确定性终态签发 Completion Certificate。Protected pass 会在 settlement transaction 中生成 promotion Certificate，绑定 Candidate、Evaluation Run、Session/Goal/objective、metrics summary、protected decision、budget audit 和 Artifact manifest。`mark_exhausted` 只在其他 Episode 全部终态，且按可信 Candidate limit、Top-K、各 split 样本数与重复次数计算的最小完整双 Candidate 漏斗无法获得 `hard_limit - used - reserved` 时成立；同一 directive transaction 会把 Study 转为 `exhausted` 并生成 exhaustion Certificate，绑定来源 Directive、Episode、Hypothesis、reason code、不足预算名称、exhaustion summary、budget audit 和 Artifact manifest。公开投影省略 Session identity、protected 内容和内部预算 requirement 行。两类 Certificate 都会从权威记录重建，Study 不能同时持有两个终态。

Prompt Optimization Goal Policy 会在 `update_goal complete` 执行前重新验证当前 Session、Goal revision、objective hash 和唯一 Certificate；缺失、歧义、篡改或旧 objective 的证书都会 fail closed。

## Harness 包结构

计划新增以下独立包和配置：

| 路径 | 职责 |
|---|---|
| `packages/prompt-optimization/prompt-optimization/` | Service Definition 和公共类型 |
| `packages/prompt-optimization/prompt-optimization-evaluator/` | evaluator backend registry、证据等级选择与持久化执行 identity |
| `packages/prompt-optimization/prompt-optimization-evaluator-online/` | 通过 Harness LLM runtime 执行在线 advisory 或显式 authoritative 评估 |
| `packages/prompt-optimization/prompt-optimization-evaluator-glm-oss/` | 通过 GLM Batch、OSS 分片与私有 SQLite 远端账本执行 authoritative 批量评估 |
| `packages/prompt-optimization/prompt-optimization-local/` | 本地确定性运行时 Provider |
| `packages/prompt-optimization/tool-prompt-optimization/` | 模型工具 Consumer、参数校验和 typed JSON 投影 |
| `packages/prompt-optimization/command-prompt-optimization/` | 人工 Controller Lease 查询、附着、转移和释放命令 |
| `packages/client/ui-prompt-optimization/` | 基于持久 Session 事件的 Web 会话行展示 |
| `packages/prompt-optimization/prompt-optimization-gate-policy/` | protected Gate 的一次性人工审批策略 |
| `packages/prompt-optimization/prompt-optimization-policy/` | 两类 Completion Certificate 的重新验证与 Goal 完成 Policy |
| `packages/prompt-optimization/prompt-optimization-autonomy-policy/` | 基于 Study/Job 状态的 Goal Round admission、defer、block 与 wake |
| `packages/bundle/prompt-optimizer/` | opt-in 组合包 |
| `apps/cli/config/agent-presets/prompt-optimizer/` | 完整治理闭环验收后再引入的最小权限 Agent Preset |
| `examples/prompt-optimizer/` | 可运行示例和 keyless snapshot 场景 |
| `python/prompt-optimization/` | 独立确定性优化内核和实验协议 |

实际包名遵守 `@deepseek-ai/dsh-<name>` 命名规则，每个新 package 包含 invariant companion、严格 TypeScript 配置、README 和必要测试。

## Agent 权限

目标专用 Preset 包含 Goal、Job、Prompt Optimization tools、Ask User 和 compaction，并排除 bash、通用文件系统、Web tool、subagent 与运行时自修改工具。当前开发组合能够执行双 Candidate Episode、`opt-train-screen-v1`、确定性 Top-K、K=3 `selection-v1`、Pareto、K=3 `dev-v1`、continuation directive 与一次性人工批准的 `protected-v1` Gate，为每个评估阶段原子预留／结算硬预算，显式恢复丢失 Job，并在 pass 时原子晋级 Candidate。Promotion 与 hard-budget exhaustion Certificate、Goal 完成 Policy、Goal Round admission 和事件驱动 wake 已形成自主多轮闭环；仓库仍不发布可写产品 Preset，因为产品包装、默认配置、生命周期支持和升级策略尚未决。写工具、人工 Controller 命令、Gate approval policy 和实验 Preset 只存在于开发示例中；Web Bundle 可以加载只读展示插件，但不会因此向 Agent 授予 Prompt Optimization 能力。

Local Provider 使用 `ctx.subprocess` 管理 Kernel 进程、取消和进程树，并通过 `ctx.promptOptimizationEvaluators` 请求部署选择的 evaluator。Online evaluator 使用 `ctx.llm`。GLM OSS evaluator 通过凭据能力解析 GLM token、OSS AK/SK 与 bucket，把每个逻辑调用拆成样本级 JSONL 请求，按请求数和字节数分片，并用 Provider 自有 SQLite 账本持久化上传、提交意图、远端 batch id、轮询、取消与私有样本结果。配置仅允许项目内部入口和明确的环境变量引用，不允许模型提交 executable、cwd、module path、backend id、temperature、凭据或任意环境变量。调用方取消 Goal 完成请求时，Completion Policy 保留标准 Tool Runtime cancellation 语义；只有调用方未取消而后端自行返回 cancellation 时才按授权失败关闭。

## 实施阶段

### 2026-08-27 实施记录

当前开发切片落地了自主多轮 continuation、deterministic exhaustion Completion Certificate 与双终态 Goal 完成 Policy，并保留盲化观测、Controller Lease、Hypothesis Ledger、Candidate/Artifact Foundation、CandidatePool Episode、模型驱动 opt_train Screen、确定性 Top-K、K=3 opt_val Selection、Pareto finalist、K=3 independent dev、统计 eligibility、Causal Ledger、continuation directive 与 Protected Evaluation/Governed Gate。Evaluator capability 将 Local Provider 与模型传输解耦：registry 按 advisory 或 authoritative 证据等级选择 backend，Online Provider 冻结 Agent 路由和采样设置，GLM OSS Provider 提供 authoritative 样本级批处理、持久化远端状态、取消与恢复，Kernel 强制 advisory Screen 不能推进 Candidate 或解锁 Top-K，并要求 Selection、dev 与 protected 使用 authoritative evidence。仓库自有的 Python/SQLite Study Store 使用 schema version 18，拒绝旧数据库且不提供 pre-release migration。数据库持久化各阶段 manifest/sample、Episode、CandidatePool action/ranking、Evaluation Run/action/call result、evaluator backend metadata、budget reservation、causal entry、finalist decision、directive、Gate decision 与 promotion。

版本化 RPC 除 `observe`、`controller_lease`、`hypothesis`、`experiment`、`directive` 与 `gate` 外，还提供内部 `evaluation_bind`、`evaluation_work`、`evaluation_record_call`、`evaluation_score`、`evaluation_settle`、`evaluation_abandon` 和 `evaluation_recover`。`ctx.promptOptimization` Service Definition 暴露 `observe(agent, request)`、`commitControllerLease(agent, request)`、`commitHypothesis(agent, request)`、`commitExperiment(agent, request)`、`commitDirective(agent, request)`、`requestGate(agent, request)` 与 `recoverEvaluation(agent, request)`。本地 Provider 只接受 exact live Agent，从 `ctx.goals` 取得当前 Goal，并把可信 Session ID、Goal ID 与 Goal phase 传给 Kernel；模型和命令参数不能提供或覆盖这些 identity。

Controller 的 `acquire`、`transfer` 与 `release` 只能通过人工 `/prompt-optimizer` 命令提交。假设、Episode、Candidate、Screen、Top-K、Selection、Pareto、dev、directive、Gate 与 recovery 写入都要求调用 Session 和 active Goal 拥有 active Controller Lease。`select_candidates` 仅在至少两个 Candidate 到达 authoritative Screen 终态后运行；survivor 少于两个时会原子关闭 Episode，而不是留下不可推进的 open Episode。`evaluate_candidate` 只接受 selecting Episode 中的 shortlisted Candidate，settlement 只产生 evaluated 状态和 opt_val Causal Ledger；`select_finalist` 产生唯一 Pareto finalist；`evaluate_finalist` 的独立 dev decision 才能产生 gate-ready。Local Provider 启动 `prompt-optimization-evaluation` Job、先绑定 Job identity，再通过已冻结 evaluator backend 执行缺失调用。Kernel 从可信输入或持久化调用结果重新计算 canonical evidence、ranking、eligibility、Gate decision 与 promotion，并在 Job 进入终态前完成预算 settlement；Provider 不能提交自称成功的 metrics、evidence、decision 或 promotion。

Evaluation Run identity 跨进程重启和终态重试保持稳定，Harness Job ID 只标识当前进程中的 attempt。Job admission 失败会通过 `evaluation_abandon` 结算或释放对应 reservation；所有者取消、worker 超时与 worker 失败分别以稳定 reason code 结算。记录的 Job 消失后，Agent 只能通过单独的 `prompt_optimization_recover` 动作启动新 attempt；终态 failed 或 killed 的 Screen、Selection 与 dev Run 也通过同一动作重试。同一 Run 不会重复创建，已有调用结果与已提交预算不会重复执行或扣减，只有已释放预算会重新预留，冻结 evaluator temperature 也不会漂移。GLM OSS recovery 会重用已完成分片的私有结果，并根据已保存 batch id 继续查询非终态分片；可重试传输失败不会自动取消远端工作。远端提交前先持久化 `submitting`，如果提交结果无法确认且 batch id 尚未落账，则返回 `EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS` 并要求人工核对，禁止自动重复提交。Protected pass 在 settlement transaction 中同时提交 `gate_decisions`、`promotions`、promotion Completion Certificate、Candidate 状态与 Study revision；veto 不创建 promotion 并把 Study 返回 `exploring`，后续新的 passing Gate 仍可成为 promotion 与 Certificate 的权威来源。`mark_exhausted` 会计算最小完整漏斗的所有必要资源，拒绝仍可负担的终止请求，并在预算不足时于同一 transaction 提交 directive、Study `exhausted` revision 与 exhaustion Completion Certificate。Exhaustion Certificate 的不足预算名称来自完整 Study hard-budget counters，包括 `candidates`，而不是只限于 Evaluation reservation 名称。两类 Certificate 都可以通过 `goal_completion_authorization` 重新验证。

开发示例执行 Goal 创建、人工 attach，以及由 Goal Round Driver 与 Prompt Optimization autonomy policy 驱动的多轮 observe 和原子动作选择；确定性成功分支包含一次 hypothesis 写入、一个双 Candidate Episode、两个 opt_train Screen Job、Top-K、两个 K=3 opt_val Selection Job、Pareto、一个 K=3 dev Job、gate-ready 重新观测、一次性人工批准和一个 K=3 protected Gate Job。确定性 pass 路径把 Study revision 从 3 推进到 22，签发 Completion Certificate，再由 Agent 调用 `get_goal` 与 `update_goal complete`，持久化两个 Candidate Prompt、两个 Screen evidence、两个 Selection evidence、两个 causal report、两个 Pareto report、一个 dev evidence、一个 finalist report、一个私有 protected evidence 和对应预算事实。失败分支会原子关闭 Episode 或记录 ineligible/veto，并要求 Agent 为该 Episode 提交且仅提交一个基于聚合 evidence 的 continuation directive；在此之前来源 Hypothesis 不能进入下一轮，其他 Hypothesis 的独立 Episode 不会阻止该决策。非终态 directive 完成后，事件驱动 wake 会让下一 Goal Round 从新 Observation 继续；硬预算无法支持最小完整漏斗时，只有 `mark_exhausted` 可提交终态。

开发专用 Web 入口复用现有 Web 应用、新 Session 的 Agent Preset 选择器、审批界面和会话 Tool 行。`@deepseek-ai/dsh-client-ui-prompt-optimization` 只根据持久化 Tool 与 `command/run` 事件展示观测、假设、Episode、Candidate、Screen Top-K、Selection、Pareto、dev、directive、Gate、promotion、recovery 和人工 Controller 命令；普通 Evaluation 行显示决策级聚合证据，protected 行只显示 Run、Candidate、scope、profile、attempt、Job、公开 evaluator route、样本数、重复次数、pass/veto、reason、decision hash、promotion 与预算状态。它会显示公开 promotion 或 exhaustion Completion Certificate identity 与 hash、exhaustion reason code 和不足预算名称，但不显示 Prompt 原文、可信评估输入、期望输出、逐调用输出、protected 指标或 evidence、worker 日志或文件路径，也不调用 Prompt Optimization Service、不读取 SQLite 或 Artifact Store、不直接修改 Study。

该切片已经执行跨 Goal Round 的完整证据漏斗、失败后的显式 continuation directive、事件驱动重新准入、protected evaluation、确定性 Gate、原子 Candidate promotion、两类 Completion Certificate 签发和 Policy 授权的 Goal 完成。Directive 仍不会在 Kernel 内自动执行下一项研究动作；下一动作由 Agent 在新 Observation 上选择。仓库不发布产品级 Prompt Optimizer Preset 或 Bundle。当前 Web 能力不是独立 Dashboard，也不提供 Candidate 对比、直接 Job 控制、浏览器晋级控制或其他浏览器写操作。

### 阶段一：独立基础、账本、Candidate 与受治理 Evaluation Foundation

建立项目内部 Python package、SQLite Study Store、版本化 RPC、Service Definition、Local Provider、盲化观测工具、人工 Controller 命令、原子假设写工具、Candidate/Artifact 持久化、CandidatePool Episode、`opt-train-screen-v1`、Top-K、K=3 `selection-v1`、Pareto、K=3 `dev-v1`、Causal Ledger、continuation directive、`protected-v1` Gate、Harness Job 适配、多资源预算预留／结算、私有调用 checkpoint、显式 Job 丢失恢复、一次性人工审批、确定性 Gate decision、原子 promotion 和独立性 gate。Promotion 与确定性 hard-budget exhaustion Completion Certificate、Goal 完成策略和开发用自动多轮自治已经实现；产品级 Preset 与 Bundle 属于后续阶段。

### 阶段二：Shadow

Agent 生成假设和动作但不直接控制实验，系统记录 Agent 决策并与基准策略对比。该阶段验证观测质量、数据泄漏、动作可解释性和预算建议。

### 阶段三：Bounded control

Agent 可以执行有界 episode 和 continuation，晋级评估需要人工批准。该阶段验证事务、幂等、并发拒绝、Job 取消、崩溃恢复和硬预算。

### 阶段四：Autonomous

开发组合已启用该阶段：Agent 通过连续 Goal Round 自主组织实验并申请晋级，确定性系统独立裁决，Policy 使用 promotion 或 hard-budget exhaustion Certificate 结束 Goal。产品级启用仍需单独发布受支持的 Preset 与 Bundle。

## 验证策略

当前 Python 测试覆盖 schema version 16、旧版本拒绝、四 split 输入互斥、两类 Completion Certificate canonical hash、历史 veto 后的成功签发、最小完整漏斗预算证明、premature exhaustion 拒绝、exhaustion 原子签发、篡改检测与 Goal 授权、bootstrap、Controller 与 Hypothesis 状态机、失败 Episode 的 directive fence、Episode 与 Candidate identity/lineage、Artifact 完整性与 reparse metadata 拒绝、Screen Top-K、Selection、Pareto、dev 与 protected preparation、冻结 evaluator temperature、K 次统计量、adaptive band、Causal Ledger、continuation directive、单 finalist 与 Gate 前置条件、target/guard 覆盖、多资源 reservation、逐调用预算提交、私有调用 checkpoint、canonical settlement、伪造结果拒绝、确定性 pass/veto、原子 promotion、Job bind、成功／取消／失败 settlement、abandon、recovery、幂等重放、stale attempt、大型合法 work 和私有数据泄漏检查。

当前 TypeScript 测试覆盖 strict RPC parsing、Evaluation/Candidate/Gate/promotion/exhaustion 与 reservation invariant、Goal Round admission/wake 竞态、autonomy policy allow/defer/block、冻结 evaluator temperature 的请求绑定和 Session 重建、exact live Agent 与 active Goal 要求、approval-before-service、Job bind-before-worker、settlement-before-terminal、标准 caller cancellation、后端 cancellation 的失败关闭、timeout/failure 分类、admission rollback、protected recovery、live-Job recovery rejection、真实 Loader 中缺少 Certificate 的拒绝、Session Job correlation、工具参数约束与 Web replay projection。GLM OSS Provider 测试另外覆盖样本级 request identity、请求数与字节分片、远端 success/error JSONL、模型响应解析失败、未知／重复／缺失 custom id、SQLite 重开恢复、完成分片复用、提交意图歧义、404/429/5xx 查询重试、调用方取消、结果 prefix 隔离、凭据前置检查、execution identity 漂移与 Provider dispose。

真实 Loader keyless e2e 与 `test:snapshot` 场景覆盖人工 attach 后由连续 Goal Round 推进的 revision-22 完整双 Candidate 漏斗，并从 Session JSONL、SQLite 和 Artifact Store 核对 Episode、六条 Evaluation Job、Top-K/Pareto、causal/finalist decision、预算、Gate decision、promotion、Completion Certificate、Goal complete 和 Artifact hash。真实 Web composition e2e 覆盖新 Session 选择实验 Preset、模式锁定、自主 Goal Round、审批、Episode/Screen/Top-K/Selection/Pareto/dev/directive/Gate 专属会话行、promotion、Completion Certificate、Goal complete、protected 数据排除和刷新恢复；组件测试覆盖统计证据、Run/Job、多预算、decision 与 aggregate-only 投影。真实模型 e2e 在没有密钥时自跳过，并以持久化状态而不是模型声明判定 Screen closure、Pareto closure、dev rejection、protected veto 或 promotion；失败路径必须记录 continuation directive，并由后续 Goal Round 重新评估是否继续或在预算证明后耗尽。真实模型成功路径要求 Certificate 支持的 Goal 完成；真实模型验证仍以持久化事实而不是模型声明作为判据。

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
