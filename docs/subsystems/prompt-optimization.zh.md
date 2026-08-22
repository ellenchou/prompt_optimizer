# Prompt Optimization 观测与 Hypothesis Ledger

[English](prompt-optimization.md) | 中文

Prompt Optimization capability seam 为 Harness agent 提供带 revision fence 的确定性 Study 盲化视图和一次原子 Hypothesis Ledger 修改。Service Definition 是 [`@deepseek-ai/dsh-prompt-optimization`](../../packages/prompt-optimization/prompt-optimization/README.md)，本地 Service Provider 是 [`@deepseek-ai/dsh-prompt-optimization-local`](../../packages/prompt-optimization/prompt-optimization-local/README.md)，面向模型的 Consumer 是 [`@deepseek-ai/dsh-tool-prompt-optimization`](../../packages/prompt-optimization/tool-prompt-optimization/README.md)。

## 观测与动作类型

`ObserveRequest` 标识一个 Study，并且可以携带精确的正 revision。Revision 不匹配时会失败，而不是返回其他状态。`Observation` 包含目标、Prompt hash、聚合指标、聚合失败簇、脱敏假设、硬预算计数器、动态派生的 `execute` 或 `suggest_only` 动作权限、opaque artifact reference，以及显式为 false 的保护标志。它排除原始样本、逐样本输出、protected 指标、进程诊断、executable 选择和文件系统路径。

`HypothesisRequest` 是封闭的 `propose`/`revise`/`retire` 联合类型。每个 operation 都要求 `studyId`、`expectedRevision`、`idempotencyKey`、调用方拥有的 `hypothesisId`、`evidenceRefs` 和 `rationale`；propose 与 revise 还要求 `statement`、`falsificationCondition` 和 `targetClusterIds`。`HypothesisAction` 返回稳定的 `actionId`、结果假设状态，以及精确的 `previousRevision` 到 `newRevision` 转换。

Service 拥有原子 `commitHypothesis` 调用。模型不能接触实验、Job、Candidate、预算预留或晋级。确定性 Kernel 在提交前校验请求结构、artifact 与 cluster 作用域、revision、生命周期状态和当前动作权限。自然语言拒绝条件只接受有界结构检查，不接受语义证明。普通 `tool/call` 和 `tool/result` Session Event 让模型可见证据可以回放，而 Session 日志不会成为 Study 事实的权威来源。

## 所有权

Python/SQLite Kernel 负责持久化 Study 事实、账本、canonical 修改动作请求与结果、硬预算算术、protected sample 存储、动态动作权限和输出脱敏。它只为投影后的 canary 包含检查读取 protected 行。TypeScript Service Provider 负责子进程生命周期、取消、输出限制、严格 wire 校验和稳定错误映射。Consumer 负责提示词指引、工具 schema、snake_case 投影和两个模型工具。开发示例会验证该组合，但在 Controller Lease 与 Harness Session/Goal 绑定完成前，不会有产品 preset 授予写权限。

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
 * @param request - study identity, optional revision fence, and cancellation.
 * @returns the complete blind observation.
 */
abstract observe(request: ObserveRequest): Promise<Observation>

/**
 * Commit one atomic hypothesis operation under a revision fence and idempotency key.
 * @param request - study identity, revision fence, operation, and cancellation.
 * @returns the committed hypothesis action.
 */
abstract commitHypothesis(request: HypothesisRequest): Promise<HypothesisAction>
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:88`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimization-events"></a>

### `prompt-optimization/*` events

<a id="prompt-optimizationhypothesis-committed--emit"></a>

#### `prompt-optimization/hypothesis-committed` — emit

Announce one committed hypothesis action after the provider returns its new revision and complete idempotent commit record.

```ts cordis-catalog
/**
 * Announce one committed hypothesis action after the provider returns its
 * new revision and complete idempotent commit record.
 * @param action - validated hypothesis action returned to the caller.
 * @mode emit
 */
'prompt-optimization/hypothesis-committed'(action: HypothesisAction): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:66`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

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

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:59`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)
<!-- END GENERATED cordis-surface -->
