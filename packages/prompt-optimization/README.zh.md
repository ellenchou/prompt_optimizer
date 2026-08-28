# Prompt Optimization packages

[English](README.md) | 中文

该 package family 在不修改核心 agent loop 的前提下，增加用于盲化 Study 观测、人工控制所有权、有界多 Candidate Episode、经验 Screen、K 次 opt_val Selection、Pareto 与独立 dev eligibility、continuation directive、经过人工批准并由确定性系统执行晋级的 protected Gate、Kernel 证明的硬预算耗尽、自主 Goal Round 续行，以及 Certificate 授权的 Goal 完成 capability seam：

- [`dsh-prompt-optimization`](prompt-optimization/README.md) 定义 `ctx.promptOptimization`、带品牌的 Candidate、Artifact、Evaluation 与 Certificate identity、Controller Lease 与研究动作、终态结果、Session Event 和 invariant。
- [`dsh-prompt-optimization-evaluator`](prompt-optimization-evaluator/README.md) 定义 `ctx.promptOptimizationEvaluators`，注册 evaluator backend，并按照部署拥有的 advisory 或 authoritative 证据等级选择一个 backend。
- [`dsh-prompt-optimization-evaluator-online`](prompt-optimization-evaluator-online/README.md) 通过 `ctx.llm` 实现有界在线评估；默认产生 advisory evidence，也可在可信开发环境或小数据部署中配置为 authoritative。
- [`dsh-prompt-optimization-evaluator-glm-oss`](prompt-optimization-evaluator-glm-oss/README.md) 实现 authoritative 样本级 GLM Batch execution，包含 OSS 分片、私有 SQLite 远端账本、取消与崩溃恢复。
- [`dsh-prompt-optimization-local`](prompt-optimization-local/README.md) 通过 `ctx.subprocess` 将该 Service 绑定到本仓库自有的 Python/SQLite Kernel、私有 Artifact Store、evaluator registry 与 Harness Job registry，并从 exact live Agent 和当前 Goal 派生权限。
- [`dsh-command-prompt-optimization`](command-prompt-optimization/README.md) 提供仅限人类使用的 Controller Lease 状态、绑定、转移和释放命令。
- [`dsh-tool-prompt-optimization`](tool-prompt-optimization/README.md) 向模型暴露盲化观测、受 Lease 约束的假设与 CandidatePool 动作、模型驱动 Screen、配对 Selection 与 dev evaluation、continuation 或 exhaustion directive、protected Gate 启动，以及显式的 Job 丢失恢复。
- [`dsh-prompt-optimization-gate-policy`](prompt-optimization-gate-policy/README.md) 要求 protected Gate 工具在预留预算或启动工作前获得一次性人工批准。
- [`dsh-prompt-optimization-policy`](prompt-optimization-policy/README.md) 会在 `update_goal complete` 执行前重新验证 promotion 或硬预算 exhaustion Completion Certificate。
- [`dsh-prompt-optimization-autonomy-policy`](prompt-optimization-autonomy-policy/README.md) 根据权威 Study 与 Job 状态准入、延后、阻塞和唤醒 Goal Round，同时把每项研究选择保留给 Agent。

仅回放的浏览器展示位于 [`dsh-client-ui-prompt-optimization`](../client/ui-prompt-optimization/README.md)，确定性 Kernel 位于 [`python/prompt-optimization`](../../python/prompt-optimization/README.md)，无密钥自主开发组合位于 [`examples/prompt-optimizer`](../../examples/prompt-optimizer/README.md)。当前治理规则强制评估 split 输入互斥，禁止 advisory evidence 推进 Candidate 漏斗，并要求 Selection、dev、protected evaluation 与 promotion 使用 authoritative evidence；失败 Hypothesis 在继续前必须显式提交 directive；exhaustion 必须通过确定性最小漏斗预算证明；终态 Certificate 与部署拥有的 evaluator identity 会被重建并冻结；protected 请求仍需要一次性审批。该 family 仍只用于开发验证，因为仓库尚未发布产品级 Prompt Optimizer Preset 或 opt-in Bundle。
