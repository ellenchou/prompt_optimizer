# Agent Note: Prompt Optimization governance hardening

Status: implemented

English | [中文](2026-08-26-prompt-optimization-governance-hardening.zh.md)

## Problem

The evidence-grade optimization funnel relied on several invariants that were either unenforced or enforced at the wrong scope. A historical protected veto could invalidate a later successful promotion Certificate, trusted seed data could reuse an input across evaluation splits, and an unsuccessful Episode did not prevent its source Hypothesis from being reopened or rewritten before a continuation directive existed. The Goal completion policy also converted caller cancellation into a certificate denial, while paired evaluator sampling could inherit mutable provider defaults without a durable reconstruction record.

## Decision

Completion Certificate validation follows the protected Evaluation Run referenced by the persisted promotion. Earlier Gate decisions remain immutable audit history, but an earlier veto does not invalidate the later passing Gate that produced the promotion and Certificate.

Trusted bootstrap requires input text to be disjoint across Screen, Selection, dev, and protected manifests. The Kernel compares canonical input bytes before creating the Study and reports only the conflicting split names, sample identity, and SHA-256 so protected text cannot enter diagnostics. Duplicate input inside one split remains valid because the isolation rule separates evaluation roles rather than deduplicating a manifest.

An unsuccessful settled Episode creates a mandatory continuation point for its source Hypothesis. Until one directive is committed for that Episode, the Kernel rejects another Episode for the same Hypothesis and rejects revising or retiring that Hypothesis with `CONTINUATION_DIRECTIVE_REQUIRED`. Work attached to another Hypothesis remains independent. A directive records only the next strategy; the Agent must observe again and submit the next atomic action itself.

The completion policy distinguishes caller cancellation from Provider failure. An already-aborted caller signal delegates to the ordinary Tool Runtime cancellation path, preserving `ABORTED_BEFORE_DISPATCH`; a Provider-originated cancellation without a caller abort remains a fail-closed completion denial. The policy is loaded through the real Cordis loader in its negative composition test, proving that a missing Certificate prevents the Goal Tool body from running.

The online evaluator Provider accepts an optional deployment-owned `temperature` between 0 and 2. When configured, it resolves and binds that value with the evaluator route, returns it as part of the non-secret execution identity, persists it in SQLite schema version 18, preserves it across recovery, uses it for every paired LLM request, and records it in the private-data-safe Session reconstruction event. When omitted, no temperature is sent and the LLM provider default remains authoritative. Model tools cannot supply or override this setting. The later [evaluator authority decision](../architecture/2026-08-27-evaluator-authority-and-durable-routing.md) owns backend selection and recovery routing.

## Verification

Python tests cover every cross-split pair, redacted overlap diagnostics, the directive fence and unrelated-Hypothesis independence, historical-veto then successful-promotion certification, schema version 18, invalid evaluator temperature, and evaluator identity persistence through work and recovery. TypeScript tests cover the corrected closed-Screen invariant, completion parameter validation and cancellation behavior, real Loader denial before Goal mutation, online evaluator temperature bounds, request/action binding, LLM dispatch, Session reconstruction, catalog membership, and K=3 UI fixtures.

The keyless Prompt Optimization integration path exercises the real Python subprocess through the authoritative online evaluator. Repository gates validate generated catalogs, bilingual documentation, snapshots, type safety, lint, package hygiene, and coverage; the credentialed scenario validates the same assembled path against the configured real provider.

## Alternatives considered

**Reject any Study that contains a historical veto.** Rejected because Gate decisions are append-only history. The successful promotion identifies the authoritative passing run, so unrelated earlier outcomes must not invalidate its Certificate.

**Allow the Agent to continue and add a directive later.** Rejected because the next mutation could erase the causal decision point or mix evidence from two strategies. The fence keeps strategic routing explicit without blocking independent Hypotheses.

**Read temperature from the Agent request or current provider defaults on every attempt.** Rejected because model-controlled or restart-dependent sampling would make recovered evaluations non-reconstructable. Deployment configuration is optional so providers that reject temperature retain their native default.

**Translate caller cancellation into a domain denial.** Rejected because cancellation belongs to the Tool Runtime lifecycle and must remain distinguishable from failed Certificate authorization.

## Consequences

Successful promotion can follow earlier rejected research without weakening audit history, and evaluation evidence cannot be contaminated by cross-split input reuse. Failed Episodes require an explicit causal continuation decision before the same Hypothesis changes. Recovered online evaluations replay the exact configured sampling value when one exists, while deployments can omit it for model compatibility. The stricter rules require pre-release databases to be rebuilt at schema version 18 and may reject seeds or flows that previously passed despite ambiguous governance.

The later [autonomous continuation and exhaustion decision](../architecture/2026-08-27-autonomous-multi-round-exhaustion-certificate.md) adds both terminal proof and Goal Round scheduling while preserving the rule that every strategic mutation returns control to the Agent.
