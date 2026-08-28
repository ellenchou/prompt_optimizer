# @deepseek-ai/dsh-prompt-optimization-local

[English](README.md) | 中文

[`ctx.promptOptimization`](../prompt-optimization/README.md) 的本地 Service Provider。它要求 `ctx.agents`、`ctx.goals`、`ctx.jobs`、`ctx.subprocess` 与 [`ctx.promptOptimizationEvaluators`](../prompt-optimization-evaluator/README.md)，并可使用人工数据集导入所需的 `ctx.workspaces` registry；每个公开操作都要求 exact live Agent，拒绝过期的注册表对象，在操作需要时读取当前 Goal，并把可信 Session、Goal 或 Workspace identity 提供给本仓库自有的 Python Kernel。模型与命令输入不能提供或覆盖这些 identity。

Workspace 导入是由浏览器 Remote 与 Preset 所选 Prompt Optimization Consumer 共用的 Host-plane 操作。Provider 会验证请求的 Workspace 拥有该 Agent Session，只把规范 Workspace 根路径传给 Kernel，严格解析 opaque source handle 与 preview 结果，并在成功提交或幂等重放后追加唯一的 `prompt-optimization/datasets-imported` Session Event。该 Event 包含 Study identity、revision、Workspace identity、split count 与 action identity；不包含 source handle、source fingerprint、相对或绝对路径、原始记录或 protected 数据。`datasetImportTemplateFile` 选择可信 Study 模板，并默认使用 `seedFile`。

Provider 使用严格 Zod schema 校验完整的带版本 JSON 响应，将返回的 Study、operation、revision、Candidate、Evaluation、Job、Artifact 与冻结 evaluator 字段绑定到原始请求，再映射为 Service Definition 类型。在发出终态 Evaluation 事件前，它会把确定性 settlement identity、revision 转换、逐资源结算和公开结果绑定到 prepared action 与 canonical worker 结果。Protected settlement 只暴露确定性 Gate decision 与 decision hash，不包含私有指标和 evidence。`observe()` 返回调用方相对的 Controller 状态、CandidatePool Episode 与 ranking、Candidate frontier、持久化 Evaluation 摘要、opt_val causal entry、dev finalist decision、continuation directive、可选 promotion identity、公开的 promotion 或 exhaustion Completion Certificate 和预算预留，不包含 Prompt 原文、protected 数据或私有 exhaustion requirement 记录。

Controller 提交会为每个 action 保留唯一的 `prompt-optimization/controller-change` Session Event；每个已绑定 Evaluation attempt 会保留唯一的 `prompt-optimization/evaluation-job` event，用于关联持久化 Run 与进程内 Job。模型驱动的 Screen、Selection 与 dev 派发分别记录重建 event，其中包含确定性调用坐标、Artifact reference、template identity、冻结 evaluator 设置和 Prompt hash，但不包含原始样本、期望输出或模型输出。Protected 派发使用 `prompt-optimization/protected-evaluation-llm-request`；其 payload 只包含重建所需的 identity 与 hash，不包含 protected 样本、期望输出、evaluator 输出、指标、阈值或文件系统路径。

Candidate 与 CandidatePool mutation 仍是同步操作。`screen_candidate` 使用 `opt-train-screen-v1`，在冻结所选 backend metadata 并预留 `episodes`、`model_calls` 与 `screening_samples` 前请求 advisory 或 authoritative evaluator preparation；`static-v1` 仅保留为内部确定性 profile。Advisory Screen evidence 会被持久化，但不能改变 Candidate lifecycle 或解锁 Top-K。`select_candidates` 提交确定性 Top-K，或在通过 authoritative Screen 的 Candidate 少于两个时以空 shortlist 关闭 Episode。`evaluate_candidate`、`evaluate_finalist` 与 `requestGate()` 要求 authoritative evaluator preparation。Selection 只接受 shortlisted Candidate 并执行三至五次配对 opt_val 重复，随后才进行 Pareto selection；只有独立 dev eligibility 能产生唯一 gate-ready finalist；protected evaluation 仍需要一次性审批。Provider 永远不接受模型提供的私有数据、阈值、evaluator override、Screen 以外的 evidence-grade override 或 promotion 指令。

共享配对评估 work 使用独立的有界 RPC 响应上限；异常 identity 或调用计划会在派发前失败。所选 evaluator backend 会执行完整的缺失调用集合，并为每个调用 identity 返回唯一的非空文本结果。每个已接受结果都会私下持久化，并在继续前校验确认 hash，因此 recovery 会复用已完成调用，并通过已冻结 backend 只执行缺失工作。Kernel 根据自有持久化输入派生 canonical 指标、evidence、Gate decision 与 promotion，不接受 Provider 自报结果。Provider dispose 不会取消已接受的 Job，因为 Job 发布后由 Job lifecycle 拥有该工作。

`recoverEvaluation()` 只会在持久化 Run 可恢复且 Session 记录的进程内 Job 已消失或进入终态时启动另一个 attempt。丢失的 running attempt 会保留原 reservation。终态为 failed 或 killed 的 Screen、Selection 或 dev attempt 会保留原 Evaluation Run、冻结的 evaluator route、已完成的私有调用 checkpoint 与已提交预算，并且只重新预留失败 attempt 已释放的预算。匹配的 active Job 会返回 `EVALUATION_ALREADY_RUNNING`；已重放但 Job 消失或以 recovery-required 结束的 running action 会返回 `EVALUATION_RECOVERY_REQUIRED`，直到调用方显式请求恢复。Protected failure 必须重新获得 Gate 批准；`EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS` 需要人工核对，因为重放可能重复执行已经被远端接受的工作。Protected run 在派发前被放弃时会提交已经批准的 Gate request，并释放 protected-run 与未消费 model-call reservation；绑定后的失败会提交 Gate request 与 protected run，只释放未消费调用。

`authorizeGoalCompletion()` 会读取准确 live Goal revision 与 objective，在本地计算 objective hash，并要求 Kernel 为该 Session 与 Goal 重新验证唯一 promotion 或 exhaustion Certificate。调用方不能选择 Study、终态结果、Candidate、Evaluation Run、directive 或 Certificate。Provider 重启不会削弱授权，因为 SQLite 与 Artifact Store 仍是权威事实。调用方已取消的完成请求会交给标准 Tool Runtime cancellation 路径；调用方未取消时，后端返回的 cancellation 仍会失败关闭。

在同一个运行中的 Provider 实例内，幂等重放不会再次发出 committed-action capability event。Provider 重启后可能再次发出 capability event，因此 Consumer 必须按稳定 action 或 settlement identity 去重；持久化的 Controller 与 Evaluation Job Session Event 在重试间保持唯一。

Local 部署配置拥有 `pythonExecutable`、`kernelRoot`、`databasePath`、`artifactRoot`、可选 `seedFile`、普通与配对 work RPC 输出上限，以及 `evaluationTimeoutMs`。Evaluator route、token、sampling、authority 与 transport 设置属于所选 evaluator Provider，并在 Kernel preparation 前被冻结为有界且不含秘密的执行 identity。`artifactRoot` 是 checkpoint 与 Candidate Prompt 字节、可信 Screen、opt_val、dev 和 protected manifest、普通聚合 Evaluation 与 ranking report、causal 与 finalist report，以及私有 protected evidence 的权威私有内容寻址存储；SQLite 保留 identity、lineage、hash、reference、大小、Episode、ranking、directive、evaluator identity、预算、Gate decision、promotion 和审计元数据。Candidate Prompt 作为模型可见输入也会保留在 Session Tool 参数中；worker 诊断、凭据与本地路径不会跨越 capability boundary。

## 模型体验

### 本地观测与提交 Provider

#### 模型看到的内容

模型不会直接看到任何内容。`ctx.promptOptimization` 向 Consumer 返回严格值，不注册提示词或工具 schema。Controller Session、Goal 与 Lease identity、Artifact Store 路径、worker stderr、protected 样本、期望输出、逐调用输出、指标、阈值和 evidence 不会成为模型参数或结果。

#### Token 影响

没有直接 token 开销。面向模型的 Consumer 负责结果渲染和保留。

#### KV Cache 影响

不会直接导致失效。Provider 健康检查、bootstrap、SQLite 访问、Artifact I/O、子进程生命周期和 Job settlement 都对模型隐藏。

## 已知限制与暂缓事项

- **传输层每次 RPC 或 worker 调用都会创建一个本地进程**：以后可以用常驻 worker 降低延迟，但必须保留取消、输出限制和失败关闭验证。
- **SQLite schema 版本 18 不提供 migration**：该 pre-release Provider 会拒绝所有旧数据库，并要求通过可信 seed 重新 bootstrap。
- **Session Event 与 SQLite 提交是两个独立持久化步骤**：Controller 在 Kernel 提交后、Session append 前发生进程失败时，需要后续 reconciliation 能力。
- **恢复需要显式触发，进程内 Job 查询是尽力而为**：持久化 Kernel Run 仍是权威事实，但 Provider 不会自动重启缺失的 Job。
- **Provider 需要兼容的 Python 3.11+ runtime**：远程及打包 runtime Service Provider 延后实现。
