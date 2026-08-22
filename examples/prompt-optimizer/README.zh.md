# Prompt Optimizer 假设示例

[English](README.md) | 中文

该开发组合是最小的 Harness 原生 Prompt Optimization 原子账本写入闭环：

```text
human task -> scripted model -> prompt_optimization_observe
           -> ctx.promptOptimization -> local Python/SQLite kernel
           -> prompt_optimization_hypothesis -> updated revision
           -> prompt_optimization_observe -> Session JSONL evidence
```

可信 seed 包含一个 protected canary：`TOP_SECRET_PROTECTED_SAMPLE`。无密钥 e2e 与 snapshot 测试证明，该 canary 既不会进入工具／Session 证据，也不会进入模型最终回复。它们还会在进程退出后查询 SQLite，验证 schema 版本 2、revision 4、新假设行及其 canonical 修改动作记录，而不是信任模型的最终声明。

在仓库根目录运行确定性示例：

```sh
pnpm run demo:prompt-optimizer
```

运行无密钥真实入口 smoke 与模型可见 snapshot：

```sh
pnpm exec vitest run --config vitest.e2e.config.ts examples/prompt-optimizer/tests/keyless-smoke.e2e.ts
pnpm exec vitest run --config vitest.snapshot.config.ts examples/prompt-optimizer/tests/hypothesis.snapshot.ts
```

`tests/real-model.e2e.ts` 使用相同的 Tool -> Service -> subprocess -> SQLite 路径，从外部检查数据库，并在没有 `DEEPSEEK_API_KEY` 时自行跳过。

该组合不包含 bash、文件系统、Web、workflow、subagent、Job、Goal、实验执行、Candidate、预算写入、晋级或 Controller Lease。它是开发与验证基础设施，不是已发布的可写 agent preset。`study.seed.json` 是可信部署 fixture，不是模型输入。

## 已知限制

- 内置模型是确定性测试基础设施，不用于衡量真实研究模型的质量。
- 如果不从仓库根目录运行示例，需要提供绝对路径的 `DSH_PROMPT_OPTIMIZER_KERNEL_ROOT` 和 `DSH_PROMPT_OPTIMIZER_SEED_FILE`。
