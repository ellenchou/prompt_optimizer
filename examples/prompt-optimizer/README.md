# Prompt Optimizer Controller-owned Selection Evaluation example

English | [中文](README.zh.md)

This development composition is the smallest Harness-native Prompt Optimization loop with a human-owned Controller Lease, one model-selected Hypothesis Ledger write, one durable Candidate, one static Screen, and one paired Selection Evaluation:

```text
human task -> create active Harness Goal
           -> /prompt-optimizer attach -> Study revision 3 to 4
           -> prompt_optimization_observe
           -> prompt_optimization_hypothesis -> revision 4 to 5
           -> prompt_optimization_observe
           -> prompt_optimization_experiment(materialize_candidate) -> revision 5 to 6
           -> prompt_optimization_observe
           -> prompt_optimization_experiment(screen_candidate) -> reserve episode + Harness Job, revision 6 to 7
           -> job_output(wait once) -> structural evidence + budget commit, revision 7 to 8
           -> prompt_optimization_observe
           -> prompt_optimization_experiment(evaluate_candidate) -> reserve episode/model calls/samples + Harness Job, revision 8 to 9
           -> job_output(wait once) -> paired aggregate Selection evidence + budget commits, revision 9 to 10
           -> prompt_optimization_observe -> Session JSONL evidence
```

The Controller command runs outside model history. The Provider derives Session and Goal identity from the exact live Agent, and the model receives only caller-relative `owned`, `unbound`, or `held_by_other` status plus the active Lease generation. A fork is read-only until a human explicitly transfers control; rebuilding the same Session and Goal identities retains ownership.

The trusted seed contains a protected canary and two private Selection inputs. The keyless e2e and snapshot tests prove that none of those values reaches Tool/Session evidence or the final model response. They query SQLite after process exit to verify schema version 7, revisions 4 through 10, Candidate lineage, both Evaluation Runs, three-resource Selection reservation and settlement, private call-result persistence, and five content-addressed Artifacts. They also read every Artifact object independently and verify its SHA-256 instead of trusting the model's final claim.

From the repository root, run the deterministic headless demo:

```sh
pnpm run demo:prompt-optimizer
```

## Web demo

The development Web entry reuses the shipped Web application, Session flow, Agent Preset selector, Tool Job UI, and Prompt Optimization replay rows while keeping its preset and state in an isolated Harness home. Build the browser assets, then start it from the repository root:

```sh
pnpm run build
pnpm run demo:prompt-optimizer:web
```

Open `http://127.0.0.1:3082`, create a new Session, and select `Prompt 自优化（实验）` while the Session is still blank. Then create a Goal with `/goal <objective>`, acquire the Study with `/prompt-optimizer attach segmentation-v1`, and ask the agent to observe, submit one falsifiable hypothesis, materialize one Candidate, run and collect one `static-v1` Screen, re-observe, run and collect one `selection-v1` Evaluation, and re-observe revision 10. Once the Session has started, its selected Preset is read-only.

The conversation renders dedicated observation, hypothesis, Candidate, Screen, Selection, recovery, and human Controller command rows. Observation rows show the checkpoint and Candidate identities, durable Evaluation state, aggregate evidence, and hard-budget reservations. Evaluation rows correlate the durable Run with its process-local Harness Job; Selection rows additionally show the frozen manifest and evaluator identities. Refresh rebuilds those rows from the Session log without repeating a mutation. The browser never reads SQLite or the Artifact Store directly and never receives private Selection inputs or per-call outputs. The ordinary `dsh web` preset roster does not include the experimental Prompt Optimizer Preset; `demo:prompt-optimizer:web` copies it only into the demo's isolated `tmp/prompt-optimizer-web/` home.

Run the keyless real-entry smoke and model-visible snapshot with:

```sh
pnpm exec vitest run --config vitest.e2e.config.ts examples/prompt-optimizer/tests/keyless-smoke.e2e.ts
pnpm exec vitest run --config vitest.snapshot.config.ts examples/prompt-optimizer/tests/hypothesis.snapshot.ts
```

`tests/real-model.e2e.ts` uses the same command → Tool → Service → subprocess → SQLite, Artifact, LLM, and Harness Job path, checks durable state externally, and self-skips unless `DEEPSEEK_API_KEY` is available. By default it uses `real-model.cordis.yml`. Set `DSH_PROMPT_OPTIMIZER_REAL_CONFIG` to an absolute or repository-relative path for a gitignored local overlay that selects a custom provider route, protocol, endpoint, and model without committing deployment configuration; the test still uses `DEEPSEEK_API_KEY` as its credential-availability signal.

The headless composition includes the Goal service but omits the Goal Round Driver so the deterministic adapter cannot trigger an automatic continuation. It also omits bash, filesystem, Web tools, workflows, and subagents. The Web overlay disables the Goal Round Driver and adds presentation only. Both entries are development and verification infrastructure, not a shipped writable agent preset. `study.seed.json` is a trusted deployment fixture, not model input.

## Known limitations

- The bundled Agent and evaluator outputs are deterministic test infrastructure, not quality benchmarks for a real research model or optimized Prompt.
- `selection-v1` uses trusted non-protected data; protected evaluation, Gate, promotion, completion certificates, and autonomous multi-round continuation are absent.
- Controller transfer is an immediate human command without a separate confirmation workflow.
- If the demo runs outside the repository root, provide absolute `DSH_PROMPT_OPTIMIZER_KERNEL_ROOT` and `DSH_PROMPT_OPTIMIZER_SEED_FILE` values.
