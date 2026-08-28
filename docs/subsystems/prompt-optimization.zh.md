# Prompt Optimization 观测、所有权、评估与晋级

[English](prompt-optimization.md) | 中文

Prompt Optimization capability 为人工提供受 preview fence 保护的 Workspace 数据集导入，并为 Harness agent 提供带 revision fence 的 Study 盲化视图，以及经过 Controller 授权的原子 Hypothesis、CandidatePool、Candidate、Screen、Selection、独立 dev、continuation directive、protected Gate 与 recovery 动作。Service Definition 是 [`@deepseek-ai/dsh-prompt-optimization`](../../packages/prompt-optimization/prompt-optimization/README.md)，evaluator 选择由 [`@deepseek-ai/dsh-prompt-optimization-evaluator`](../../packages/prompt-optimization/prompt-optimization-evaluator/README.md) 管理，在线执行由 [`@deepseek-ai/dsh-prompt-optimization-evaluator-online`](../../packages/prompt-optimization/prompt-optimization-evaluator-online/README.md) 提供，authoritative batch execution 由 [`@deepseek-ai/dsh-prompt-optimization-evaluator-glm-oss`](../../packages/prompt-optimization/prompt-optimization-evaluator-glm-oss/README.md) 提供，本地 Kernel Provider 是 [`@deepseek-ai/dsh-prompt-optimization-local`](../../packages/prompt-optimization/prompt-optimization-local/README.md)，面向模型的 Consumer 是 [`@deepseek-ai/dsh-tool-prompt-optimization`](../../packages/prompt-optimization/tool-prompt-optimization/README.md)，Web 导入与展示 Consumer 是 [`@deepseek-ai/dsh-client-ui-prompt-optimization`](../../packages/client/ui-prompt-optimization/README.md)，人工 Gate policy 是 [`@deepseek-ai/dsh-prompt-optimization-gate-policy`](../../packages/prompt-optimization/prompt-optimization-gate-policy/README.md)，Goal 完成 policy 是 [`@deepseek-ai/dsh-prompt-optimization-policy`](../../packages/prompt-optimization/prompt-optimization-policy/README.md)，Goal Round 准入 policy 是 [`@deepseek-ai/dsh-prompt-optimization-autonomy-policy`](../../packages/prompt-optimization/prompt-optimization-autonomy-policy/README.md)，Controller 命令 Consumer 是 [`@deepseek-ai/dsh-command-prompt-optimization`](../../packages/prompt-optimization/command-prompt-optimization/README.md)。

## 观测与动作类型

`DatasetSourceListRequest` 标识所属 Workspace 与可选相对路径查询。`DatasetSourceList` 以相对路径、字节数和绑定准确 Session 与 Workspace 的短期 opaque handle 返回有界 `.jsonl` 候选。`DatasetImportPreviewRequest` 为 `opt_train`、`opt_val`、`dev` 与 `protected` 各分配一个 handle；其脱敏结果包含 split count、内容 hash、解析问题、跨 split 重叠摘要、最小预算、过期时间，以及只用于 commit 的完整 source fingerprint。`DatasetImportCommitRequest` 提交该 fingerprint 与可稳定重试的 idempotency key。`DatasetImportAction` 包含 Study、revision、Workspace、split count 与 action identity，但不包含 handle、路径、样本、期望输出或 protected 内容。

`ObserveRequest` 标识一个 Study，并且可以携带精确的正 revision。每个 Service operation 还会接收 exact live Harness `Agent`；Provider 从 Agent 派生 Session 和当前 Goal，而不会从 Tool 或命令请求接收这些 identity。Revision 不匹配时会失败，而不是返回其他状态。

`Observation` schema version 12 包含目标、当前 checkpoint Prompt Artifact identity、聚合指标、失败簇、脱敏假设、CandidatePool Episode 与 ranking、Candidate frontier、持久化 Evaluation Run、仅来自 opt_val 的 Causal Ledger、独立 dev finalist decision、continuation directive、可选 promotion 与公开 Completion Certificate identity、硬预算计数、调用方相对的 Controller 状态、动态派生的动作权限、opaque 公共 Artifact reference，以及显式为 false 的保护标志。Screen、Selection 与 dev 摘要只公开决策所需的聚合指标和 evidence reference；完整聚合 payload 保存在 evidence Artifact 中。Protected 摘要只包含 lifecycle、pass 或 veto 原因、重复次数、decision hash、promotion 状态和预算结算。观测不包含 Candidate Prompt 原文、可信评估样本与期望输出、逐调用模型输出、protected 指标与 evidence、worker 诊断、executable 选择或文件系统路径。

`ControllerLeaseRequest` 是封闭的人工授权 `acquire`/`transfer`/`release` 修改，携带 Study revision fence 和可重试幂等键。`ControllerLeaseAction` 返回受影响的 Lease identity 与 generation、绑定的 Session 与 Goal、结果状态和精确 revision 转换。命令 Consumer 会先观测最新 revision，再提交一次 CAS；发生并发修改时不会隐式重试。

`HypothesisRequest` 是封闭的 `propose`/`revise`/`retire` 联合类型。每个 operation 都要求 `studyId`、`expectedRevision`、`idempotencyKey`、调用方拥有的 `hypothesisId`、`evidenceRefs` 和 `rationale`；propose 与 revise 还要求 `statement`、`falsificationCondition` 和 `targetClusterIds`。`HypothesisAction` 返回稳定 action identity、授权 Controller Lease、结果假设状态和精确 revision 转换。

`ExperimentRequest` 是封闭的 `open_episode`/`materialize_candidate`/`screen_candidate`/`select_candidates`/`evaluate_candidate`/`select_finalist`/`evaluate_finalist` 联合类型。Episode 会把一个可修改 Hypothesis 绑定到 Candidate 数量上限。物化操作携带所属 Episode、有序 Study 内父 Candidate、有界 Prompt 内容、证据、理由、revision fence 与幂等键；`CandidateAction` 返回稳定 Candidate 与 Artifact identity、Episode ordinal、lineage、一个已提交的 `candidates` 单位和 revision 转换。Screen 标识一个已物化 Candidate 与 `opt-train-screen-v1`，并且可以请求 advisory 或 authoritative evidence；省略时请求 authoritative evidence。Advisory Screen settlement 会记录聚合 evidence，但不会改变 Candidate lifecycle 或满足 Top-K 前置条件。`static-v1` 仅保留为内部确定性测试 profile。`select_candidates` 在通过 authoritative Screen 的 Candidate 少于两个时关闭 Episode，否则提交确定性 Top-K 并把 survivor 标为 `shortlisted`。Selection 只接受 `selection` 状态 Episode 中的 shortlisted Candidate，并在 opt_val 上执行三至五次配对 authoritative `selection-v1` 重复。`select_finalist` 在所有 shortlisted Candidate 结算后选择唯一确定性 Pareto finalist。`evaluate_finalist` 执行三至五次配对 authoritative `dev-v1` 重复；只有 eligible dev decision 才会把 finalist 改为 `gate_ready`。`EvaluationAction` 返回持久化 Run、scope、profile、attempt、全部已预留资源、进程内 Harness Job identity，以及冻结的非敏感 evaluator backend id、evidence grade、execution mode 与 execution identity。

`ContinuationDirectiveRequest` 会为已结算且未成功的 Episode 记录且仅记录一个 `continue`、`reframe_hypothesis`、`switch_domain` 或 `mark_exhausted` decision。它引用该 Episode 的聚合 CandidatePool、causal 或 finalist evidence。非终态 directive 会记录推荐的下一动作，但不会执行该动作。同一来源 Hypothesis 的未完成工作会阻止该 directive；未成功 Episode 结算后，缺失 directive 会阻止重新打开 Episode、修订或淘汰该来源 Hypothesis。其他 Hypothesis 的工作保持独立。`mark_exhausted` 还要求其他 Episode 全部终态，并由 Kernel 证明最小完整双 Candidate 漏斗无法获得 `hard_limit - used - reserved`；成功时会原子创建 exhausted Study revision 与 exhaustion Completion Certificate。

`GateRequest` 是针对唯一 `gate_ready` Candidate 的独立 revision-fenced 请求。它不接受 protected manifest、样本、期望输出、阈值、evaluator 或 promotion override。Gate policy 会在 Tool 主体执行前解析人工审批。`protected-v1` 在批准后返回一个 Harness Job；其终态 settlement 只暴露 pass 或 veto、稳定 reason code、重复次数、decision hash、promotion 标志、资源结算和 revision。Pass 会原子创建 `PromotionSummary` 与确定性 Completion Certificate，并完成 Study；veto 会让 Study 回到探索状态。Certificate 校验绑定 promotion 对应的 passing Gate，因此保留的历史 veto decision 不会使后续成功 promotion 失效。

`EvaluationRecoveryRequest` 标识一个记录的进程内 Job 已消失的持久化非终态 Run。恢复会保留 Run、冻结 evaluator identity、已完成私有调用与 reservation，并递增 attempt。`EvaluationSettlement` 会在 Harness Job 进入终态前记录 Screen、Selection 或 dev 的公开成功证据、protected 执行的脱敏 Gate decision，或稳定的取消／失败原因。

## 所有权与持久化

Python/SQLite Kernel 负责持久化 Study 事实、Controller Lease generation、canonical action 记录、Candidate lineage、Evaluation Run 与 attempt、硬预算计数与 reservation、Selection 与 protected 数据集、Gate decision、promotion、动态动作权限和输出脱敏。Workspace 导入只接受规范 Workspace 根目录下的普通 `.jsonl` 文件，拒绝 symbolic link 与 Windows reparse point，在读取前后重新检查文件 identity，校验 `text` 与 `gold_seg`，拒绝 split 内和跨 split 的重复输入，并在提交前冻结 source bytes 与可信 Study 模板。Commit 会把四个 manifest 复制到私有内容寻址 Artifact Store、记录私有 source provenance，并原子创建 revision 1；后续 Workspace 文件变化不能改变 Study。可信 bootstrap 应用相同的跨 split 输入规则，并且错误只报告 split 名称、sample identity 与输入 hash。每个 Study 最多有一个 active Lease。Hypothesis、Candidate、Screen、Selection、Gate 与 recovery 执行要求 exact calling Session 和 active Goal 拥有该 Lease。因此 fork 在人类显式 transfer 前只能看到 `held_by_other`，使用相同持久化 Session 与 Goal identity 重建的运行时仍然是 `owned`。

Candidate 物化围绕 Artifact I/O 使用两段 transaction 恢复协议。第一个 `BEGIN IMMEDIATE` 校验 revision、所有权、Hypothesis 状态、父代 lineage、evidence 作用域、重复 Prompt 内容和剩余 Candidate 预算，然后写入一条只包含 Prompt hash 与字节数、不包含 Prompt 文本的 `prepared` action。私有 Artifact Store 按 SHA-256 原子写入准确 UTF-8 字节。第二个 transaction 验证 prepared action 与 Artifact，然后提交 Candidate metadata、有序父代、Study Artifact scope、一个预算单位和 revision。匹配的幂等重试会恢复或重放动作；action 保持 prepared 时，无关 Study 修改会以 `ACTION_IN_PROGRESS` 失败。

Evaluator registry 会在 Kernel preparation 前按照部署拥有的 evidence grade 选择 backend。每个 backend 声明稳定 id、evidence grade、execution mode、取消与恢复能力，以及有界且不含秘密的 execution identity。显式配置必须指向已注册、可用且等级匹配的 backend；未显式配置时，对应等级必须恰好存在一个可用 backend。Kernel 持久化所选 backend metadata，recovery 按准确 backend 执行，不重新进行部署选择。模型可以请求 advisory 或 authoritative Screen evidence，但不能指定 backend 或修改其 execution identity。Selection、dev 与 protected evaluation 始终要求 authoritative evidence。

GLM OSS backend 会把每个缺失 logical call 映射为样本级 Chat Completions 记录，并按请求数量与准确 UTF-8 字节分片。其私有 SQLite 账本保存确定性 request hash、不可变 OSS key、提交意图、远端 batch id、轮询状态与已解析样本结果。已完成分片直接复用，已提交分片根据 batch id 恢复；可重试的上传、下载、传播、限流和查询失败会保留可恢复工作。没有 batch id 的 `submitting` 记录绝不会自动重放，因为服务端可能已经接受请求。结果 URL 必须位于配置的 bucket、region 与已提交 prefix 内。

Screen preparation 会在 Harness Job 启动前原子创建持久化 Evaluation Run、attempt、action record 与资源 reservation。`opt-train-screen-v1` 会冻结可信 Screen manifest，并预留 `episodes`、配对 `model_calls` 与 `screening_samples`；settlement 计算 Boundary F1、exact match、hard validity、combined score、regression count 与确定性 Screen utility。Advisory settlement 会保留这些聚合值，但让 Candidate 继续保持 materialized。所有 Candidate 到达 authoritative `screen_passed` 或 `screen_rejected` 后，`select_candidates` 会提交确定性 Top-K；如果 survivor 少于两个，则以空 shortlist 和稳定拒绝原因原子关闭 Episode。

Selection preparation 要求 `episode.status = selection` 且 `candidate.status = shortlisted`，冻结 checkpoint/Candidate Prompt reference、可信 opt_val manifest 与 authoritative evaluator identity，要求同时存在 target 与 guard 样本，并一起预留 `episodes`、`model_calls` 和 `selection_samples`。Backend 专用 identity 可以包含在线 Provider、模型、输出 token 上限、temperature 与 reasoning effort，或者 batch execution plan，但不能包含凭据。同一组冻结请求设置会在 recovery 中保留，并写入不含私有数据的 Session 重建 event。Settlement 只会把 `shortlisted` 改为 `evaluated`，计算三至五次配对重复的 mean、sample standard deviation、SEM 与 confidence bound，并写入仅来自 opt_val 的 Causal Ledger。`select_finalist` 应用确定性多目标 Pareto ranking。选中的 `finalist` 必须完成三至五次配对 authoritative `dev-v1` Evaluation；adaptive-band 与 hysteresis policy 会记录 eligible 或 rejected finalist decision，只有 eligible decision 才会把 Candidate 改为 `gate_ready`。

Protected Gate preparation 只会在批准后执行，并原子验证唯一 finalist、冻结配置为三至五次配对重复的 protected manifest 与 evaluator route，再预留 `gate_requests`、`protected_runs` 和配对 `model_calls`。TypeScript Provider 会在执行前绑定进程内 Job，校验私有 work 与确定性调用坐标，并在每次 evaluator 派发前记录不含私有数据的请求 event。每个调用结果都私下持久化。Kernel 会重新计算 canonical 配对指标、应用冻结 policy、持久化私有 protected evidence，并在一个 settlement transaction 中提交 pass/veto 与 promotion。Protected 指标与 evidence 不会进入公开 settlement、Observation、Job output 或 Web projection。

持久化 Evaluation Run 是权威事实；`ctx.jobs` 只负责进程内 attempt handle、取消、完成通知与输出收集。重启或 Job 丢失后的恢复需要显式触发，并且 Session 记录的 Job 仍处于 active 状态时不能恢复；终态的 recovery-required Job 不会阻止同一进程启动替代 attempt。Screen、Selection 与 dev Run 也可以在终态 failed 或 killed attempt 后重试：已完成调用、冻结 evaluator 设置与已提交预算会保留，只重新预留失败 attempt 已释放的预算。Protected failure 必须重新获得 Gate 批准，远端提交歧义永远不会自动重放。调用方取消会保留标准 Tool Runtime cancellation 结果，不会被改写成 Completion Certificate 拒绝。Protected Job 在派发前失败时会消耗已批准的 Gate request，但释放 protected-run 与 model-call reservation；绑定后失败还会消耗 protected-run 单位，只释放未完成调用。

模型 Consumer 负责提示词指引、Tool schema、snake_case 投影，以及观测、假设、实验、directive、Gate 与恢复工具。Completion policy 会在放行 `update_goal complete` 前独立重新验证当前 Session、Goal revision、objective hash 与唯一 promotion 或 exhaustion Certificate；它不能修改 Controller 所有权或直接选择终态结果。Prompt Optimization autonomy policy 使用通用 Goal Round Driver 的 `allow`、`defer`、`block` 与外部 wake 协议，从新 observation 继续已配置 Study，在 live Job 存在时 defer，在记录的 Job 缺失时暴露 recovery，并针对准确 Goal revision 阻塞被拒绝的 Gate。Directive 不会自动创建下一条 Hypothesis、Episode、Candidate 或 Evaluation，因此每个战略转换都会把控制权交还 Agent。人工命令 Consumer 负责 `/prompt-optimizer status`、`attach`、`transfer` 和 `release`；命令参数不能提供 Session、Goal、Lease 或 generation。自主组合仍限于开发用途，因为仓库没有发布产品 preset 或 Bundle。

## Web 控制与展示

[`@deepseek-ai/dsh-client-ui-prompt-optimization`](../../packages/client/ui-prompt-optimization/README.md) 提供仅由人工操作的数据集导入 Dock 与持久化会话展示。对于连接到 Workspace 的 `prompt-optimizer` Session，四个 split 按钮分别通过共享 `@` 菜单选择有界 `.jsonl` 候选。Session-local controller 私下保留 opaque handle，通过生成 Host Remote 执行 preview 与 commit，并在成功后锁定。已提交的 `prompt-optimization/datasets-imported` event 会重建只包含 Study、revision、Workspace、split count 和 action identity 的行。浏览器不会收到绝对路径、source fingerprint、原始记录、期望输出或 protected 内容。

同一插件还会用可展开摘要替换 Prompt Optimization observation、hypothesis、experiment、directive、Gate 与 recovery tool 的通用行，并把持久化 `/prompt-optimizer` 命令输入投影到既有会话流。Observation 行展示 Episode 状态、Screen Top-K 与 Pareto ranking、Candidate identity 与 ordinal、Screen/Selection/dev lifecycle、opt_val causal outcome、finalist eligibility 与 adaptive Gate band、continuation directive、protected pass/veto、promotion identity、公开 promotion 或 exhaustion Completion Certificate hash、exhaustion reason code、不足预算名称和预算结算。Gate 启动行只展示非敏感执行 metadata；后续 Observation 行展示公开 decision 字段。展示路径读取 Session 重建的 Tool、command 与 import event，并且永远不读取 SQLite 或 Artifact 文件。

[开发用 Web 示例](../../examples/prompt-optimizer/README.md#web-demo) 通过现有 Agent Preset 选择器提供 `Prompt 自优化（实验）`。该 Preset 只能在 Session 为空时选择，并在 Session 开始后变为只读。Prompt Optimization Provider 是浏览器 Remote 与 Preset 所选 Consumer 共用的 Host Service；Preset 只负责 Tool 与 policy。Gate 审批复用既有 approval UI。普通产品 Preset 清单不会展示这个实验组合。当前 UI 没有跨 Study dashboard、Candidate 对比工作区、直接 Job 控制、页面级 Certificate 治理，浏览器 mutation 也只限于受 preview fence 保护的 Study 创建。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxpromptoptimization--promptoptimizationservice-abstract-seam"></a>

### `ctx.promptOptimization` — `PromptOptimizationService` (abstract seam)

Abstract blind-observation service; implementations own persistence and protocol mechanics.

```ts cordis-catalog
/**
 * List bounded JSONL sources in the Workspace that owns this live Session.
 * @param agent - exact live Agent whose Session must belong to the Workspace.
 * @param request - Workspace identity and relative-path search query.
 * @returns opaque source handles without absolute filesystem paths.
 */
abstract listDatasetSources(agent: Agent, request: DatasetSourceListRequest): Promise<DatasetSourceList>

/**
 * Validate four selected dataset sources without creating a Study.
 * @param agent - exact live Agent whose Session owns the source handles.
 * @param request - Study identity, Workspace identity, and four source handles.
 * @returns a redacted short-lived preview used to fence the commit.
 */
abstract previewDatasetImport(agent: Agent, request: DatasetImportPreviewRequest): Promise<DatasetImportPreview>

/**
 * Atomically create one Study from a valid dataset import preview.
 * @param agent - exact live Agent whose Session owns the preview.
 * @param request - preview identity, source fingerprint, and idempotency key.
 * @returns the durable redacted import action.
 */
abstract commitDatasetImport(agent: Agent, request: DatasetImportCommitRequest): Promise<DatasetImportAction>

/**
 * List bounded JSONL sources through the generated browser Remote.
 * @param agent - exact live Agent resolved from the Session wire identity.
 * @param request - Workspace identity and relative-path search query.
 * @param signal - transport cancellation for discovery.
 * @returns opaque Workspace source handles without absolute paths.
 * @internal
 */
@Remote('listDatasetSources') remoteExportListDatasetSources( agent: Agent, request: DatasetSourceListRemoteRequest, signal: AbortSignal, ): Promise<DatasetSourceList>

/**
 * Validate four selected Workspace sources through the generated browser Remote.
 * @param agent - exact live Agent resolved from the Session wire identity.
 * @param request - Study identity, Workspace identity, and source handles.
 * @param signal - transport cancellation for preview work.
 * @returns the redacted short-lived import preview.
 * @internal
 */
@Remote('previewDatasetImport') remoteExportPreviewDatasetImport( agent: Agent, request: DatasetImportPreviewRemoteRequest, signal: AbortSignal, ): Promise<DatasetImportPreview>

/**
 * Commit one preview-fenced Study import through the generated browser Remote.
 * @param agent - exact live Agent resolved from the Session wire identity.
 * @param request - preview identity, source fingerprint, and idempotency key.
 * @param signal - transport cancellation for the commit request.
 * @returns the durable redacted dataset import action.
 * @internal
 */
@Remote('commitDatasetImport') remoteExportCommitDatasetImport( agent: Agent, request: DatasetImportCommitRemoteRequest, signal: AbortSignal, ): Promise<DatasetImportAction>

/**
 * Read a revision-fenced observation containing only aggregate, model-safe facts.
 * @param agent - exact live Agent supplying caller-relative Session and Goal identity.
 * @param request - study identity, optional revision fence, and cancellation.
 * @returns the complete blind observation.
 */
abstract observe(agent: Agent, request: ObserveRequest): Promise<Observation>

/**
 * Commit one human-authorized Controller Lease mutation for an exact live Agent and current Goal.
 * @param agent - exact live Agent supplying Session and Goal identity.
 * @param request - Study revision fence, operation, idempotency key, and cancellation.
 * @returns the committed Controller Lease action.
 */
abstract commitControllerLease(agent: Agent, request: ControllerLeaseRequest): Promise<ControllerLeaseAction>

/**
 * Commit one atomic hypothesis operation under a revision fence, idempotency key, and Controller Lease.
 * @param agent - exact live Agent whose Session and Goal must own the Lease.
 * @param request - study identity, revision fence, operation, and cancellation.
 * @returns the committed hypothesis action.
 */
abstract commitHypothesis(agent: Agent, request: HypothesisRequest): Promise<HypothesisAction>

/**
 * Commit one evidence-grounded strategic direction without executing its recommended next action.
 * @param agent - exact live Agent whose Session and Goal must own the Lease.
 * @param request - revision-fenced directive over one settled Episode.
 * @returns the committed directive and its next atomic action.
 */
abstract commitDirective( agent: Agent, request: ContinuationDirectiveRequest, ): Promise<ContinuationDirectiveAction>

/**
 * Commit one bounded CandidatePool transition or start one asynchronous Screen, Selection, or dev Evaluation.
 * @param agent - exact live Agent whose Session and Goal must own the Lease.
 * @param request - closed experiment operation with its revision, identity, and evidence fields.
 * @returns a committed Episode, Candidate, or ranking action, or a durable Evaluation Run bound to a Harness Job.
 */
abstract commitExperiment(agent: Agent, request: ExperimentRequest): Promise<ExperimentAction>

/**
 * Request one human-approved protected Gate for the sole dev-eligible gate-ready finalist.
 * @param agent - exact live Agent whose Session and Goal own the Lease.
 * @param request - revision-fenced Candidate, evidence, and rationale.
 * @returns a durable protected Evaluation Run bound to a Harness Job.
 */
abstract requestGate(agent: Agent, request: GateRequest): Promise<EvaluationAction>

/**
 * Revalidate the unique promotion or hard-budget exhaustion certificate bound to the current Session, Goal, and objective.
 * @param agent - exact live Agent supplying trusted Session and Goal state.
 * @param request - exact current Goal identity, revision, and cancellation.
 * @returns the revalidated model-safe completion certificate.
 */
abstract authorizeGoalCompletion( agent: Agent, request: GoalCompletionAuthorizationRequest, ): Promise<CompletionCertificate>

/**
 * Start a new Harness Job attempt for one lost or safely retryable Evaluation Run.
 * @param agent - exact live Agent whose Session and Goal must own the Lease.
 * @param request - revision-fenced, idempotent recovery request.
 * @returns the durable run and newly bound process-local Job attempt.
 */
abstract recoverEvaluation(agent: Agent, request: EvaluationRecoveryRequest): Promise<EvaluationAction>
```

Types: [Agent](core.md)

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:291`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="ctxpromptoptimizationevaluators--promptoptimizationevaluatorregistry"></a>

### `ctx.promptOptimizationEvaluators` — `PromptOptimizationEvaluatorRegistry`

Host-plane evaluator registry shared by every Prompt Optimization Session.

```ts cordis-catalog
/**
 * Register one evaluator backend for the calling plugin's lifetime.
 * @param provider - backend descriptor and implementation.
 * @returns an idempotent disposer that removes this exact registration.
 */
register(provider: PromptOptimizationEvaluatorBackend): () => void

/**
 * Select one backend by evidence authority and freeze its non-secret execution identity.
 * @param grade - advisory or authoritative evidence required by the caller.
 * @param agent - exact live Agent whose route may participate in provider preparation.
 * @param request - Evaluation profile and caller-owned cancellation.
 * @returns the immutable backend identity persisted with the Evaluation Run.
 */
async prepare( grade: EvaluatorEvidenceGrade, agent: Agent, request: EvaluatorPrepareRequest, ): Promise<PreparedEvaluator>

/**
 * Execute private paired work through the exact backend frozen by the Kernel.
 * @param request - complete private work and frozen backend identity.
 * @returns exactly one non-empty output for every requested call.
 */
async execute(request: EvaluatorExecutionRequest): Promise<EvaluatorExecutionResult>
```

Types: [Agent](core.md)

Source: [`packages/prompt-optimization/prompt-optimization-evaluator/src/index.ts:52`](../../packages/prompt-optimization/prompt-optimization-evaluator/src/index.ts)

<a id="prompt-optimization-events"></a>

### `prompt-optimization/*` events

<a id="prompt-optimizationcandidate-committed--emit"></a>

#### `prompt-optimization/candidate-committed` — emit

Announce one Candidate after its Prompt Artifact, budget charge, and Study revision commit. Delivery is at least once across provider restarts; consumers deduplicate by `actionId`.

```ts cordis-catalog
/**
 * Announce one Candidate after its Prompt Artifact, budget charge, and Study revision commit.
 * Delivery is at least once across provider restarts; consumers deduplicate by `actionId`.
 * @param action - validated Candidate action returned to the caller.
 * @mode emit
 */
'prompt-optimization/candidate-committed'(action: CandidateAction): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:249`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationcandidate-pool-committed--emit"></a>

#### `prompt-optimization/candidate-pool-committed` — emit

Announce one deterministic CandidatePool shortlist or Pareto finalist action.

```ts cordis-catalog
/**
 * Announce one deterministic CandidatePool shortlist or Pareto finalist action.
 * @param action - validated CandidatePool action returned to the caller.
 * @mode emit
 */
'prompt-optimization/candidate-pool-committed'(action: CandidatePoolAction): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:255`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationcontroller-lease-committed--emit"></a>

#### `prompt-optimization/controller-lease-committed` — emit

Announce a Controller Lease mutation after the Kernel commit and matching unique Session Event have both been published. Delivery is at least once across provider restarts; consumers deduplicate by `actionId`.

```ts cordis-catalog
/**
 * Announce a Controller Lease mutation after the Kernel commit and matching
 * unique Session Event have both been published. Delivery is at least once
 * across provider restarts; consumers deduplicate by `actionId`.
 * @param payload.agent - exact live Agent whose Session owns the event.
 * @param payload.action - validated Controller Lease action.
 * @mode emit
 */
'prompt-optimization/controller-lease-committed'(payload: { agent: Agent action: ControllerLeaseAction }): void
```

Types: [Agent](core.md)

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:219`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationdatasets-imported--emit"></a>

#### `prompt-optimization/datasets-imported` — emit

Announce one human-authorized dataset import after the Study and immutable manifests commit.

```ts cordis-catalog
/**
 * Announce one human-authorized dataset import after the Study and immutable manifests commit.
 * @param payload.agent - exact live Agent whose Session owns the import event.
 * @param payload.action - redacted durable import action.
 * @mode emit
 */
'prompt-optimization/datasets-imported'(payload: { agent: Agent; action: DatasetImportAction }): void
```

Types: [Agent](core.md)

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:203`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationdirective-committed--emit"></a>

#### `prompt-optimization/directive-committed` — emit

Announce one evidence-grounded continuation directive after its durable commit.

```ts cordis-catalog
/**
 * Announce one evidence-grounded continuation directive after its durable commit.
 * @param action - validated directive action returned to the caller.
 * @mode emit
 */
'prompt-optimization/directive-committed'(action: ContinuationDirectiveAction): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:236`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationepisode-committed--emit"></a>

#### `prompt-optimization/episode-committed` — emit

Announce one bounded CandidatePool Episode after its durable revision commit.

```ts cordis-catalog
/**
 * Announce one bounded CandidatePool Episode after its durable revision commit.
 * @param action - validated Episode action returned to the caller.
 * @mode emit
 */
'prompt-optimization/episode-committed'(action: EpisodeAction): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:242`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationevaluation-settled--emit"></a>

#### `prompt-optimization/evaluation-settled` — emit

Announce one terminal evaluation settlement after public result and budget facts commit. Protected settlements expose only their deterministic Gate decision, never protected metrics or evidence.

```ts cordis-catalog
/**
 * Announce one terminal evaluation settlement after public result and budget facts commit.
 * Protected settlements expose only their deterministic Gate decision, never protected metrics or evidence.
 * @param settlement - validated terminal evaluation result.
 * @mode emit
 */
'prompt-optimization/evaluation-settled'(settlement: EvaluationSettlement): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:269`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationevaluation-started--emit"></a>

#### `prompt-optimization/evaluation-started` — emit

Announce one durable evaluation attempt after its Harness Job is bound.

```ts cordis-catalog
/**
 * Announce one durable evaluation attempt after its Harness Job is bound.
 * @param payload.agent - exact live Agent that owns the Job.
 * @param payload.action - validated evaluation launch or recovery action.
 * @mode emit
 */
'prompt-optimization/evaluation-started'(payload: { agent: Agent; action: EvaluationAction }): void
```

Types: [Agent](core.md)

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:262`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationhypothesis-committed--emit"></a>

#### `prompt-optimization/hypothesis-committed` — emit

Announce one committed hypothesis action after the provider returns its new revision and complete idempotent commit record. Delivery is at least once across provider restarts; consumers deduplicate by `actionId`.

```ts cordis-catalog
/**
 * Announce one committed hypothesis action after the provider returns its
 * new revision and complete idempotent commit record. Delivery is at least
 * once across provider restarts; consumers deduplicate by `actionId`.
 * @param action - validated hypothesis action returned to the caller.
 * @mode emit
 */
'prompt-optimization/hypothesis-committed'(action: HypothesisAction): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:230`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationobserved--emit"></a>

#### `prompt-optimization/observed` — emit

Observe one successfully validated blind study snapshot after the provider has accepted its complete RPC response.

```ts cordis-catalog
/**
 * Observe one successfully validated blind study snapshot after the provider
 * has accepted its complete RPC response.
 * @param observation - validated observation returned to the caller.
 * @mode emit
 */
'prompt-optimization/observed'(observation: Observation): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:210`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)
<!-- END GENERATED cordis-surface -->
