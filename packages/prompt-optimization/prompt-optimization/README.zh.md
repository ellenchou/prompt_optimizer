# @deepseek-ai/dsh-prompt-optimization

[English](README.md) | 中文

盲化 Prompt Optimization Study 观测与原子 Hypothesis Ledger 写入的 Service Definition。抽象 `PromptOptimizationService` 以 `ctx.promptOptimization` 发布；Service Provider 实现 `observe({ studyId, expectedRevision?, signal? })` 与 `commitHypothesis(request)`。

`HypothesisRequest` 是以 `propose`、`revise` 和 `retire` 为判别字段的联合类型。每个 operation 都要求 Study revision、可重试的幂等键、调用方拥有的 `HypothesisId`、Study 内 evidence reference，以及非敏感 rationale。`propose` 与 `revise` 还要求 statement、拒绝条件和目标 cluster identity；`retire` 不接受这些替换字段。成功的 `HypothesisAction` 会记录稳定的 `HypothesisActionId`，以及精确的 `previousRevision` 到 `newRevision` 转换。

`Observation` 包含目标、Prompt hash、聚合指标、聚合失败簇、脱敏假设、硬预算计数器、动态派生的动作权限、opaque artifact reference，以及显式的否定保护标志。它不包含实验执行器、原始样本、逐样本输出、protected 指标或文件系统位置。

每个已验证观测都会发出 `prompt-optimization/observed`，每个已验证提交结果都会发出 `prompt-optimization/hypothesis-committed`。Invariant companion 会检查正安全整数 revision、精确预算算术、盲化保护标志、单 revision 动作转换、operation/status 一致性、非空动作 identity，以及只有假设写入可以携带 `execute` 权限。

## 模型体验

### 盲化观测与假设服务

#### 模型看到的内容

模型不会直接看到任何内容。由 [`dsh-tool-prompt-optimization`](../tool-prompt-optimization/README.md) 等 Consumer 决定如何让已验证观测与动作进入模型上下文。

#### Token 影响

没有直接 token 开销。Consumer 负责其投影产生的 schema 和结果 token。

#### KV Cache 影响

不会直接导致失效。Consumer 负责请求前缀或仅追加历史的变化。

## 已知限制与暂缓事项

- **账本不执行研究动作**：实验执行、Candidate 生成、预算预留、恢复、晋级门和完成证书仍然缺失。
- **写权限尚未绑定控制器**：在可写能力进入产品 preset 前，必须实现 Controller Lease 与 Harness Session/Goal 所有权绑定。
- **拒绝条件只接受结构校验**：确定性代码会检查有界且非平凡的文本与引用，但不会证明自然语言陈述在语义上可证伪。
- **观测与动作 schema 仅支持版本 1**：后续演进需要显式兼容策略。
