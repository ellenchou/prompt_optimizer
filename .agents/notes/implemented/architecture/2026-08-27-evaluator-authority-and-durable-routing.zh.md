# Agent Note: Evaluator 权限与持久化路由

Status: implemented

[English](2026-08-27-evaluator-authority-and-durable-routing.md) | 中文

## Problem

Prompt Optimization evaluation 曾与 Local Provider 直接调用 `ctx.llm` 的实现耦合。该耦合让同一在线路由同时负责低成本研究探测与可影响晋级的证据，使持久化 batch backend 无法独立管理远端生命周期状态，也让 recovery 依赖重启后碰巧生效的 Provider 配置。

证据权限也需要可强制执行的区分。低成本探索结果可以帮助 Agent 判断方向，但不能因此改变 Candidate lifecycle、进入 Top-K、选择 finalist、访问 protected evaluation 或支持 Completion Certificate。

## Decision

`@deepseek-ai/dsh-prompt-optimization-evaluator` 定义 Host-plane `ctx.promptOptimizationEvaluators` registry。Provider 注册稳定 backend id、`advisory` 或 `authoritative` evidence grade、`online` 或 `batch` execution mode、取消与恢复能力、本地可用性检查、preparation 和 execution。部署配置可以为每个 evidence grade 选择一个 backend。未显式选择时，只有对应等级恰好存在一个可用 backend 才能成功解析；注册顺序永远不会决定 backend。

Preparation 在 Kernel 创建 Evaluation Run 前执行。它会冻结有界且 JSON-safe 的 execution identity，其中只包含重建路由所需的非敏感值。SQLite schema version 18 会随 Run 持久化 backend id、evidence grade、execution mode 与 execution identity。Recovery 会查找准确的已冻结 backend id；backend 缺失、不可用或 metadata 不匹配时直接拒绝，不会重新执行当前部署选择。

Local Provider 负责 Study、Kernel RPC、Harness Job、预算与 settlement 协调，但不再调用 `ctx.llm`，也不再拥有 evaluator sampling 配置。它请求 evaluator preparation，将返回 metadata 与 Kernel work 绑定，要求 registry 执行完整的缺失调用集合，并在接受输出前校验 action、work 与 backend metadata 一致。

`@deepseek-ai/dsh-prompt-optimization-evaluator-online` 注册 `online_evaluator`。它通过 `ctx.llm` 解析准确的 Agent Provider 与模型，冻结输出 token、可选 temperature 与可选 reasoning-effort 设置，强制文本输出与字节上限，并在派发前写入不含私有数据的重建 event。它默认产生 advisory evidence；可信开发环境或小数据部署可以把它配置为 authoritative。

`@deepseek-ai/dsh-prompt-optimization-evaluator-glm-oss` 注册 authoritative `glm_oss_evaluator`。它把每个缺失 logical call 转换为确定性样本级 Chat Completions 记录，按请求数和 UTF-8 字节数分片，把输入与结果文件保存在不可变 OSS prefix 下，并在 Provider 自有 SQLite 账本中保存远端生命周期和已解析私有样本结果。每次 operation 都通过 `ctx.credentials` 解析凭据，凭据不会进入持久化 execution identity。

模型只能为 `screen_candidate` 请求 `advisory` 或 `authoritative`；省略字段时请求 authoritative evidence。Advisory Screen settlement 会产生聚合 evidence，但 Candidate 保持 materialized，也不能满足 CandidatePool Top-K 前置条件。Selection、dev 与 protected evaluation 始终要求 authoritative evidence。任何模型可见请求都不能指定 backend、execution mode、Provider 凭据或 backend execution identity。

## Recovery and privacy

Kernel 调用账本仍是已完成任务输出的权威事实。Evaluator 只接收缺失调用 identity 以及私有 Prompt 与 manifest work。Online recovery 会通过已冻结路由重放缺失调用。丢失的 running attempt 会保留 reservation；终态为 failed 或 killed 的 Screen、Selection 或 dev attempt 会保留 Run、冻结 route、已完成调用 checkpoint 与已提交预算，并且只为下一个 attempt 重新预留已释放预算。Protected failure 必须重新获得 Gate 批准。Batch Provider 可以维护额外的远端持久化生命周期状态，但必须使用相同 call identity 返回结果，并且不能通过 Tool result、Session Event、Web projection 或普通日志暴露原始样本、期望输出、逐样本输出、凭据、Host 路径或 protected evidence。GLM OSS 账本会在远端调用前写入 `submitting`，把远端状态绑定到单调递增的 Kernel attempt，恢复已知 batch id，并复用已完成分片。后续 attempt 会重置可安全重试的 failed 或 cancelled 分片以重新提交，并在重提之前确认仍处于 pending 的取消。可重试的本地传输失败会保留远端工作。没有 batch id 的 `submitting` 分片表示无法消除的远端提交歧义，不能自动重放，因为首次请求可能已经在运行。结果 URL 只接受配置的 bucket、region 与已提交 output prefix。Provider dispose 会中止活动 execution，并在关闭账本前走同一条尽力远端取消路径。

Provider execution 必须为每个请求的调用返回唯一的非空文本结果，不能遗漏或伪造 call identity。Local Provider 会在评分前把每个已接受结果 checkpoint 到 Kernel。Backend transport failure 不是研究 evidence，必须进入既有 Evaluation failure 与 reservation settlement 路径。

## Verification

Registry 测试覆盖注册 dispose、重复 id、显式与自动选择、backend 不可用和歧义、metadata 不匹配、非法 execution identity，以及结果集合缺失或伪造。Online Provider 测试覆盖路由 preparation、配置范围、取消、准确路由重放、纯文本输出、字节上限、请求重建 event，以及 advisory 与 authoritative 部署配置。GLM OSS 测试覆盖稳定样本 request identity、数量与字节分片、success/error 结果解析、SQLite 重开、已完成与已提交恢复、按 attempt 重提 failed 与 cancelled 分片、持久化提交歧义、可重试查询失败、所有者与 Provider dispose 取消、结果 prefix 隔离、凭据检查和配置漂移。Local Provider 与 Python 测试覆盖 metadata 绑定、丢失 Job recovery、部分调用复用且不重复扣费的终态 Screen/Selection/dev 重试、protected 与远端歧义拒绝、advisory Screen 不推进、advisory probe 后执行 authoritative Screen、缺少 authoritative Screen evidence 时拒绝 Top-K，以及 Selection、dev 与 protected preparation 只接受 authoritative。Tool 测试覆盖 `evidence_grade` 映射，并拒绝 Screen 之外使用该字段。一轮带凭据的真实模型 Screen 在已有调用 checkpoint 后失败，随后以同一 Run 的 attempt 2 只执行缺失工作并成功结算，使自主 Study 能够继续到达确定性 exhaustion Certificate。

无密钥组合继续把确定性 online evaluator 配置为 authoritative。开发 Web 与默认真实模型组合选择 online advisory evaluation 和 GLM OSS authoritative evaluation；Web replay 测试会显式选择无密钥 online-authoritative 路由。

## Alternatives considered

**继续把 evaluator execution 放在 Local Provider 内。** 未采用，因为 transport 专用配置、重试、取消与远端持久化会继续扩大 Kernel adapter，并阻止 backend 独立演进。

**让 Agent 选择 backend id。** 未采用，因为 Provider 可用性、凭据、成本 policy 与 promotion 权限属于部署治理。Agent 只能选择 Screen 需要 advisory 还是 authoritative。

**Recovery 时重新选择 backend。** 未采用，因为注册或部署变化可能把同一持久化 Evaluation Run 路由到不同模型或 transport，使其 evidence 无法重建。

**把所有在线结果都视为 authoritative。** 未采用，因为低成本探测需要在不静默满足 promotion 前置条件的情况下支持研究判断。接受在线 evidence 作为 authoritative 的部署必须显式选择。

**把凭据持久化到 execution identity。** 未采用，因为持久化 Run metadata 会进入运维状态与重建 event。Backend 在执行时通过 credentials capability 解析秘密，只持久化非敏感 identity。

## Consequences

Prompt Optimization 可以在不改变 Agent Tool、Kernel 评分协议或 Local Provider lifecycle 的情况下使用持久化 batch execution。证据权限由 Kernel 显式强制，而不是根据 backend 名称推断。Recovery 始终绑定原始 backend 与非敏感路由 identity；远端 batch recovery 与 Kernel call ledger 保持独立，因此任一层发现冲突都可以拒绝执行。

Registry 会成为所有安装 Local Provider 的组合所必需的 Host Service。请求的 evidence grade 没有可用 backend 时，部署会在 Evaluation mutation 前失败。Advisory Screen probe 会消耗已预留资源并产生 evidence，但进入 Top-K 前仍需单独执行 authoritative Screen。

该决策细化了 [Prompt Optimization 治理加固](../bug-fix/2026-08-26-prompt-optimization-governance-hardening.md)中的 evaluator 设置部分，但不改变其中的 split 隔离、continuation、Certificate 或 cancellation 决策。持久化 Evaluation 与调用 checkpoint 规则仍由[原子 Screen Evaluation 与持久 Job 恢复](2026-08-24-atomic-screen-evaluation-durable-job-recovery.md)和[原子 Selection Evaluation 与私有调用 checkpoint](2026-08-24-atomic-selection-evaluation.md)负责。
