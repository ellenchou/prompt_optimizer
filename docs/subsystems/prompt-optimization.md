# Prompt Optimization observations and Hypothesis Ledger

English | [中文](prompt-optimization.zh.md)

The Prompt Optimization capability seam gives a Harness agent a revision-fenced, blind view of one deterministic Study and one atomic Hypothesis Ledger mutation. The Service Definition is [`@deepseek-ai/dsh-prompt-optimization`](../../packages/prompt-optimization/prompt-optimization/README.md), the local Service Provider is [`@deepseek-ai/dsh-prompt-optimization-local`](../../packages/prompt-optimization/prompt-optimization-local/README.md), and the model-facing Consumer is [`@deepseek-ai/dsh-tool-prompt-optimization`](../../packages/prompt-optimization/tool-prompt-optimization/README.md).

## Observation and action types

`ObserveRequest` identifies a Study and may carry an exact positive revision. A mismatch fails instead of returning a different state. `Observation` contains the objective, prompt hash, aggregate metrics, aggregate failure clusters, sanitized hypotheses, hard-budget counters, dynamically derived `execute` or `suggest_only` action authority, opaque artifact references, and explicit false protection flags. It excludes raw examples, per-example outputs, protected metrics, process diagnostics, executable choices, and filesystem paths.

`HypothesisRequest` is a closed `propose`/`revise`/`retire` union. Every operation requires `studyId`, `expectedRevision`, `idempotencyKey`, a caller-owned `hypothesisId`, `evidenceRefs`, and `rationale`; propose and revise additionally require `statement`, `falsificationCondition`, and `targetClusterIds`. `HypothesisAction` returns a stable `actionId`, the resulting hypothesis status, and an exact `previousRevision` to `newRevision` transition.

The Service owns the atomic `commitHypothesis` call. The model does not access experiments, jobs, candidates, budget reservations, or promotion. The deterministic kernel validates request structure, artifact and cluster scope, revision, lifecycle state, and current action authority before committing. Natural-language rejection conditions receive bounded structural checks, not semantic proof. Ordinary `tool/call` and `tool/result` Session Events make model-visible evidence replayable without making the Session log authoritative for Study facts.

## Ownership

The Python/SQLite kernel owns persisted Study facts, the ledger, canonical mutation-action requests and results, hard-budget arithmetic, protected-sample storage, dynamic action authority, and output redaction. It reads protected rows only for a post-projection canary containment check. The TypeScript Service Provider owns subprocess lifecycle, cancellation, output bounds, strict wire validation, and stable error mapping. The Consumer owns prompt guidance, tool schemas, snake_case projection, and the two model tools. The development example proves this composition, but no product preset grants write authority until Controller Lease and Harness Session/Goal binding exist.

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
