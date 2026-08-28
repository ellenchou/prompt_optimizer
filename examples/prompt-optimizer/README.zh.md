# Prompt Optimizer 自主受治理示例

[English](README.md) | 中文

该开发组合会执行 Harness 原生自主 Prompt Optimization，包含人工拥有的 Controller Lease、连续 Goal Round、模型选择的原子研究动作、有界双 Candidate 证据漏斗、经人工批准的 protected Gate，以及 Certificate 支持的完成流程：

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

确定性成功 fixture 会提出一个可证伪 Hypothesis、打开一个 limit 为 2 的 Episode、物化两个 Candidate Prompt Artifact、运行两个 `opt-train-screen-v1` Job、提交 Top-K、为两个 shortlisted Candidate 运行 K=3 `selection-v1`、选择一个 Pareto finalist、运行 K=3 `dev-v1`，并请求一个 K=3 protected Gate。每项已提交 mutation 都会结束当前研究决策，下一 Goal Round 从新的 Kernel observation 开始。成功路径会让 Study 从 revision 3 经过 attach 与完整漏斗推进到 revision 22，再完成绑定 Harness Goal，而不会额外增加 Study revision。

未成功且已结算的 Episode 要求提交一个基于 evidence 的 `continue`、`reframe_hypothesis`、`switch_domain` 或 `mark_exhausted` directive。非终态 directive 不会执行其推荐动作；后续 Goal Round 会观察新 revision，并选择一项独立动作。`mark_exhausted` 只有在其他 Episode 全部终态，且 Kernel 证明最小完整双 Candidate 漏斗无法获得剩余硬预算时才会成功。同一 transaction 会把 Study 转为 `exhausted` 并签发公开 exhaustion Certificate。如果仍能执行另一个完整漏斗，Kernel 会拒绝耗尽请求。

Controller 命令与 Gate 审批仍由人类控制。Provider 从 exact live Agent 派生 Session 与 Goal identity，模型只能看到调用方相对的 `owned`、`unbound` 或 `held_by_other` 状态及 active Lease generation。Fork 默认只读，必须由人类显式 transfer 后才能写入；使用相同 Session 与 Goal identity 重建运行时会保留所有权。Gate 拒绝发生在工具主体之前，因此也早于任何 Kernel reservation；autonomy policy 会阻止该准确 Goal revision 自动重试，直到人类编辑或 resume Goal。

可信 autonomous seed 包含输入互斥的 opt_train、opt_val、dev 与 protected manifest，以及 protected canary。Bootstrap 与 Workspace 导入都会拒绝跨 split 输入复用，并且不回显输入文本。无密钥组合会注册 evaluator registry，并把 `online_evaluator` 配置为 authoritative，使确定性模型 fixture 能够执行完整漏斗。Web 与默认真实模型组合把 `online_evaluator` 配置为 advisory，并把 `glm_oss_evaluator` 配置为 authoritative；Web replay 测试会显式选择 online authoritative execution。无密钥 e2e 与 snapshot 测试证明，原始样本、期望输出、逐调用输出、protected 指标、私有 evidence、source handle、Host 路径和 exhaustion requirement 记录都不会进入普通 Tool result、Session 可见输出或模型最终回复。测试会在进程退出后查询 SQLite，验证 schema version 18、连续 Goal Round、revision 4 至 22、Episode 与 Candidate lineage、Screen 与 Pareto ranking、六个 Evaluation Run、冻结 evaluator metadata、opt_val causal evidence、dev eligibility、protected Gate decision、原子 promotion、Completion Certificate、多资源 reservation 与 settlement、私有调用结果持久化和内容寻址 Artifact。每个 Artifact object 都会独立读取并校验 SHA-256。

在仓库根目录运行确定性 headless 示例：

```sh
pnpm run demo:prompt-optimizer
```

## Web demo

开发用 Web 入口复用已发布的 Web 应用、Session 流程、Agent Preset 选择器、approval UI、Tool Job UI 和 Prompt Optimization 回放行，同时把自身 Preset 与状态保存在隔离的 Harness home 中。先构建浏览器产物，再从仓库根目录启动：

```sh
pnpm run build
pnpm run demo:prompt-optimizer:web
```

执行 authoritative evaluation 前，需要在 Web 进程使用的 credential source 中配置 `GLM_TOKEN`、`JDCLOUD_AK`、`JDCLOUD_SK` 与 `GLM_BUCKET`。`demo:prompt-optimizer:web` 会把私有 GLM 账本保存在 `tmp/prompt-optimizer-web/state/`；可以用 `DSH_PROMPT_OPTIMIZER_GLM_LEDGER_PATH` 覆盖该路径。打开 `http://127.0.0.1:3082`，连接 Workspace，创建新 Session，并在 Session 仍为空时选择 `Prompt 自优化（实验）`。导入 Dock 会接受一个新 Study id，并通过共享 `@` 菜单为 `opt_train`、`opt_val`、`dev` 与 `protected` 各选择一个 Workspace `.jsonl` 文件。提交前先预览 split count、校验问题、重叠摘要、内容 hash 与最小预算；成功导入会创建 revision 1 并锁定 Dock。JSONL 记录格式为 `{"text":"...","gold_seg":["..."]}` 或 `{"text":"...","gold_seg":"part/part"}`；可选 `id` 会保留为 source identity。

如需运行内置确定性 Study，则使用 `/goal <objective>` 创建优化 Goal，再用 `/prompt-optimizer attach segmentation-v1` 取得 Study 控制权。Attach event 会唤醒此前 deferred 的 Goal Round 准入。随后 Agent 会观察并在每个研究决策中选择一项原子动作；Driver 会自动继续后续 Round，在 Evaluation Job 存活时无轮询等待，并且只在 protected Gate 处请求审批。Session 开始后，已选择的 Preset 变为只读。

会话会展示持久化脱敏数据集导入行，以及专属观测、假设、Episode、Candidate、Screen、Top-K、Selection、Pareto、dev、directive、Gate、recovery 和人工 Controller 命令行。Observation 与 directive 行还会展示公开 exhaustion Certificate 的 reason code、不足预算名称和审计 hash，但不显示内部 requirement 数值。刷新页面会从 Session 日志重建这些行，不会重复提交修改。浏览器不会直接读取 SQLite 或 Artifact Store，也不会收到 opaque source handle、source fingerprint、绝对路径、导入原始记录、可信样本、期望输出、逐调用输出、protected 指标或 evidence 或阈值。Host-plane Prompt Optimization Provider 同时服务浏览器导入 Remote 与 Preset 所选 Consumer。普通 `dsh web` 的 Preset 清单不包含实验 Prompt Optimizer Preset；`demo:prompt-optimizer:web` 只会把它复制到 Demo 隔离的 `tmp/prompt-optimizer-web/` home。

运行无密钥真实入口 smoke 与模型可见 snapshot：

```sh
pnpm exec vitest run --config vitest.e2e.config.ts examples/prompt-optimizer/tests/keyless-smoke.e2e.ts
pnpm exec vitest run --config vitest.snapshot.config.ts examples/prompt-optimizer/tests/hypothesis.snapshot.ts
```

`tests/real-model.e2e.ts` 使用相同的 command → Goal Round → Tool → approval → Service → subprocess → SQLite、Artifact、LLM 与 Harness Job 路径，从外部检查持久化状态；缺少模型凭据或默认组合所需的四项 GLM/OSS 凭据时会自行跳过。测试默认使用 `real-model.cordis.yml`；也可以把 `DSH_PROMPT_OPTIMIZER_REAL_CONFIG` 设为绝对路径或仓库相对路径，指向被 Git 忽略的本地 overlay，在不提交部署配置的前提下选择自定义 Provider route、protocol、endpoint 和 model。测试只接受由持久化 Screen、Pareto、dev、protected、directive、promotion、Certificate 与 Goal 记录证明的状态，不信任模型最终消息。

Headless 与 Web 组合包含 Goal Round Driver 和 Prompt Optimization autonomy policy，但不包含 bash、文件系统、Web tool、workflow 或 subagent。两个入口都是开发与验证基础设施，不是已发布的可写产品 preset 或 Bundle。`autonomous-study.seed.json` 是可信部署 fixture，不是模型输入。

## 已知限制

- 内置无密钥 Agent 与 authoritative online evaluator 输出是确定性测试基础设施，不用于衡量真实研究模型或优化后 Prompt 的质量。
- GLM Batch 在远端接受提交与 batch id 持久化之间存在无法消除的歧义窗口；`EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS` 需要人工核对，绝不会触发自动重复提交。
- 每个 autonomy policy 实例只控制一个已配置 Study。
- Controller transfer 是立即执行的人工命令，没有独立确认流程。
- 示例没有产品级 preset 生命周期、升级策略、跨 Study dashboard 或浏览器侧研究 mutation。
- 如果不从仓库根目录运行示例，需要提供绝对路径的 `DSH_PROMPT_OPTIMIZER_KERNEL_ROOT` 和 `DSH_PROMPT_OPTIMIZER_SEED_FILE` 值。
