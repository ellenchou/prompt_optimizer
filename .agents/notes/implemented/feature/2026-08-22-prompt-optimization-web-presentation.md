# Agent Note: Prompt Optimization Web control and presentation

Status: implemented

English | [中文](2026-08-22-prompt-optimization-web-presentation.zh.md)

## Problem

The Prompt Optimization development slice persists Controller commands and model Tool results, but a generic transcript makes Study revision, Controller status, hypotheses, Candidate lineage, Evaluation Runs, Harness Jobs, budget settlement, aggregate evidence, and protected-data exclusions difficult to inspect. Trusted seed files also prevent a user from creating a Study from real Workspace datasets through the existing Web workflow. A separate dashboard would create another partial product model before cross-Study discovery and page-level Goal-governance read models exist, and unrestricted browser mutations could make the UI another authority for ongoing Study state.

The browser already owns Session creation, Workspace selection, Agent Preset selection, command projection, keyed Tool rows, the shared `@` candidate menu, and generic Job presentation. The development experience needs to reuse those mechanisms without publishing the incomplete Prompt Optimizer as a product preset or changing the autonomous research architecture.

## Decision

`@deepseek-ai/dsh-client-ui-prompt-optimization` owns one human control plus durable presentation. It registers a four-split import Dock for `prompt-optimizer` Sessions, keyed views for `prompt_optimization_observe`, `prompt_optimization_hypothesis`, `prompt_optimization_experiment`, `prompt_optimization_directive`, `prompt_optimization_request_gate`, and `prompt_optimization_recover`, and Conversation Definitions for committed dataset imports and `/prompt-optimizer` `command/run` inputs.

The import Dock appears only when the Session belongs to a Workspace and its selected Preset is `prompt-optimizer`. Each split button opens the shared `@` menu over a Prompt Optimization-owned source. Candidate labels expose only Workspace-relative `.jsonl` paths and sizes; opaque handles remain in a Session-local controller. Preview sends exactly four handles to the Host Remote and displays only counts, issue totals, content hashes, overlap summaries, and minimum budgets. Commit uses a retry-stable key derived from the short-lived preview identity, creates one Study through the Host Provider, appends one redacted `prompt-optimization/datasets-imported` Session Event, and locks the Dock.

The presentation path reads only frozen Tool call/result nodes, command events, and dataset-import events reconstructed from the Session log. It does not read SQLite or Artifact files, infer control state from assistant prose, or retain a second Study model. Strict parsers accept known persisted result forms; malformed historical values render an explicit unrecognized state, failures retain persisted error code and text, and all model-authored text remains inert React content. Reload reconstructs the same presentation without executing another import, Controller, hypothesis, Episode, Candidate, Screen, Top-K, Selection, Pareto, dev, directive, Gate, promotion, or recovery action.

Observation rows expose CandidatePool Episodes and rankings, Candidate frontier identity and lineage, Screen, opt_val, and dev aggregate evidence, causal and finalist decisions, continuation directives, protected Gate pass/veto metadata, promotion identity, budget settlement, and used/reserved/remaining counters. Candidate rows expose identity, lineage, Artifact reference and hash, budget effect, and revision transition without Candidate Prompt content. Screen, Selection, dev, Gate, and recovery rows correlate the durable Evaluation Run with Candidate, scope, profile, attempt, process-local Harness Job, status, relevant reservation values, evaluator route, and revision transition. Protected rows omit protected metrics, evidence, manifest identity, inputs, expected outputs, evaluator prompts, per-call outputs, worker diagnostics, and filesystem paths. Dataset rows omit source handles, source fingerprints, paths, original records, and protected content. The shared Tool inspector may still show original model-submitted arguments retained in the Session log.

The shipped Web bundle loads this plugin, but the import Dock remains dormant outside `prompt-optimizer` Sessions and a composition with no matching events has no additional transcript rows. Dataset import adds generated Host Remotes to the existing Prompt Optimization Service and reuses `conversation.input.dock`, the shared `@` source registry, and `conversation.chat.node`; it does not add another Web-only state service. The Prompt Optimization Provider lives on the Host plane so both browser Remotes and preset-selected Consumers use one Session-keyed store, while the preset continues to own only model tools and policies.

The development entry `pnpm run demo:prompt-optimizer:web` starts the shipped Web application with an isolated Harness home and installs `Prompt 自优化（实验）` only in that home. The existing Agent Preset selector permits selection while the Session is blank and shows the selected Preset as read-only after the Session starts. The overlay mounts the Goal Round Driver and Prompt Optimization autonomy policy so the experimental preset can continue across atomic research rounds and finish through a promotion or exhaustion Certificate. The ordinary product preset roster does not include this experimental composition.

The real Web composition test uses the actual Agent Preset Loader, command registry, Prompt Optimization Host Provider, generated Remote, Python Kernel, Workspace registry, SQLite store, Artifact Store, Session log, approval flow, shared `@` menu, and browser bundle. It imports four JSONL files into revision 1, verifies exactly one redacted import event and no path or protected-content leakage, then runs Controller attachment, approval, two-Candidate Screen Top-K, opt_val Selection, Pareto, independent dev, directive, Gate, promotion, Completion Certificate, Goal completion, and reload reconstruction. Component tests pin opaque-handle retention, retry identity, Workspace changes, cancellation, source registration, Dock locking, event replay, Observation schema version 11, public Certificate projection, multi-resource reservation rendering, and Evaluation summaries.

## Alternatives considered

**Add a Prompt Optimization dashboard and Host query API.** Rejected because the current domain lacks stable cross-Study discovery and page-level Goal-governance read models. A dashboard would either expose an incomplete workflow or require speculative APIs that the autonomous loop does not yet use.

**Keep every dataset import outside the browser.** Rejected because Workspace selection and human assignment of the four data roles are product input, not autonomous research decisions. A constrained Remote preserves exact-live-Agent and Workspace checks while avoiding manual seed editing.

**Let the browser perform arbitrary Study mutations or read SQLite directly.** Rejected because the Kernel owns Study facts and model tools or human commands own ongoing research actions. The sole browser write is preview-fenced Study creation; Controller, Hypothesis, Candidate, Evaluation, Gate, promotion, and completion authority stay on their existing paths.

**Represent Prompt Optimization as a mutable Web mode flag.** Rejected because the capability set is an Agent Preset composition, not presentation state. Reusing preset selection preserves one composition authority and the existing rule that a started Session cannot switch its runtime capabilities.

**Publish the experimental Preset in the product roster.** Rejected because the composition remains development and verification infrastructure rather than a supported product preset. Product packaging, defaults, lifecycle support, and upgrade policy need their own decision.

**Put the Prompt Optimization Provider inside the Preset.** Rejected because generated browser Remotes resolve Services on the Host context and cannot address an entry-local preset realm. One Host Provider can remain keyed by exact Agent, Session, Goal, and Workspace identity while presets select only the Consumers.

**Store source handles or paths in the Session log.** Rejected because handles are short-lived authority tokens and absolute paths disclose Host state. The durable import event retains only Study, revision, Workspace, counts, and action identity.

## Consequences

Users can select the experimental Prompt Optimization composition, assign real Workspace JSONL files to the four dataset roles, preview validation and minimum budget, create a revision-1 Study, and inspect Controller acquisition, blind observations, revision transitions, hypothesis and Candidate commits, Evaluation Run and Job correlation, ordinary aggregate evidence, protected Gate decisions, promotion identity, budget reservation and settlement, allowed actions, and protected-data exclusions in the normal conversation flow. Refresh retains the committed import and research presentation because the Session log remains the UI's replay input.

The browser import control adds no model tokens, prompt sections, Tool schemas, or KV-cache changes. It grants only human-authorized Study creation from bounded Workspace sources: `/prompt-optimizer` remains the Controller command, research writes remain Kernel-checked model Tool calls, and the browser never becomes a Study controller or protected-data reader.

The Web experience remains deliberately narrow. It has no Study discovery page, interactive Candidate comparison workspace, direct Job controls, browser-side Gate or promotion controls, or page-level Certificate governance dashboard. Those interfaces require the corresponding autonomous-loop protocols and stable read models first. A final product demo GIF still requires a real-model run from the exact reviewed revision.
