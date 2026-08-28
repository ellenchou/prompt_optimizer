# Agent Note: Harness-native autonomous prompt optimizer

Status: proposed

English | [中文](2026-08-20-harness-native-autonomous-prompt-optimizer.zh.md)

## Problem

Prompt optimization needs an agent that can choose research targets, hypotheses, experiments, and budget allocation across multiple rounds without gaining authority over metrics, protected data, hard budgets, or promotion. Keeping model decisions inside a fixed workflow provides local choices but does not provide a durable autonomous research loop.

The project also needs one self-contained repository. Runtime imports, shared artifacts, or symlinks to the earlier prompt-optimization repository would make builds and experiments depend on undeclared external state.

## Proposal

Build Prompt Optimizer in this repository on the included DeepSeek Harness source baseline. A dedicated Harness agent owns research decisions, while a deterministic optimization kernel owns durable study state, action validation, data isolation, hard budgets, evaluation, and promotion certificates.

Each model-facing command performs at most one strategic action. New candidate, evaluation, evidence, budget, or revision facts return control to the Harness agent, which observes the new state and selects the next action. The kernel publishes the allowed actions and rejects invalid choices but does not choose among valid research directions except for mandatory safety and terminal transitions.

Experiment workers may retain deterministic submission, polling, alignment, metric, and atomic-write steps within one job. They do not chain hypothesis formation, candidate generation, screening, selection evaluation, continuation, or promotion evaluation into a complete optimization workflow. Existing graph nodes may become operators; the earlier runner, routing, and strategic edges do not become the Harness control plane.

Add the capability through Cordis Service Definition, Service Provider, Consumer, policy, preset, and opt-in bundle packages rather than changing the core agent loop. The Service, Provider, Consumers, terminal policies, and autonomous development composition are implemented; this proposal remains active for a supported product preset and opt-in Bundle with explicit defaults and lifecycle policy. The detailed architecture, staged implementation, and acceptance checks live in [ADR-0001](../../../../ADR/0001-harness-native-autonomous-prompt-optimization.md#strategic-routing-ownership).

## Repository ownership

All production source, configuration, prompts, schemas, migrations, fixtures, and artifacts belong to this repository. The earlier prompt-optimization repository may inform the design but is not a runtime dependency. `origin` is the Prompt Optimizer repository and `upstream` tracks DeepSeek Harness for deliberate source synchronization.

## Alternatives considered

**Extend the fixed Python workflow.** This preserves the existing topology but does not give an agent durable authority over multi-experiment research decisions.

**Let the agent start a complete graph run.** This gives the model launch authority while the graph still owns every strategic edge after launch, so it remains a workflow rather than an autonomous research loop.

**Call the earlier repository from Harness.** This reduces initial implementation work but creates undeclared path, environment, and artifact dependencies, so the result is not independently buildable.

**Give the agent direct evaluation and promotion authority.** This maximizes apparent autonomy but cannot enforce protected-data isolation, repeatable metrics, hard budgets, or monotonic promotion.

**Modify the core agent loop.** Harness already exposes Goal, Job, Tool, Policy, Approval, Session Event, and preset extension points, so a loop change would add unnecessary blast radius.

## Acceptance criteria

1. The agent independently chooses hypotheses, experiments, continuation, domain switching, budget allocation, and promotion requests.
2. Deterministic code exclusively owns metrics, data isolation, candidate persistence, protected evaluation, hard budgets, and promotion decisions.
3. Study state survives Harness process and job loss without repeating committed work or budget charges.
4. Model-visible events and tool results contain no protected examples or protected file paths.
5. The repository builds, tests, and runs without the earlier prompt-optimization repository being present.
6. No symlink, import path, configuration, or artifact path points to the earlier prompt-optimization repository.
7. The capability composes through plugins without modifying the core agent loop.
8. Every action that produces new research evidence returns control to the agent before another strategic action begins.
9. No tool or experiment specification can encode a complete optimization round, graph node sequence, automatic continuation, or automatic promotion request.
10. A supported product preset and opt-in Bundle expose the governed capability with documented defaults, upgrade behavior, and operational ownership.

## Risks

The repository carries the cost of owning a deterministic optimization kernel instead of reusing the earlier repository at runtime. Atomic strategic actions increase agent turns, session events, and recovery points compared with a complete graph run. Maintaining a DeepSeek Harness source baseline also requires deliberate upstream synchronization and conflict review. A policy or observation-redaction defect could expose protected evidence to the model, so staged observe-only, shadow, bounded-control, and autonomous modes are required before unattended use.
