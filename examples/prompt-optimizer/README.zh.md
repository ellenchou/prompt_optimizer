# Prompt Optimizer Controller 所有的 Selection Evaluation 示例

[English](README.md) | 中文

该开发组合是最小的 Harness 原生 Prompt Optimization 闭环，包含人工拥有的 Controller Lease、一次由模型选择的 Hypothesis Ledger 写入、一个持久化 Candidate、一次静态 Screen 和一次配对 Selection Evaluation：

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

Controller 命令在模型历史之外运行。Provider 从 exact live Agent 派生 Session 与 Goal identity，模型只能看到调用方相对的 `owned`、`unbound` 或 `held_by_other` 状态及 active Lease generation。Fork 默认只读，必须由人类显式 transfer 后才能写入；使用相同 Session 与 Goal identity 重建运行时会保留所有权。

可信 seed 包含一个 protected canary 和两个私有 Selection 输入。无密钥 e2e 与 snapshot 测试证明，这些值都不会进入 Tool／Session 证据或模型最终回复。测试会在进程退出后查询 SQLite，验证 schema version 7、revision 4 至 10、Candidate lineage、两个 Evaluation Run、Selection 的三类资源 reservation 与 settlement、私有调用结果持久化，以及五个内容寻址 Artifact；还会独立读取每个 Artifact object 并验证 SHA-256，而不是信任模型的最终声明。

在仓库根目录运行确定性 headless 示例：

```sh
pnpm run demo:prompt-optimizer
```

## Web demo

开发用 Web 入口复用已发布的 Web 应用、Session 流程、Agent Preset 选择器、Tool Job UI 和 Prompt Optimization 回放行，同时把自身 Preset 与状态保存在隔离的 Harness home 中。先构建浏览器产物，再从仓库根目录启动：

```sh
pnpm run build
pnpm run demo:prompt-optimizer:web
```

打开 `http://127.0.0.1:3082`，创建新 Session，并在 Session 仍为空时选择 `Prompt 自优化（实验）`。随后使用 `/goal <objective>` 创建 Goal，用 `/prompt-optimizer attach segmentation-v1` 取得 Study 控制权，再要求 Agent 观察、提交一个可证伪假设、物化一个 Candidate、运行并收集一次 `static-v1` Screen、重新观测、运行并收集一次 `selection-v1` Evaluation，最后重新观测 revision 10。Session 开始后，已选择的 Preset 变为只读。

会话会展示专属观测、假设、Candidate、Screen、Selection、recovery 和人工 Controller 命令行。观测行展示 checkpoint 与 Candidate identity、持久化 Evaluation 状态、聚合证据和硬预算 reservation。Evaluation 行关联持久化 Run 与进程内 Harness Job；Selection 行还展示冻结的 manifest 与 evaluator identity。刷新页面会从 Session 日志重建这些行，不会重复提交修改。浏览器不会直接读取 SQLite 或 Artifact Store，也不会收到私有 Selection 输入或逐调用输出。普通 `dsh web` 的 Preset 清单不包含实验 Prompt Optimizer Preset；`demo:prompt-optimizer:web` 只会把它复制到 Demo 隔离的 `tmp/prompt-optimizer-web/` home。

运行无密钥真实入口 smoke 与模型可见 snapshot：

```sh
pnpm exec vitest run --config vitest.e2e.config.ts examples/prompt-optimizer/tests/keyless-smoke.e2e.ts
pnpm exec vitest run --config vitest.snapshot.config.ts examples/prompt-optimizer/tests/hypothesis.snapshot.ts
```

`tests/real-model.e2e.ts` 使用相同的 command → Tool → Service → subprocess → SQLite、Artifact、LLM 与 Harness Job 路径，从外部检查持久化状态，并在没有 `DEEPSEEK_API_KEY` 时自行跳过。测试默认使用 `real-model.cordis.yml`；也可以把 `DSH_PROMPT_OPTIMIZER_REAL_CONFIG` 设为绝对路径或仓库相对路径，指向被 Git 忽略的本地 overlay，在不提交部署配置的前提下选择自定义 Provider 路由、协议、端点和模型；测试仍以 `DEEPSEEK_API_KEY` 判断凭证是否可用。

Headless 组合包含 Goal service，但省略 Goal Round Driver，防止确定性 adapter 自动触发 continuation。它还不包含 bash、文件系统、Web tool、workflow 或 subagent。Web overlay 同样禁用 Goal Round Driver，并且只增加展示能力。两个入口都是开发与验证基础设施，不是已发布的可写 agent preset。`study.seed.json` 是可信部署 fixture，不是模型输入。

## 已知限制

- 内置 Agent 与 evaluator 输出是确定性测试基础设施，不用于衡量真实研究模型或优化后 Prompt 的质量。
- `selection-v1` 使用可信非 protected 数据；protected evaluation、Gate、晋级、完成证书和自主多轮 continuation 尚未实现。
- Controller transfer 是立即执行的人工命令，没有独立确认流程。
- 如果不从仓库根目录运行示例，需要提供绝对路径的 `DSH_PROMPT_OPTIMIZER_KERNEL_ROOT` 和 `DSH_PROMPT_OPTIMIZER_SEED_FILE` 值。
