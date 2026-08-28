# Agent Note: Promotion completion certificate and Goal policy

Status: implemented

[English](2026-08-26-promotion-completion-certificate-and-goal-policy.md) | 中文

## Problem

Protected Gate pass 与原子 Candidate promotion 能证明确定性 Study 到达成功终态，但通用 Harness Goal Service 不能从 assistant 文本或可变进程状态推断该结果。如果允许在没有持久证明时执行 `update_goal complete`，模型就可能在优化未完成、失败、属于其他主体或已经过期时结束 Goal。该证明必须绑定准确 Session、Goal objective、确定性终态 evidence、预算审计与 Artifact 清单，同时不能暴露 protected 数据。

## Decision

SQLite schema version 16 在 `completion_certificates` 中保存 promotion Certificate，并在 `exhaustion_certificates` 中保存硬预算 exhaustion Certificate。Kernel 会在同一个 `BEGIN IMMEDIATE` settlement transaction 中提交 passing Gate decision、promotion、Candidate 状态、预算结算、Study revision 和 promotion Certificate。最小完整漏斗已无法获得预算时，Kernel 会在同一个 directive transaction 中证明耗尽、记录 `mark_exhausted`、把 Study 转为 `exhausted` 并创建 exhaustion Certificate。Certificate 创建不会再次递增 Study revision，同一 Study 不能同时持有两种终态。

Promotion Certificate 绑定终态 Study revision、晋级 Candidate 与 protected Evaluation Run、Harness Session 与 Goal identity、protected evaluation 前冻结的准确 Goal objective SHA-256、公开 metrics-summary hash、protected decision hash、budget-audit hash 和 Artifact-manifest hash。Promotion 校验跟随 promotion 引用的 passing Gate；保留的历史 veto decision 不会使该证明失效。

Exhaustion Certificate 绑定终态 Study revision、directive、来源 Episode 与 Hypothesis、确定性 reason code 与不足的预算名称、相同的 Session、Goal、objective、预算和 Artifact identity，以及 exhaustion-summary hash。其私有摘要包含最小漏斗的需求量与剩余量，普通 Observation 与 Tool output 不暴露这些记录。[自主续行与 exhaustion 决策](2026-08-27-autonomous-multi-round-exhaustion-certificate.md)负责证明条件与调度行为。

两类私有 canonical Certificate body 都使用稳定 JSON 与 SHA-256 定义 `certificate_sha256` 和 `completion-certificate-<sha256>`。公开投影省略 Harness Session identity、canonical payload JSON、私有 requirement 记录、protected 指标、样本、输出、manifest、evidence reference 和文件系统路径。

`PromptOptimizationService.authorizeGoalCompletion(agent, request)` 从传入 Agent 派生准确 live Session、Goal phase、Goal revision 与 objective hash。Local Provider 只把这些可信值发送给 `goal_completion_authorization`。Kernel 会跨两张终态表选择唯一匹配 Certificate，从当前持久记录与 Artifact metadata 重建所有权威 hash，校验已存 canonical payload 与 identity，并以稳定错误拒绝缺失、有歧义、旧 objective、终态不匹配或被篡改的证明。

`@deepseek-ai/dsh-prompt-optimization-policy` 监听 `tools/pre-execute`，只拦截 action 为 `complete` 的 `update_goal` 调用。它要求 Provider 在通过 `next()` 放行普通 Goal Tool 与后续 policy 前重新验证当前 Goal。无关工具、非完成类 Goal 更新和有效完成都会继续委托。Agent authority 缺失、backend 不可用、Certificate 无效、有歧义或 objective 不匹配都会在 Goal Tool 主体执行前 fail closed。该 policy 不选择 Study、终态结果、Candidate 或 Certificate，也不修改通用 Goal Service 或 agent loop。

## Product and replay behavior

Observation schema version 11 携带 promotion 与 exhaustion Completion Certificate 的可选公开联合类型。模型 Consumer 会要求 Agent 在终态 mutation 后重新观察，并且只在匹配 Certificate 存在时调用 `get_goal`，随后调用 `update_goal complete`。仅回放 Web renderer 会显示公开 Certificate identity 与 hash；exhaustion 行还会显示 reason code 与不足的预算名称，同时省略私有 requirement 数值。

开发用 headless 与 Web 组合会挂载 Goal Tool、completion policy、Goal Round Driver 和 Prompt Optimization autonomy policy。确定性 promotion 路径会到达 revision 22，观察 Certificate，读取准确 Goal revision，并完成 Goal。预算耗尽路径会在原子 `mark_exhausted` directive 后使用相同的完成授权。非终态失败会保持 Goal active，并通过后续由 Agent 选择的 Round 继续。

## Verification

Python 测试覆盖 canonical ordering、确定性 identity、私有字段脱敏、promotion 与 exhaustion 原子签发、objective mismatch、证明缺失或歧义、跨终态记录、已存 payload 篡改、权威 hash 重算，以及 transaction rollback。TypeScript 测试覆盖 Certificate 联合类型、严格 wire parsing、Observation 与 directive invariant、准确 live Goal 绑定、Provider 重启后的授权，以及 Policy 委托或拒绝行为。

无密钥 Loader 与 snapshot 场景覆盖 promotion、Certificate observation、`get_goal`、Policy 授权的 `update_goal complete`、唯一持久终态 Certificate 和完成 Goal，并且不会增加 Study revision。聚焦 exhaustion 测试覆盖第二种终态 Certificate 与完成授权。Web composition 会展示两种公开 Certificate，刷新后重建它们，并检查 protected 内容与私有 exhaustion requirement 记录保持缺失。真实模型场景要求任何已完成 Goal 都由一份重新验证的终态 Certificate 支持。

## Alternatives considered

**直接信任 assistant 最终回复或终态 Study 记录。** 不采用，因为两者都不绑定当前 Goal objective，也不能证明全部终态 evidence 与审计 hash 仍然完整。

**允许模型提交 Certificate 字段或选择要授权的 Study。** 不采用，因为模型选择的证明会削弱 Session、Goal 与 objective 绑定。授权所需的 ownership 与选择输入全部来自 live Agent 和 Kernel 持久状态。

**增加独立 Certificate Tool 或 Session Event。** 不采用，因为终态 Observation 已经投影 Certificate，而 SQLite 保持权威。额外 mutation 或 event 会复制状态，并可能暗示额外 Study revision。

**在 Kernel 终态 transaction 内直接完成 Goal。** 不采用，因为 Kernel 不拥有通用 Harness Goal lifecycle，而且不存在跨存储原子 transaction。独立 pre-execute policy 会在 Goal Service transition 前即时重新验证持久证明。

**在没有确定性预算证明时为 Agent 自报 exhaustion 签发证书。** 不采用，因为模型不拥有硬预算事实。只有自主 exhaustion 决策定义的 Kernel 证明终态可以签发该 Certificate。

## Consequences

受治理 promotion 或已证明的硬预算耗尽都可以在不信任模型文本的前提下结束绑定 Harness Goal，而未完成 Study、旧 objective、外部 Session、有歧义的结果和被篡改存储仍无法完成 Goal。Study 终止与 Goal 完成使用两个独立持久 transition：Kernel 原子签发一份终态 Certificate，随后 Policy 在 Session-backed Goal 变为 `complete` 前重新验证该证明。

开发组合支持两类终态与自主多轮续行。发布的产品级 Prompt Optimizer Preset 或 Bundle 仍需要独立的包装、支持与默认策略决策。
