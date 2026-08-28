# dsh-prompt-optimization-evaluator-online

[English](README.md) | 中文

本包通过 `ctx.llm` 注册一个 `online` 类型的 Prompt Optimization evaluator backend：`online_evaluator`。它会冻结所属 Agent 的显式 Provider、模型、输出 token 上限、可选 temperature 与可选 reasoning effort；通过该路由发送私有配对输入；限制每次文本响应大小；并且只把哈希、Artifact identity、调用坐标与非敏感路由 metadata 写入重建 event。

Backend 默认使用 `evidenceGrade: advisory`。Advisory Screen evidence 适合低延迟 opt_train 探测，但不能把 Candidate 改为 `screen_passed` 或 `screen_rejected`、解锁 Top-K、授权 finalist selection、进入 protected evaluation、晋级 Candidate 或完成 Goal。可信开发环境或小数据部署可以配置 `evidenceGrade: authoritative`，此时 registry 会用该 backend 执行可影响晋级的 Screen、Selection、dev 与 protected 工作。模型不能选择或覆盖已配置的证据等级。

## 配置

- `evidenceGrade`：默认为 `advisory`；只有部署接受在线调用作为可影响晋级的证据时才设置为 `authoritative`。
- `maxTokens`：当 Agent 路由未设置输出 token 上限时使用的正整数回退值；默认 `4096`。
- `temperature`：可选的 `0` 至 `2` 数值，会被冻结到持久化执行 identity。
- `maxOutputBytes`：单次调用可保留的完整 UTF-8 响应上限；默认 `131072`。

所属 Agent 必须具有显式 Provider 与模型。路由缺失或无法提供有界输出 token 上限时，preparation 会在 Kernel mutation 前失败。Recovery 会使用已持久化的准确执行 identity，并拒绝解析结果发生变化的路由。

## 模型体验

### Evaluator 模型请求

#### 模型看到的内容

选定 evaluator 模型会收到一个已冻结的 Candidate 或 checkpoint system Prompt，以及一条包含可信样本与规定分词响应格式的私有用户请求。该请求独立于研究 Agent 对话；Session 日志只保存重建哈希、调用坐标、Artifact identity 与非敏感路由 metadata。

#### Token 影响

每个缺失的 baseline 或 Candidate 调用都会产生一次独立在线模型请求。`maxTokens` 限制生成输出，输入大小取决于所选私有 manifest。

#### KV Cache 影响

每个配对 arm 都是独立请求。缓存行为取决于选定的 Harness LLM Provider 和已冻结的 system Prompt。

## 已知限制与延后工作

- 同一 Evaluation 请求内的调用按顺序执行。
- Online recovery 只重放 Kernel 中缺失的调用，不恢复已经部分流式返回的远端响应。
- 大规模 authoritative 数据集应使用持久化 batch backend，而不是提高在线请求大小或并发量。
