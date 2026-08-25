# Agent Note: Prompt Optimization Web presentation

Status: implemented

English | [中文](2026-08-22-prompt-optimization-web-presentation.zh.md)

## Problem

The Prompt Optimization development slice persists Controller commands and model Tool results, but a generic transcript makes Study revision, Controller status, hypotheses, Candidate lineage, Evaluation Runs, Harness Jobs, budget settlement, aggregate evidence, and protected-data exclusions difficult to inspect. A separate dashboard would create another partial product model before cross-Study discovery, protected evaluation, Gate, promotion, and certificate APIs exist, and could invite the browser to become another authority for Study state.

The browser already owns Session creation, Agent Preset selection, command projection, keyed Tool rows, and generic Job presentation. The development experience needs to use those mechanisms without publishing the incomplete Prompt Optimizer as a product preset or changing the autonomous research architecture.

## Decision

`@deepseek-ai/dsh-client-ui-prompt-optimization` is a presentation-only Web Client plugin. It registers keyed views for `prompt_optimization_observe`, `prompt_optimization_hypothesis`, `prompt_optimization_experiment`, and `prompt_optimization_recover`, replacing their generic rows with compact expandable summaries. It also registers a Conversation Definition that projects `/prompt-optimizer` `command/run` inputs as right-aligned command bubbles before the generic command result rows.

The plugin reads only frozen Tool call/result nodes and command events reconstructed from the Session log. It does not call `ctx.promptOptimization`, read SQLite or Artifact files, infer control state from assistant prose, or retain a second Study model. Strict parsers accept known persisted result forms; malformed historical values render an explicit unrecognized state, failures retain persisted error code and text, and all model-authored text remains inert React content. Reload reconstructs the same presentation without executing a Controller, hypothesis, Candidate, Screen, Selection, or recovery action.

Observation rows expose Candidate frontier identity and lineage, Screen and Selection Run status, frozen public identities, aggregate metrics, opaque evidence references, budget settlement, and used/reserved/remaining counters. Candidate rows expose identity, lineage, Artifact reference and hash, budget effect, and revision transition without Candidate Prompt content. Screen, Selection, and recovery rows correlate the durable Evaluation Run with Candidate, scope, profile, attempt, process-local Harness Job, status, relevant reservation values, evaluator route, and revision transition. Dedicated rows do not add Selection inputs, expected outputs, evaluator prompts, per-call outputs, worker diagnostics, or filesystem paths; the shared Tool inspector may still show original model-submitted arguments retained in the Session log.

The shipped Web bundle loads this plugin as a dormant renderer. A composition with no matching Tool or command events has no additional visible UI. No Host Remote, API Proxy method, UI Slot, or session-format change is introduced because existing Tool and command records plus the domain-owned `prompt-optimization/evaluation-job` event contain the required replay facts.

The development entry `pnpm run demo:prompt-optimizer:web` starts the shipped Web application with an isolated Harness home and installs `Prompt 自优化（实验）` only in that home. The existing Agent Preset selector permits selection while the Session is blank and shows the selected Preset as read-only after the Session starts. The overlay disables the Goal Round Driver because protected evaluation, promotion, completion, and autonomous continuation protocols are absent. The ordinary product preset roster does not include this experimental composition.

The real Web composition test uses the actual Agent Preset Loader, command registry, Prompt Optimization Local Provider, Python Kernel, SQLite store, Artifact Store, Session log, and browser bundle. It verifies Preset selection and locking, Controller attachment, Screen and Selection rows, private Selection-data and protected-canary exclusion, and reload reconstruction without another mutation. Component tests separately pin Observation v4 Evaluation and multi-resource reservation rendering plus Screen, Selection, and recovery Run/Job summaries.

## Alternatives considered

**Add a Prompt Optimization dashboard and Host query API.** Rejected because the current domain lacks stable cross-Study discovery and complete Gate, promotion, and certificate read models. A dashboard would either expose an incomplete workflow or require speculative APIs that the autonomous loop does not yet use.

**Let the browser call the Prompt Optimization Service or SQLite directly.** Rejected because the Kernel owns Study facts and human commands own Controller mutations. A browser write or storage read path would duplicate authority, bypass the exact-live-Agent and Goal checks, and make refresh capable of changing research state.

**Represent Prompt Optimization as a mutable Web mode flag.** Rejected because the capability set is an Agent Preset composition, not presentation state. Reusing preset selection preserves one composition authority and the existing rule that a started Session cannot switch its runtime capabilities.

**Publish the experimental Preset in the product roster.** Rejected because Screen and non-protected Selection evidence do not provide protected evaluation, promotion, autonomous continuation, or completion certificates. A product entry would imply a complete autonomous optimizer that is not present.

**Add dedicated Session Events for every card.** Rejected because ordinary Tool and command events already persist their displayed facts. The Evaluation Job event exists for durable Run-to-process correlation, not to duplicate Tool presentation payloads.

## Consequences

Users can select the experimental Prompt Optimization composition before creating work in a new Session and inspect Controller acquisition, blind observations, revision transitions, hypothesis and Candidate commits, Evaluation Run and Job correlation, aggregate evidence, budget reservation and settlement, allowed actions, and protected-data exclusions in the normal conversation flow. Refresh retains the presentation because the Session log remains its only input.

The presentation plugin adds no model tokens, prompt sections, Tool schemas, or KV-cache changes. It grants no mutation authority: `/prompt-optimizer` remains a human command, research writes remain Kernel-checked model Tool calls, and the browser never becomes a Study controller.

The Web experience remains deliberately narrow. It has no Study discovery page, Candidate comparison workspace, direct Job controls, Gate decision, promotion action, completion certificate view, or governance dashboard. Those interfaces require the corresponding autonomous-loop protocols and stable read models first. A final product demo GIF still requires a real-model run from the exact reviewed revision.
