# dsh-prompt-optimization-evaluator-glm-oss

[English](README.md) | 中文

本包注册 `glm_oss_evaluator`，它是由京东云 GLM Batch 与 OSS 支撑的 authoritative `batch` Prompt Optimization evaluator。它会把每个 Kernel 缺失调用展开为每个可信样本一条请求，把有界 JSONL 分片写入配置的 bucket，在 Provider 自有 SQLite 账本中持久化远端 batch identity 与私有样本结果，并把结果重新组装为现有 Kernel 调用格式。

Provider 会在 Kernel 创建 Evaluation Run 前冻结模型、生成上限、API origin、bucket、region、OSS endpoint mode、object prefix 与分片限制。每次 preparation 或 execution 都通过 `ctx.credentials` 解析凭据；凭据不会进入冻结 identity、Session 日志、Tool result 或普通诊断。研究 Agent 不能选择该 backend 或覆盖其配置。

## 配置

- `ledgerPath`：必填的私有 SQLite 文件，用于恢复分片、远端 batch 与样本结果。
- `model`：GLM Batch 模型；默认为 `GLM-5.1`。
- `apiBaseUrl`：只允许 origin 的 batch API URL；默认为 `http://ai-api.jdcloud.com`。该京东云 Host 的 batch 路由不接受 HTTPS。
- `region`：京东云 OSS region；默认为 `cn-north-1`。
- `ossEndpointMode`：进程访问 OSS 时使用 `public` 或 `internal`；提交给 GLM 的始终是公网 virtual-host URL。
- `objectPrefix`：evaluator 自有 object-key prefix；默认为 `prompt-optimization`。
- `tokenEnv`、`accessKeyEnv`、`secretKeyEnv`、`bucketEnv`：凭据 reference；默认分别为 `GLM_TOKEN`、`JDCLOUD_AK`、`JDCLOUD_SK` 与 `GLM_BUCKET`。
- `maxTokens`：每条样本请求的生成 token 上限；默认为 `4096`。
- `temperature`：可选的 `0` 至 `2` 数值。
- `maxRequestsPerShard`：每个远端 batch 的请求数量上限；默认为 `2000`。
- `maxShardBytes`：每个分片的 UTF-8 JSONL 字节上限；默认为 `996147200`，且不能超过 1 GiB。
- `pollIntervalMs`、`maxWaitMs`、`maxQueryFailures`、`maxConcurrentShards`、`requestTimeoutMs`、`cancelTimeoutMs`：有界轮询、重试、并发、请求与取消控制。

Preparation 会在 Kernel mutation 前解析全部四项凭据。Execution 会拒绝变化后的非敏感 identity 或 bucket。结果 URL 必须位于配置的 bucket、region 与已提交 output prefix 内。

## 恢复与取消

SQLite 账本会记录 `planned`、`uploaded`、`submitting`、远端 batch、轮询、终态与取消状态，以及最新 Kernel attempt。已完成分片会直接返回持久化样本结果，不再上传、提交或查询状态。已上传分片可以在相同不可变 key 上重新上传。已提交分片根据保存的 batch id 继续轮询。当 Kernel 推进 attempt 时，可安全重试的 `failed` 或 `cancelled` 分片会恢复到 `uploaded` 并允许重新提交，已完成分片和仍在运行的远端工作则保持不变。持久化的 `cancel_requested` 分片必须先确认取消，新的 attempt 才能重新提交。可重试的上传、下载、传播期 `404`、限流与服务端查询失败会保留远端工作，供后续 Harness recovery attempt 使用。

Provider 会在调用远端前写入 `submitting`。如果服务端接受提交之后、batch id 提交到账本之前发生崩溃或网络错误，就会产生无法自动消除的歧义；recovery 返回 `EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS`，绝不会自动重复提交该分片。运维人员必须先核对远端任务与 Provider 账本，再重试。

调用方取消时，Provider 会尽力取消所有已知非终态 batch；无法确认远端取消时保留 `cancel_requested`。Dispose 会拒绝新 execution，通过相同取消路径中止已接受的 execution，等待其结算，然后关闭账本。

## 模型体验

### Evaluator 模型请求

#### 模型看到的内容

每条 GLM 请求会收到冻结的 checkpoint 或 Candidate system Prompt，以及 segmentation 请求格式中的一个私有样本。原始样本和逐样本输出只保留在 OSS、Provider 账本与 Kernel 私有评估存储中。研究 Agent 只能看到 Kernel 产生的聚合 evidence 与公开 decision 字段。

#### Token 影响

每个 `(logical call, sample)` 组合消耗一条 batch 请求，并使用配置的 `maxTokens`。Provider 按请求数量和准确 UTF-8 字节分片；Kernel 会在执行前预留 model-call 与 sample 预算。

#### KV Cache 影响

各请求是独立 JSONL 记录。缓存行为由远端 batch 服务决定，Harness 预算不会假设存在缓存命中。

## 已知限制与延后工作

- 京东云 Batch 在终态前不提供可靠的逐请求进度；可观测进度单位是已完成分片。
- Provider 会在 SQLite 中保留私有结果 JSON，使 recovery 不依赖可变远端对象。部署必须一起保护和退役账本及其 OSS prefix。
- 提交歧义需要人工核对，因为自动重放可能重复创建付费远端 batch。
- 本包只提供 authoritative execution；数据集导入、评分 policy、Candidate 选择、protected 脱敏与 Goal 完成仍由 Prompt Optimization Kernel 与 Consumer 管理。
