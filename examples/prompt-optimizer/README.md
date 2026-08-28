# Prompt Optimizer autonomous governed example

English | [中文](README.zh.md)

This development composition exercises Harness-native autonomous Prompt Optimization with a human-owned Controller Lease, sequential Goal Rounds, model-selected atomic research actions, a bounded two-Candidate evidence funnel, a human-approved protected Gate, and Certificate-backed completion:

```text
human creates Goal -> Goal Round admission defers while Study is unbound
                   -> /prompt-optimizer attach -> Study revision 3 to 4
                   -> autonomy policy wakes the Goal Round Driver
                   -> observe -> choose one atomic research action -> return control
                   -> later Goal Rounds continue hypothesis, Episode, Candidate,
                      Screen, Top-K, opt_val, Pareto, dev, and Gate decisions
                   -> live Evaluation Job -> defer without polling
                   -> Evaluation settlement -> wake -> collect job_output -> observe
                   -> protected Gate -> one-shot human approval
                   -> promotion at revision 22 or Kernel-proven budget exhaustion
                   -> observe public Completion Certificate
                   -> get_goal -> update_goal complete -> Certificate revalidation
```

The deterministic success fixture proposes one falsifiable Hypothesis, opens one limit-two Episode, materializes two Candidate Prompt Artifacts, runs two `opt-train-screen-v1` Jobs, commits Top-K, runs K=3 `selection-v1` for both shortlisted Candidates, selects one Pareto finalist, runs K=3 `dev-v1`, and requests one K=3 protected Gate. Each committed mutation ends the current research decision, and the next Goal Round begins from a fresh Kernel observation. The success path advances Study revision 3 through attach and the complete funnel to revision 22, then completes the bound Harness Goal without adding another Study revision.

An unsuccessful settled Episode requires one evidence-grounded `continue`, `reframe_hypothesis`, `switch_domain`, or `mark_exhausted` directive. Non-terminal directives do not execute their recommendation; a later Goal Round observes the new revision and chooses a separate action. `mark_exhausted` succeeds only when every other Episode is terminal and the Kernel proves that the minimum complete two-Candidate funnel no longer fits the remaining hard budgets. The same transaction moves the Study to `exhausted` and issues a public exhaustion Certificate. If another complete funnel still fits, the Kernel rejects exhaustion.

The Controller command and Gate approval remain human-controlled. The Provider derives Session and Goal identity from the exact live Agent, and the model receives only caller-relative `owned`, `unbound`, or `held_by_other` status plus the active Lease generation. A fork is read-only until a human explicitly transfers control; rebuilding the same Session and Goal identities retains ownership. Gate rejection occurs before the tool body and therefore before any Kernel reservation, and the autonomy policy blocks an automatic retry for that exact Goal revision until a human edits or resumes the Goal.

The trusted autonomous seed contains input-disjoint opt_train, opt_val, dev, and protected manifests plus protected canaries. Bootstrap and Workspace import reject cross-split input reuse without echoing input text. The keyless composition registers the evaluator registry and configures `online_evaluator` as authoritative so the deterministic model fixture can exercise the complete funnel. The Web and default real-model compositions configure `online_evaluator` as advisory and `glm_oss_evaluator` as authoritative; the Web replay test explicitly selects online authoritative execution. The keyless e2e and snapshot tests prove that raw samples, expected outputs, per-call outputs, protected metrics, private evidence, source handles, Host paths, and exhaustion requirement rows do not reach ordinary Tool results, Session-visible output, or the final model response. They query SQLite after process exit to verify schema version 18, sequential Goal Rounds, revisions 4 through 22, Episode and Candidate lineage, Screen and Pareto rankings, six Evaluation Runs, frozen evaluator metadata, opt_val causal evidence, dev eligibility, protected Gate decision, atomic promotion, Completion Certificate, multi-resource reservation and settlement, private call-result persistence, and content-addressed Artifacts. Every Artifact object is read independently and checked against its SHA-256.

From the repository root, run the deterministic headless demo:

```sh
pnpm run demo:prompt-optimizer
```

## Web demo

The development Web entry reuses the shipped Web application, Session flow, Agent Preset selector, approval UI, Tool Job UI, and Prompt Optimization replay rows while keeping its preset and state in an isolated Harness home. Build the browser assets, then start it from the repository root:

```sh
pnpm run build
pnpm run demo:prompt-optimizer:web
```

Before authoritative evaluations, configure `GLM_TOKEN`, `JDCLOUD_AK`, `JDCLOUD_SK`, and `GLM_BUCKET` in the credential source used by the Web process. `demo:prompt-optimizer:web` stores the private GLM ledger under `tmp/prompt-optimizer-web/state/`; `DSH_PROMPT_OPTIMIZER_GLM_LEDGER_PATH` may override that path. Open `http://127.0.0.1:3082`, connect a Workspace, create a new Session, and select `Prompt 自优化（实验）` while the Session is still blank. The import Dock then accepts a new Study id and one Workspace `.jsonl` file for each `opt_train`, `opt_val`, `dev`, and `protected` split through the shared `@` menu. Preview the split counts, validation issues, overlap summary, content hashes, and minimum budget before committing; a successful import creates revision 1 and locks the Dock. The expected JSONL record is `{"text":"...","gold_seg":["..."]}` or `{"text":"...","gold_seg":"part/part"}`; optional `id` is retained as source identity.

To run the bundled deterministic Study instead, create the optimization Goal with `/goal <objective>`, then acquire `segmentation-v1` with `/prompt-optimizer attach segmentation-v1`. The attach event wakes deferred Goal Round admission. The Agent then observes and chooses one atomic action per research decision; the driver continues later rounds automatically, waits without polling while an Evaluation Job is live, and asks only for the protected Gate approval. The selected Preset becomes read-only after the Session starts.

The conversation renders a durable redacted dataset-import row plus dedicated observation, hypothesis, Episode, Candidate, Screen, Top-K, Selection, Pareto, dev, directive, Gate, recovery, and human Controller command rows. Observation and directive rows also render a public exhaustion Certificate's reason codes, insufficient budget names, and audit hashes without internal requirement amounts. Refresh rebuilds the rows from the Session log without repeating a mutation. The browser never reads SQLite or the Artifact Store directly and never receives opaque source handles, source fingerprints, absolute paths, raw imported records, trusted samples, expected outputs, per-call outputs, protected metrics or evidence, or thresholds. The Host-plane Prompt Optimization Provider serves both browser import Remotes and preset-selected Consumers. The ordinary `dsh web` preset roster does not include the experimental Prompt Optimizer Preset; `demo:prompt-optimizer:web` copies it only into the demo's isolated `tmp/prompt-optimizer-web/` home.

Run the keyless real-entry smoke and model-visible snapshot with:

```sh
pnpm exec vitest run --config vitest.e2e.config.ts examples/prompt-optimizer/tests/keyless-smoke.e2e.ts
pnpm exec vitest run --config vitest.snapshot.config.ts examples/prompt-optimizer/tests/hypothesis.snapshot.ts
```

`tests/real-model.e2e.ts` uses the same command → Goal Round → Tool → approval → Service → subprocess → SQLite, Artifact, LLM, and Harness Job path, checks durable state externally, and self-skips unless the model credential and the default composition's four GLM/OSS credentials are available. By default it uses `real-model.cordis.yml`. Set `DSH_PROMPT_OPTIMIZER_REAL_CONFIG` to an absolute or repository-relative path for a gitignored local overlay that selects a custom provider route, protocol, endpoint, and model without committing deployment configuration. The test accepts only states proved by persisted Screen, Pareto, dev, protected, directive, promotion, Certificate, and Goal records rather than trusting the model's final message.

The headless and Web compositions include the Goal Round Driver and Prompt Optimization autonomy policy but omit bash, filesystem, Web tools, workflows, and subagents. They are development and verification infrastructure, not a shipped writable product preset or Bundle. `autonomous-study.seed.json` is a trusted deployment fixture, not model input.

## Known limitations

- The bundled keyless Agent and authoritative online evaluator outputs are deterministic test infrastructure, not quality benchmarks for a real research model or optimized Prompt.
- GLM Batch submission has an unavoidable ambiguity window between remote acceptance and durable batch-id commit; `EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS` requires operator reconciliation and never triggers automatic resubmission.
- The autonomy policy controls one configured Study per plugin instance.
- Controller transfer is an immediate human command without a separate confirmation workflow.
- The example has no product-level preset lifecycle, upgrade policy, cross-Study dashboard, or browser-side research mutations.
- If the demo runs outside the repository root, provide absolute `DSH_PROMPT_OPTIMIZER_KERNEL_ROOT` and `DSH_PROMPT_OPTIMIZER_SEED_FILE` values.
