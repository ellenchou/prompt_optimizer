# @deepseek-ai/dsh-tool-prompt-optimization

[English](README.md) | 中文

[`ctx.promptOptimization`](../prompt-optimization/README.md) 的假设可写 Consumer。它注册一个系统提示词策略和两个工具：`prompt_optimization_observe(study_id, expected_revision?)` 与 `prompt_optimization_hypothesis(study_id, expected_revision, idempotency_key, operation, hypothesis_id, evidence_refs, rationale, ...)`。

两个工具都会校验封闭的 Study identity 格式。写工具还要求调用方拥有的 hypothesis identity、正安全整数 revision、可重试的幂等键、至少一个 opaque evidence reference，以及 rationale。`propose` 与 `revise` 要求 statement、拒绝条件和目标 cluster 字段；`retire` 会拒绝这些替换字段。工具完成结构校验后，由 Service 负责原子提交。

## 模型体验

### 假设指引

#### 模型看到的内容

插件 scope 内的每次请求都会要求模型在写入前先观测，使用观测到的 revision 与当前动作权限，提交一次修改，并在成功后重新观测。指引明确说明 Kernel 检查有界字段与引用，但不会在语义上证明可证伪性，也不会运行实验、扣减预算或晋级 Prompt。

#### Token 影响

插件激活时，每次请求产生少量固定输入开销。

#### KV Cache 影响

只要插件 scope 与指引文本不变，前缀就保持稳定。激活或 dispose 可能使从该提示词区段起的复用失效。

### 工具 schema

#### 模型看到的内容

生成的 [`prompt_optimization_observe` 与 `prompt_optimization_hypothesis` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-prompt-optimization)。观测包含聚合事实以及 `execute` 或 `suggest_only` 权限；动作结果包含动作 identity、受影响假设、状态、operation 和精确 revision 转换。工具不接受 executable、路径、任意动作、实验、Candidate、预算或晋级输入。

#### Token 影响

工具可见时，每次请求都会产生固定的 schema token 开销。

#### KV Cache 影响

只要工具定义与可见性不变，前缀就保持稳定。注册生命周期或 scope 限制可能使从发生变化的 schema token 起的复用失效。

### 观测与动作结果

#### 模型看到的内容

格式化 JSON 包含盲化的聚合 Study 事实或一项已提交动作。观测保护标志保持为 false；当前只有 `propose_hypothesis` 可以携带 `execute` 权限，实验与停止方向仍为 `suggest_only`。

#### Token 影响

结果开销随当前调用返回的聚合簇、假设、计数器、reference 和动作记录变化。结果会保留在 Session 历史中，直到其他已配置子系统将其压缩。

#### KV Cache 影响

仅追加；新结果位于可复用请求前缀之后，不会使现有 KV-cache 条目失效。

## 已知限制与暂缓事项

- **实验执行不存在**：假设提交不会启动 Candidate、Job 或预算预留。
- **不存在可写产品 preset**：在实现控制器所有权前，该工具只保留在开发示例中。
- **聚合数组不分页**：可信 Study 构建必须让版本 1 观测保持在 Provider 输出上限内。
- **确定性检查不保证研究质量**：它们保护权限、引用和数据暴露，而不评价假设质量。
