# Agent Note: Prompt Optimization 治理加固

Status: implemented

[English](2026-08-26-prompt-optimization-governance-hardening.md) | 中文

## Problem

Evidence-grade 优化漏斗依赖的若干 invariant 尚未被强制执行，或校验范围不正确。历史 protected veto 可能使后续成功 promotion 的 Certificate 失效；可信 seed 数据可以在不同评估 split 之间复用输入；未成功 Episode 也不能阻止来源 Hypothesis 在 continuation directive 产生前再次打开或被改写。Goal completion policy 还会把调用方取消转换为 Certificate 拒绝，而配对 evaluator sampling 可能继承可变的 provider 默认值，却没有持久化重建记录。

## Decision

Completion Certificate 校验跟随持久化 promotion 引用的 protected Evaluation Run。更早的 Gate decision 继续作为不可变审计历史保留，但历史 veto 不会使产生 promotion 与 Certificate 的后续 passing Gate 失效。

可信 bootstrap 要求 Screen、Selection、dev 与 protected manifest 的输入文本跨 split 互斥。Kernel 在创建 Study 前比较 canonical 输入字节，并且只报告冲突的 split 名称、sample identity 与 SHA-256，避免 protected 文本进入诊断。同一 split 内的重复输入仍然有效，因为隔离规则用于分离评估角色，而不是对 manifest 去重。

未成功且已结算的 Episode 会为来源 Hypothesis 建立强制 continuation 决策点。在该 Episode 提交一个 directive 前，Kernel 会使用 `CONTINUATION_DIRECTIVE_REQUIRED` 拒绝为同一 Hypothesis 打开另一个 Episode，也拒绝修订或淘汰该 Hypothesis。其他 Hypothesis 的工作保持独立。Directive 只记录下一步策略；Agent 必须重新观测，并自行提交下一个原子动作。

Completion policy 会区分调用方取消与 Provider 失败。调用方 signal 已取消时，Policy 会委托给常规 Tool Runtime cancellation 路径，保留 `ABORTED_BEFORE_DISPATCH`；调用方未取消而 Provider 返回 cancellation 时，完成授权仍会失败关闭。负向组合测试通过真实 Cordis loader 装配 Policy，证明 Certificate 缺失时 Goal Tool 主体不会执行。

Online evaluator Provider 接受取值 0 至 2 的可选部署配置 `temperature`。配置后，它会将该值与 evaluator route 一起解析和绑定，作为非敏感 execution identity 的一部分返回，持久化到 SQLite schema version 18，在 recovery 中保留，用于每次配对 LLM 请求，并写入不含私有数据的 Session 重建 event。省略时不会发送 temperature，LLM Provider 默认值继续生效。模型工具不能提供或覆盖该设置。后续的 [evaluator 权限决策](../architecture/2026-08-27-evaluator-authority-and-durable-routing.md)负责 backend 选择与 recovery 路由。

## Verification

Python 测试覆盖全部跨 split 组合、脱敏重叠诊断、directive fence 与无关 Hypothesis 独立性、历史 veto 后成功 promotion 的 Certificate、schema version 18、非法 evaluator temperature，以及 evaluator identity 在 work 和 recovery 中的持久化。TypeScript 测试覆盖修正后的 closed Screen invariant、completion 参数校验与取消语义、真实 Loader 在 Goal mutation 前拒绝、online evaluator temperature 范围、请求与 action 绑定、LLM 派发、Session 重建、catalog 成员和 K=3 UI fixture。

无密钥 Prompt Optimization 集成路径通过 authoritative online evaluator 执行真实 Python subprocess。仓库门禁验证生成 catalog、双语文档、snapshot、类型安全、lint、package hygiene 与 coverage；带凭证场景使用已配置的真实 Provider 验证同一组装路径。

## Alternatives considered

**拒绝包含任何历史 veto 的 Study。** 未采用，因为 Gate decision 是 append-only 历史。成功 promotion 会标识权威 passing run，因此无关的更早结果不能使其 Certificate 失效。

**允许 Agent 先继续，再补充 directive。** 未采用，因为后续 mutation 可能抹掉因果决策点，或混合两种策略的 evidence。该 fence 在不阻塞独立 Hypothesis 的前提下保持战略路由显式。

**从 Agent 请求或每次 attempt 的当前 provider 默认值读取 temperature。** 未采用，因为模型控制或随重启变化的 sampling 会使恢复后的 Evaluation 无法重建。部署配置保持可选，使不支持 temperature 的 provider 可以继续使用自身默认值。

**把调用方取消转换为领域拒绝。** 未采用，因为 cancellation 属于 Tool Runtime lifecycle，必须与 Certificate 授权失败保持可区分。

## Consequences

成功 promotion 可以发生在更早被拒绝的研究之后，而不会削弱审计历史；评估 evidence 不会再受到跨 split 输入复用污染。失败 Episode 在同一 Hypothesis 继续变化前必须拥有显式 causal continuation decision。存在配置时，恢复后的在线评估会重放完全相同的 sampling 值；部署也可以为模型兼容性省略该值。更严格的规则要求 pre-release 数据库使用 schema version 18 重新 bootstrap，并可能拒绝过去因治理语义含糊而能够通过的 seed 或流程。

后续的[自主续行与 exhaustion 决策](../architecture/2026-08-27-autonomous-multi-round-exhaustion-certificate.md)增加两类终态证明和 Goal Round 调度，同时保持每个战略 mutation 后把控制权交还 Agent 的规则。
