# @deepseek-ai/dsh-prompt-optimization-local

[English](README.md) | 中文

[`ctx.promptOptimization`](../prompt-optimization/README.md) 的本地 Service Provider。它要求 `ctx.agents`、`ctx.goals`、`ctx.jobs`、`ctx.llm` 与 `ctx.subprocess`；每个公开操作都要求 exact live Agent，拒绝过期的注册表对象，读取当前 Goal，并把得到的 Session id、Goal id 与 Goal phase 提供给本仓库自有的 Python Kernel。模型与命令输入不能提供或覆盖这些 identity。

Provider 使用严格 Zod schema 校验完整的带版本 JSON 响应，将返回的 Study、operation、revision、Candidate、Evaluation、Job、Artifact 与冻结 evaluator 字段绑定到原始请求，再映射为 Service Definition 类型。在发出终态 Evaluation 事件前，它还会把确定性 settlement identity、revision 转换、逐资源结算以及 completed metrics 和 evidence 绑定到 prepared action 与 canonical worker 结果。`observe()` 返回调用方相对的 Controller 状态、Candidate frontier、持久化 Evaluation 摘要和预算预留，不包含 Prompt 原文或 protected 数据。Controller 提交会为每个 action 保留唯一的 `prompt-optimization/controller-change` Session Event；每个已绑定 Evaluation attempt 会保留唯一的 `prompt-optimization/evaluation-job` event，用于关联持久化 Run 与进程内 Job。每次 Selection 派发前，`prompt-optimization/evaluation-llm-request` 会记录确定性调用坐标、Artifact reference、template identity、冻结 evaluator 设置和 Prompt hash，但不记录原始样本、期望输出或模型输出。

Candidate 物化仍是同步操作。`screen_candidate` 会预留一个 `episodes` 单位并运行封闭的 Python `static-v1` worker。`evaluate_candidate` 要求 Candidate 已完成 Screen，冻结 live Agent 当前的 provider、model、输出 token 上限与可选 reasoning effort，预留 `episodes`、`model_calls` 和 `selection_samples`，并通过 `ctx.llm` 在 Kernel 拥有的可信 Selection manifest 上执行 checkpoint/Candidate 配对调用。共享 Selection work 使用独立的有界 RPC 响应上限；异常调用计划会在派发前失败。Evaluator 输出只能包含文本，且不能超过 131072 UTF-8 字节。每个已接受结果都会私下持久化，并在继续前校验确认 hash，因此 recovery 会复用已完成调用，只执行缺失工作。Kernel 根据自有持久化输入派生 canonical 成功指标与 evidence，不接受 Provider 自报结果。每个持久调用会提交对应的模型调用与样本 arm 用量；后续取消、超时或 worker 失败会保留该扣减，只释放未使用的 reservation。Provider dispose 不会取消已接受的 Job，因为 Job 发布后由 Job lifecycle 拥有该工作。

`recoverEvaluation()` 只会在持久化 Run 可恢复且 Session 记录的进程内 Job 已消失或进入终态时启动另一个 attempt，并保留原 Evaluation Run 与 reservation。匹配的 active Job 会返回 `EVALUATION_ALREADY_RUNNING`；已重放但 Job 消失或以 recovery-required 结束的 running action 会返回 `EVALUATION_RECOVERY_REQUIRED`，直到调用方显式请求恢复。

在同一个运行中的 Provider 实例内，幂等重放不会再次发出 committed-action capability event。Provider 重启后可能再次发出 capability event，因此 Consumer 必须按稳定 action 或 settlement identity 去重；持久化的 Controller 与 Evaluation Job Session Event 在重试间保持唯一。

部署配置拥有 `pythonExecutable`、`kernelRoot`、`databasePath`、`artifactRoot`、可选 `seedFile`、普通与 Selection work RPC 输出上限、`evaluationTimeoutMs`，以及默认 Selection 输出 token 上限。`artifactRoot` 是 checkpoint 与 Candidate Prompt 字节、可信 Selection manifest 和聚合 Evaluation 证据的权威私有内容寻址存储；SQLite 保留 identity、lineage、hash、reference、大小、预算和审计元数据。Candidate Prompt 作为模型可见输入也会保留在 Session Tool 参数中；worker 诊断与本地路径不会跨越 capability boundary。

## 模型体验

### 本地观测与提交 Provider

#### 模型看到的内容

模型不会直接看到任何内容。`ctx.promptOptimization` 向 Consumer 返回严格值，不注册提示词或工具 schema。Controller Session、Goal 与 Lease identity、Artifact Store 路径、worker stderr 和 protected 数据不会成为模型参数或结果。

#### Token 影响

没有直接 token 开销。面向模型的 Consumer 负责结果渲染和保留。

#### KV Cache 影响

不会直接导致失效。Provider 健康检查、bootstrap、SQLite 访问、Artifact I/O、子进程生命周期和 Job settlement 都对模型隐藏。

## 已知限制与暂缓事项

- **传输层每次 RPC 或 worker 调用都会创建一个本地进程**：以后可以用常驻 worker 降低延迟，但必须保留取消、输出限制和失败关闭验证。
- **SQLite schema 版本 7 不提供 migration**：该 pre-release Provider 会拒绝所有旧数据库，并要求通过可信 seed 重新 bootstrap。
- **Session Event 与 SQLite 提交是两个独立持久化步骤**：Controller 在 Kernel 提交后、Session append 前发生进程失败时，需要后续 reconciliation 能力。
- **恢复需要显式触发，进程内 Job 查询是尽力而为**：持久化 Kernel Run 仍是权威事实，但 Provider 不会自动重启缺失的 Job。
- **评估止于 protected 数据之前**：`selection-v1` 已可用，但 protected evaluation、Gate、晋级和完成仍然延后实现。
- **Provider 需要兼容的 Python 3.11+ runtime**：远程及打包 runtime Service Provider 延后实现。
