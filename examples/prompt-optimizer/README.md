# Prompt Optimizer hypothesis example

English | [中文](README.zh.md)

This development composition is the smallest Harness-native Prompt Optimization loop with one atomic ledger write:

```text
human task -> scripted model -> prompt_optimization_observe
           -> ctx.promptOptimization -> local Python/SQLite kernel
           -> prompt_optimization_hypothesis -> updated revision
           -> prompt_optimization_observe -> Session JSONL evidence
```

The trusted seed contains a protected canary, `TOP_SECRET_PROTECTED_SAMPLE`. The keyless e2e and snapshot tests prove that the canary reaches neither tool/session evidence nor the final model response. They also query SQLite after process exit to verify schema version 2, revision 4, the new hypothesis row, and its canonical mutation-action record instead of trusting the model's final claim.

From the repository root, run the deterministic demo:

```sh
pnpm run demo:prompt-optimizer
```

Run the keyless entry-path smoke and model-visible snapshot with:

```sh
pnpm exec vitest run --config vitest.e2e.config.ts examples/prompt-optimizer/tests/keyless-smoke.e2e.ts
pnpm exec vitest run --config vitest.snapshot.config.ts examples/prompt-optimizer/tests/hypothesis.snapshot.ts
```

`tests/real-model.e2e.ts` uses the same Tool -> Service -> subprocess -> SQLite path, checks the database externally, and self-skips unless `DEEPSEEK_API_KEY` is available.

The composition omits bash, filesystem, Web, workflows, subagents, jobs, goals, experiment execution, candidates, budget writes, promotion, and Controller Lease. It is development and verification infrastructure, not a shipped writable agent preset. `study.seed.json` is a trusted deployment fixture, not model input.

## Known limitations

- The bundled model is deterministic test infrastructure, not a quality benchmark for a real research model.
- Running the demo from a directory other than the repository root requires absolute `DSH_PROMPT_OPTIMIZER_KERNEL_ROOT` and `DSH_PROMPT_OPTIMIZER_SEED_FILE` values.
