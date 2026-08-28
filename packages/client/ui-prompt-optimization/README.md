# @deepseek-ai/dsh-client-ui-prompt-optimization

English | [中文](README.zh.md)

Web control and presentation for the Prompt Optimization development slice. The browser plugin adds a human-only four-split Workspace dataset import dock, replaces generic rows for `prompt_optimization_observe`, `prompt_optimization_hypothesis`, `prompt_optimization_experiment`, `prompt_optimization_directive`, `prompt_optimization_request_gate`, and `prompt_optimization_recover` with compact expandable summaries, and projects durable dataset imports and `/prompt-optimizer` command runs into the conversation.

Dataset import appears only for a blank or running Session whose selected Agent Preset is `prompt-optimizer` and whose Session belongs to a Workspace. The user assigns one Workspace `.jsonl` file to each of `opt_train`, `opt_val`, `dev`, and `protected` through the shared `@` candidate menu, enters a new Study id, reviews counts, issues, overlaps, content hashes, and the minimum budget estimate, then commits once. Discovery retains opaque source handles only inside the Session-local controller. Preview and commit call the Host `promptOptimization` Remote with the exact Session and Workspace identities; the successful commit appends `prompt-optimization/datasets-imported`, locks the dock, and reload reconstructs a redacted import row without another mutation.

The remaining package behavior is presentation-only. It reads frozen Tool call/result nodes, `command/run`, and dataset-import events already reconstructed from the Session log. It does not read SQLite or Artifact files, infer authority from assistant prose, or maintain another Study store. Reload therefore reconstructs the same import, observation, mutation, Evaluation, Gate, promotion, and Job rows without repeating an action.

Observation rows show CandidatePool Episode state, Screen Top-K and Pareto rankings, Candidate identity and ordinal, durable Screen, Selection, dev, and protected status, decision-grade aggregate metrics, opt_val causal outcomes, dev eligibility and adaptive Gate band, continuation directives, protected pass/veto reason and decision hash, promoted Candidate identity, public promotion or exhaustion Completion Certificate hashes, exhaustion reason codes and insufficient budget names, per-run budget settlement, and used/reserved/remaining counters. Candidate action rows show committed identity, lineage, Artifact metadata, remaining budget, and revision transition without Candidate Prompt content. Screen, Selection, dev, Gate, and recovery rows show the durable Evaluation Run, scope, profile, attempt, process-local Harness Job, status, reserved resources, and revision transition. Directive rows show the chosen strategy, target clusters, evidence count, recommended next action, revision transition, and any public exhaustion Certificate without private requirement amounts. Gate launch and protected recovery rows show sample count, repeat count, and evaluator route; the following Observation row shows the public decision fields.

The browser never renders dataset source handles, source fingerprints, absolute paths, raw imported records, trusted Selection or protected inputs, expected segments, per-call outputs, evaluator prompts, protected metrics or evidence, or worker logs. Dataset candidate labels contain only Workspace-relative paths and byte sizes; committed import rows contain only Study, revision, Workspace, split counts, and action identity. The shared Tool inspector can still show original model-submitted arguments retained in the Session log, but the Gate tool has no protected-data, threshold, evaluator, or direct-promotion arguments.

Malformed historical values degrade to an explicit unrecognized-result state, failures show persisted error information, and all values render as React text nodes rather than HTML. The shipped Web bundle loads this plugin as a dormant renderer. A deployment with no Prompt Optimization tools or command events shows no additional UI. The development-only Prompt Optimizer Web demo supplies the matching Agent Preset; this package does not publish that preset as a product default.

## Model Experience

None, as dataset import is a human control and its durable event is presentation-only; the package adds no system-prompt section, Tool schema, message, or model request input.

#### KV Cache effect

None. Rendering and reload reconstruction do not alter the model-visible Session history.

## Known Limitations and Deferred Work

- **No Study dashboard** — the package renders events in the existing conversation flow; cross-Study discovery, Candidate comparison, and page-level certificate governance need stable Host APIs before they receive dedicated interfaces.
- **Only Study creation is a browser mutation** — dataset import can create a new Study from four Workspace files. Controller changes remain human slash commands, Gate approval uses the existing approval UI, and research writes remain model tools.
