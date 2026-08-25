# @deepseek-ai/dsh-client-ui-prompt-optimization

English | [中文](README.zh.md)

Web presentation for the Prompt Optimization development slice. The browser plugin replaces generic rows for `prompt_optimization_observe`, `prompt_optimization_hypothesis`, `prompt_optimization_experiment`, and `prompt_optimization_recover` with compact expandable summaries, and projects durable `/prompt-optimizer` command runs as right-aligned command-input bubbles before their generic result rows.

The package is a presentation Consumer only. It reads frozen Tool call/result nodes and `command/run` events already reconstructed from the Session log. It does not call the Prompt Optimization Service, read SQLite or Artifact files, infer authority from assistant prose, or maintain another Study store. Reload therefore reconstructs the same observation, mutation, Evaluation, and Job rows without repeating an action.

Observation rows show checkpoint and Candidate identity, durable Screen and Selection status, aggregate metrics, evidence references, per-run budget settlement, and used/reserved/remaining counters. Candidate action rows show committed identity, lineage, Artifact metadata, remaining budget, and revision transition without Candidate Prompt content. Screen, Selection, and recovery rows show the durable Evaluation Run, scope, profile, attempt, process-local Harness Job, status, all reserved resources, and revision transition. Selection rows also show only frozen checkpoint, manifest, sample-count, repeat-count, and evaluator identities. They never add trusted Selection inputs, expected segments, per-call outputs, evaluation prompts, worker logs, protected data, or filesystem paths; the shared Tool inspector can still show original model-submitted arguments retained in the Session log.

Malformed historical values degrade to an explicit unrecognized-result state, failures show persisted error information, and all values render as React text nodes rather than HTML. The shipped Web bundle loads this plugin as a dormant renderer. A deployment with no Prompt Optimization tools or command events shows no additional UI. The development-only Prompt Optimizer Web demo supplies the matching Agent Preset; this package does not publish that preset as a product default.

## Model Experience

None, as this package renders browser UI from durable events and adds no system-prompt section, Tool schema, message, or model request input.

#### KV Cache effect

None. Rendering and reload reconstruction do not alter the model-visible Session history.

## Known Limitations and Deferred Work

- **No Study dashboard** — the package renders events in the existing conversation flow; Study discovery, Candidate comparison, live Job control, Gate decisions, and promotion need stable Host APIs before they receive page-level interfaces.
- **No browser mutations** — Controller changes remain human slash commands and research writes remain model tools. The UI does not write Prompt Optimization state directly.
