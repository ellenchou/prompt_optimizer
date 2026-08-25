# @deepseek-ai/dsh-command-prompt-optimization

English | [中文](README.zh.md)

Human-facing `/prompt-optimizer` control over the durable Controller Lease owned by [`ctx.promptOptimization`](../prompt-optimization/README.md). The command is available only for an exact live top-level Agent and never enters a model turn.

## Command contract

| Input | Result |
|---|---|
| `/prompt-optimizer status <study-id>` | Reads the latest Study revision and caller-relative Controller status. |
| `/prompt-optimizer attach <study-id>` | Acquires an unbound Study for the current Session and Goal. |
| `/prompt-optimizer transfer <study-id>` | Explicitly replaces another Session or Goal as Controller. |
| `/prompt-optimizer release <study-id>` | Releases the Lease owned by the current Session and Goal. |

Every mutation first reads the current revision, then submits one revision-fenced operation with the command execution id as its retry-stable idempotency key. A concurrent Study mutation fails instead of being retried implicitly. The service derives Session and Goal identity from the exact live Agent; command input cannot supply either identity, a Lease id, or a Lease generation.

Expected Prompt Optimization rejections are returned as direct command errors. Unknown implementation failures still reject command dispatch. The Controller mutation is persisted by the Python/SQLite Kernel, and the Local Provider appends `prompt-optimization/controller-change` to the owning Session before it acknowledges success.

## Composition

Mount the command registry, Agent registry, Prompt Optimization Service Provider, and this plugin. The package is intended for interactive Harness compositions; model-only or automation-only deployments can omit it.

## Model Experience

### Human Controller Lease command

#### What the model sees

The command input and direct result do not enter model history. A later `prompt_optimization_observe` call exposes only the caller-relative Controller status and generation.

#### Token effect

The command adds no model tokens.

#### KV Cache effect

The command does not change model request prefixes or history.

## Known Limitations and Deferred Work

- **No confirmation workflow**: transfer is explicit but immediate because the generic command registry has no modal confirmation primitive.
- **No Web management panel**: this package provides portable text commands. The Prompt Optimization Web presentation renders durable command and Tool evidence but exposes no Controller controls or direct mutation path.
