# Agent Note: 自主多轮续行与耗尽完成证书

Status: implemented

[English](2026-08-27-autonomous-multi-round-exhaustion-certificate.md) | 中文

## Problem

Continuation directive 会记录 Agent 的下一步研究策略，但本身不会调度新的推理 Round。因此，即使 Study 仍有足够硬预算支持另一条完整 Candidate 漏斗，开发组合也会在一个未成功 Episode 后停止。另一方面，如果直接把 `mark_exhausted` 当作 Agent 声明接受，模型就可能在仍能负担确定性工作时终止 Goal。

通用 Goal Round Driver 不能内嵌 Prompt Optimization 生命周期规则。它必须保持可复用，让能力专用 Policy 能在外部工作尚未完成时延后续行、在需要人工介入时阻塞续行，并在权威状态变化后唤醒同一个 Agent。

## Decision

SQLite schema version 18 与 Observation schema version 12 包含独立的硬预算耗尽终态路径。Kernel 根据可信 Candidate、Top-K、Screen、opt_val、dev 与 protected 配置，派生最小合法完整 Episode 所需的资源。计算包含 Candidate 物化、全部必要 Evaluation、配对模型调用、各阶段 sample arm、一个 Gate request 与一个 protected run。剩余预算始终按 `hard_limit - used - reserved` 计算。

`mark_exhausted` 只允许用于已经结算且未成功的 Episode，并且要求其他 Episode 全部终态，至少一种必要硬资源无法支持该完整漏斗。如果漏斗仍可执行，Kernel 返回 `EXHAUSTION_NOT_PROVEN`；如果预算已经不足却提交其他非耗尽 directive，则返回 `EXHAUSTION_REQUIRED`。合法请求会原子记录 directive、把 Study 转为 `exhausted`、递增 revision，并插入一份 exhaustion Completion Certificate。

Exhaustion Certificate 绑定 Study revision、directive、来源 Episode 与 Hypothesis、确定性 reason code、不足的预算名称、准确 Session、Goal 与 objective hash、exhaustion-summary hash、完整 budget-audit hash 和 Artifact-manifest hash。不足预算名称来自完整 Study hard-budget counters，包括 `candidates`，而不是更窄的 Evaluation reservation 名称。私有 exhaustion summary 还会哈希每项预算的需求量与剩余量，但公开投影只暴露 reason code、不足的预算名称与审计 hash。授权会从权威记录重建 promotion Certificate 或 exhaustion Certificate，并拒绝缺失、有歧义、旧 objective、终态不匹配或被篡改的证明。

`@deepseek-ai/dsh-goal-round-driver` 提供带 scope 的 `goal-round/admit` waterfall，结果为 `allow`、`defer` 或 `block`，并提供 `goal-round/wake`。准入在预留 Round 前执行；每次 await 后，Driver 都会重新检查 exact live Agent、Goal identity、revision、phase、activation、竞争输入与持久化状态。`defer` 不消耗 Goal Round，并要求外部 wake；`block` 通过 Goal Service 记录 Policy 拥有的 blocker。

`@deepseek-ai/dsh-prompt-optimization-autonomy-policy` 会在每个自动 Goal Round 前观察一个已配置 Study。Controller 尚未绑定或存在 live Evaluation Job 时会 defer；其他所有者持有控制权、观测失败、终态 Certificate 缺失、状态不可执行，或当前准确 Goal revision 的 protected Gate 已被拒绝时会 block；其他情况下允许 Agent 在当前可执行动作中自主选择。Prompt Optimization 提交与 Evaluation settlement 会唤醒被 defer 的准入。记录的 Job 消失时，recovery 会变为可执行动作，而不是继续 defer。Promotion 与 exhaustion Certificate 都会允许最后一个 Round，用于 `get_goal` 和 Certificate 授权的完成请求。

开发用 headless 与 Web 组合会挂载通用 Driver 和 autonomy policy，不修改 `agent-loop`，也不引入固定优化 Workflow。每个 Goal Round 都从新的 Kernel observation 开始；模型选择下一项原子 mutation，异步 Evaluation 则通过既有 Job 路径返回。Protected Gate 仍需要一次性人工批准。拒绝会阻塞当前准确 Goal revision 的自动重试；之后由人类编辑或 resume Goal 会产生新 revision，并允许再次进行受治理尝试。

## Verification

Python 测试覆盖最小漏斗资源计算、包含 reservation 的不足判断、过早耗尽拒绝、强制耗尽、活跃 Episode 拒绝、directive 与 Certificate 原子持久化、回滚、幂等重放、公开脱敏、权威重建、篡改检测，以及两类终态的 Goal 完成授权。TypeScript 测试覆盖 Certificate 联合类型、严格 wire parsing、directive 输出、Web 渲染、Completion Policy 放行、Goal Round 准入竞态、deferred wake、陈旧 Agent 与 Goal 拒绝、Job 关联、Gate 拒绝 fence、真实 Loader 组合和包 invariant。

无密钥 headless 场景会跨连续 Goal Round 执行完整双 Candidate 漏斗，并在 revision 22 通过 Certificate 授权完成 Goal。浏览器组合使用同一套自主续行，只在 protected approval 处暂停，刷新后重建完整会话，并确保 protected 输入、输出、指标、evidence 和内部 exhaustion requirement 不进入 UI。一轮带凭据的真实模型运行从原数据集导入 30 条 opt_train、30 条 opt_val、20 条 dev 与 15 条 protected 记录，保留起始 Prompt 的准确字节，并让模型基于新的聚合 Observation 自主选择两个各含三个 Candidate 的 Episode。六次 authoritative Screen 全部完成并被确定性拒绝；其中一次失败的 Screen 以同一 Run 和已有 checkpoint 恢复为 attempt 2。Kernel 针对耗尽的 `candidates` 计数器签发 revision 32 exhaustion Certificate，绑定的恢复 Session 观察该 Certificate 后完成准确 Goal。Session 日志记录模型发起的工具选择，SQLite、23 个内容寻址 Artifact、聚合指标、Certificate hash 与 Goal event 在不暴露私有记录的前提下独立验证结果。

## Alternatives considered

**由模型判断预算已经耗尽。** 不采用，因为 Agent 可以判断研究价值，但不能拥有硬预算事实或 Goal 终止权。Kernel 必须证明最小完整漏斗无法执行。

**在 Kernel 或工具内部直接执行 directive 的下一动作。** 不采用，因为这会合并战略 transition，并重新形成固定 Workflow。Directive 仍是一项持久决策；后续 Goal Round 会观察当前事实并选择独立动作。

**向 `agent-loop` 增加 Prompt Optimization 分支。** 不采用，因为通用 loop 不拥有 Study、Job、预算、Gate 或 Certificate 语义。带 scope 的准入与 wake event 会把这些规则保留在插件中。

**通过定时器轮询 deferred Study。** 不采用，因为 Controller 与 Evaluation 变化已经拥有权威 event。事件驱动 wake 可以避免空闲模型请求和依赖时序的行为。

**自动重试被拒绝的 protected Gate。** 不采用，因为审批拒绝属于人工治理决策。准确 Goal revision 会保持 blocked，直到人类显式编辑或 resume。

## Consequences

开发组合可以在未成功 Episode 后继续运行，无需人类逐轮提示，并且可以通过受治理 promotion 或已证明的硬预算耗尽确定性终止。每项战略 mutation 仍由 Agent 选择，每次 Evaluation 仍是持久且可恢复的 Job-backed protocol，两种终态都要求篡改检测通过的 Certificate，Harness Goal 才能完成。

自动续行会增加保留的 Goal Round 提示词，因此消耗配置的 `maxGoalRounds`；硬资源仍由 Kernel 独立强制执行。当前 autonomy policy 每个实例只治理一个已配置 Study，Controller transfer 仍由人类操作，仓库仍未发布产品级 Prompt Optimizer Preset 或 opt-in Bundle。
