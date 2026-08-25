# Prompt Optimization 观测、Controller Lease、Hypothesis Ledger、Candidate 与 Evaluation

[English](prompt-optimization.md) | 中文

Prompt Optimization capability 为 Harness agent 提供带 revision fence 的 Study 盲化视图，以及经过 Controller 授权的原子 Hypothesis、Candidate、Screen 与 Selection Evaluation 动作。Service Definition 是 [`@deepseek-ai/dsh-prompt-optimization`](../../packages/prompt-optimization/prompt-optimization/README.md)，本地 Service Provider 是 [`@deepseek-ai/dsh-prompt-optimization-local`](../../packages/prompt-optimization/prompt-optimization-local/README.md)，面向模型的 Consumer 是 [`@deepseek-ai/dsh-tool-prompt-optimization`](../../packages/prompt-optimization/tool-prompt-optimization/README.md)，人工控制 Consumer 是 [`@deepseek-ai/dsh-command-prompt-optimization`](../../packages/prompt-optimization/command-prompt-optimization/README.md)。

## 观测与动作类型

`ObserveRequest` 标识一个 Study，并且可以携带精确的正 revision。每个 Service operation 还会接收 exact live Harness `Agent`；Provider 从 Agent 派生 Session 和当前 Goal，而不会从 Tool 或命令请求接收这些 identity。Revision 不匹配时会失败，而不是返回其他状态。

`Observation` schema version 5 包含目标、当前 checkpoint Prompt Artifact identity、聚合指标、失败簇、脱敏假设、已物化 Candidate frontier、持久化 Evaluation Run、硬预算 `used`、`reserved` 与 `remaining` 计数、调用方相对的 Controller 状态、动态派生的 `execute` 或 `suggest_only` 动作权限、opaque Artifact reference，以及显式为 false 的保护标志。Evaluation 摘要只包含 Run 与 Candidate identity、scope、profile、适用时的可信 Selection manifest hash、状态、attempt、聚合指标或稳定失败原因、evidence reference 和全部预算结算。观测不包含 Candidate Prompt 原文、可信 Selection 输入、期望输出、逐调用模型输出、protected 指标、worker 诊断、executable 选择或文件系统路径。

`ControllerLeaseRequest` 是封闭的人工授权 `acquire`/`transfer`/`release` 修改，携带 Study revision fence 和可重试幂等键。`ControllerLeaseAction` 返回受影响的 Lease identity 与 generation、绑定的 Session 与 Goal、结果状态和精确 revision 转换。命令 Consumer 会先观测最新 revision，再提交一次 CAS；发生并发修改时不会隐式重试。

`HypothesisRequest` 是封闭的 `propose`/`revise`/`retire` 联合类型。每个 operation 都要求 `studyId`、`expectedRevision`、`idempotencyKey`、调用方拥有的 `hypothesisId`、`evidenceRefs` 和 `rationale`；propose 与 revise 还要求 `statement`、`falsificationCondition` 和 `targetClusterIds`。`HypothesisAction` 返回稳定 action identity、授权 Controller Lease、结果假设状态和精确 revision 转换。

`ExperimentRequest` 是封闭的 `materialize_candidate`/`screen_candidate`/`evaluate_candidate` 联合类型。物化操作携带一个可修改 Hypothesis、有序 Study 内父 Candidate、有界 Prompt 内容、证据、理由、revision fence 与幂等键；`CandidateAction` 返回稳定 Candidate 与 Artifact identity、lineage、一个已提交的 `candidates` 单位和 revision 转换。Screen 标识一个已物化 Candidate 与 `static-v1`；Selection 标识一个已成功通过 Screen 的 Candidate 与 `selection-v1`。`EvaluationAction` 返回持久化 Run、scope、profile、attempt、全部已预留资源、进程内 Harness Job identity，以及 Selection 使用的冻结 checkpoint、manifest 与 evaluator identity。

`EvaluationRecoveryRequest` 标识一个记录的进程内 Job 已消失的持久化非终态 Run。恢复会保留 Run 与 reservation 并递增 attempt。`EvaluationSettlement` 会在 Harness Job 进入终态前记录聚合成功证据并提交 reservation，或记录稳定取消／失败原因并释放 reservation。

## 所有权与持久化

Python/SQLite Kernel 负责持久化 Study 事实、Controller Lease generation、canonical action 记录、Candidate lineage、Evaluation Run 与 attempt、硬预算计数与 reservation、protected sample 存储、动态动作权限和输出脱敏。每个 Study 最多有一个 active Lease。Hypothesis、Candidate、Screen、Selection 与 recovery 执行要求 exact calling Session 和 active Goal 拥有该 Lease。因此 fork 在人类显式 transfer 前只能看到 `held_by_other`，使用相同持久化 Session 与 Goal identity 重建的运行时仍然是 `owned`。

Candidate 物化围绕 Artifact I/O 使用两段 transaction 恢复协议。第一个 `BEGIN IMMEDIATE` 校验 revision、所有权、Hypothesis 状态、父代 lineage、evidence 作用域、重复 Prompt 内容和剩余 Candidate 预算，然后写入一条只包含 Prompt hash 与字节数、不包含 Prompt 文本的 `prepared` action。私有 Artifact Store 按 SHA-256 原子写入准确 UTF-8 字节。第二个 transaction 验证 prepared action 与 Artifact，然后提交 Candidate metadata、有序父代、Study Artifact scope、一个预算单位和 revision。匹配的幂等重试会恢复或重放动作；action 保持 prepared 时，无关 Study 修改会以 `ACTION_IN_PROGRESS` 失败。

Screen preparation 会在 Harness Job 启动前原子创建持久化 Evaluation Run、attempt、action record 和一个 episode reservation。Selection preparation 还要求已完成的 Screen，冻结 checkpoint/Candidate Prompt reference、可信 manifest identity、evaluator route 与输出 token 上限，要求同时存在 target 和 guard 样本，并一起预留 `episodes`、`model_calls` 和 `selection_samples`。TypeScript Provider 会在执行前绑定进程内 Job，记录一条 `prompt-optimization/evaluation-job` Session Event，在专用的 2 MiB 响应上限内取得共享 Selection work，并在派发前校验冻结 identity 与确定性调用坐标。每个 Selection 模型请求都会先追加 `prompt-optimization/evaluation-llm-request`，只记录 Artifact reference、template identity、evaluator 设置与 Prompt hash，不记录原始样本或输出。Evaluator 输出只能包含文本且最多为 131072 UTF-8 字节；每个已接受输出都会私下持久化，并原子提交对应的模型调用与样本 arm 预算单位。Kernel settlement 会根据自有输入重新计算 canonical Screen 或 Selection evidence。成功会提交剩余 reservation；取消、超时或 worker 失败会保留已完成调用的用量，只释放未使用单位；Job admission 或绑定失败会释放全部 reservation。Provider dispose 不会取消已经发布的 Job。

持久化 Evaluation Run 是权威事实；`ctx.jobs` 只负责进程内 attempt handle、取消、完成通知与输出收集。重启或 Job 丢失后的恢复需要显式触发，并且 Session 记录的 Job 仍处于 active 状态时不能恢复；终态的 recovery-required Job 不会阻止同一进程启动替代 attempt。Session Event 保留 Controller 变更、Run-to-Job 关联和不含私有数据的模型请求重建记录；SQLite 记录实验事实，Artifact Store 记录 Prompt payload、manifest 与聚合证据，三者不会复制彼此负责的完整状态。

模型 Consumer 负责提示词指引、Tool schema、snake_case 投影，以及观测、假设、实验和恢复工具，但不能修改 Controller 所有权。人工命令 Consumer 负责 `/prompt-optimizer status`、`attach`、`transfer` 和 `release`；命令参数不能提供 Session、Goal、Lease 或 generation。仓库尚未通过产品 preset 授予写权限，因为 protected evaluation、晋级和完成证书仍然缺失。

## Web 展示

[`@deepseek-ai/dsh-client-ui-prompt-optimization`](../../packages/client/ui-prompt-optimization/README.md) 是由 Web Bundle 加载、仅负责回放展示的 Consumer。它用可展开的摘要替换 Prompt Optimization 观测、假设、实验与恢复 Tool 的通用行，并把持久化的 `/prompt-optimizer` 命令输入投影到既有会话流。观测行显示 checkpoint 与 Candidate identity、持久化 Screen 与 Selection 状态、聚合证据与预算 reservation；Screen、Selection 与 recovery 行会关联持久化 Run 和进程内 Harness Job。该插件只读取从 Session 重建的 Tool 与 `command/run` event，不调用 Service、不读取 SQLite 或 Artifact 文件、不暴露可信 Selection 输入、逐调用输出、protected 数据或 worker 诊断，也不修改 Study 状态。

[开发用 Web 示例](../../examples/prompt-optimizer/README.md#web-demo) 通过现有 Agent Preset 选择器提供 `Prompt 自优化（实验）`。该 Preset 只能在 Session 为空时选择，并在 Session 开始后变为只读。普通产品 Preset 清单不会展示这个实验组合。当前 UI 没有 Study dashboard、Candidate 对比、直接 Job 控制、Gate 决策、晋级控制或浏览器 mutation。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxpromptoptimization--promptoptimizationservice-abstract-seam"></a>

### `ctx.promptOptimization` — `PromptOptimizationService` (abstract seam)

Abstract blind-observation service; implementations own persistence and protocol mechanics.

```ts cordis-catalog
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
 * Commit one bounded Candidate materialization or start one asynchronous Screen or Selection Evaluation.
 * @param agent - exact live Agent whose Session and Goal must own the Lease.
 * @param request - closed experiment operation with its revision, identity, and evidence fields.
 * @returns a committed Candidate action or a durable Evaluation Run bound to a Harness Job.
 */
abstract commitExperiment(agent: Agent, request: ExperimentRequest): Promise<ExperimentAction>

/**
 * Start a new Harness Job attempt for one durable non-terminal Evaluation Run.
 * @param agent - exact live Agent whose Session and Goal must own the Lease.
 * @param request - revision-fenced, idempotent recovery request.
 * @returns the durable run and newly bound process-local Job attempt.
 */
abstract recoverEvaluation(agent: Agent, request: EvaluationRecoveryRequest): Promise<EvaluationAction>
```

Types: [Agent](core.md)

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:181`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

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

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:146`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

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

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:128`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationevaluation-settled--emit"></a>

#### `prompt-optimization/evaluation-settled` — emit

Announce one terminal evaluation settlement after metrics and budget facts commit.

```ts cordis-catalog
/**
 * Announce one terminal evaluation settlement after metrics and budget facts commit.
 * @param settlement - validated terminal evaluation result.
 * @mode emit
 */
'prompt-optimization/evaluation-settled'(settlement: EvaluationSettlement): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:159`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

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

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:153`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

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

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:139`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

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

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:119`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)
<!-- END GENERATED cordis-surface -->
