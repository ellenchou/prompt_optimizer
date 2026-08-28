# dsh-prompt-optimization-evaluator-glm-oss

English | [中文](README.zh.md)

This package registers `glm_oss_evaluator`, an authoritative `batch` Prompt Optimization evaluator backed by JDCloud GLM Batch and OSS. It expands each missing Kernel call into one request per trusted sample, writes bounded JSONL shards to the configured bucket, persists remote batch identity and private sample results in a provider-owned SQLite ledger, and reassembles the results into the existing Kernel call format.

The provider freezes model, generation limits, API origin, bucket, region, OSS endpoint mode, object prefix, and shard limits before the Kernel creates an Evaluation Run. Credentials are resolved through `ctx.credentials` for each preparation or execution and never enter the frozen identity, Session log, Tool result, or ordinary diagnostic. The research Agent cannot choose this backend or override its configuration.

## Configuration

- `ledgerPath`: required private SQLite file used for shard, remote batch, and sample-result recovery.
- `model`: GLM Batch model; default `GLM-5.1`.
- `apiBaseUrl`: origin-only batch API URL; default `http://ai-api.jdcloud.com`. This JDCloud host rejects HTTPS batch routing.
- `region`: JDCloud OSS region; default `cn-north-1`.
- `ossEndpointMode`: `public` or `internal` for process-side OSS access; GLM submissions always receive the public virtual-host URL.
- `objectPrefix`: evaluator-owned object-key prefix; default `prompt-optimization`.
- `tokenEnv`, `accessKeyEnv`, `secretKeyEnv`, `bucketEnv`: credential references; defaults are `GLM_TOKEN`, `JDCLOUD_AK`, `JDCLOUD_SK`, and `GLM_BUCKET`.
- `maxTokens`: generated-token limit for each sample request; default `4096`.
- `temperature`: optional value from `0` through `2`.
- `maxRequestsPerShard`: request limit per remote batch; default `2000`.
- `maxShardBytes`: UTF-8 JSONL byte limit per shard; default `996147200` and never greater than 1 GiB.
- `pollIntervalMs`, `maxWaitMs`, `maxQueryFailures`, `maxConcurrentShards`, `requestTimeoutMs`, `cancelTimeoutMs`: bounded polling, retry, concurrency, request, and cancellation controls.

Preparation resolves all four credentials before Kernel mutation. Execution rejects a changed non-secret identity or bucket. Result URLs must remain in the configured bucket, region, and submitted output prefix.

## Recovery and cancellation

The SQLite ledger records `planned`, `uploaded`, `submitting`, remote batch, polling, terminal, and cancellation states together with the latest Kernel attempt. Completed shards return their persisted sample results without upload, submission, or status queries. Uploaded shards may be uploaded again at the same immutable key. Submitted shards resume polling by their stored batch id. When the Kernel advances the attempt, safely terminal `failed` or `cancelled` shards return to `uploaded` and may be submitted again, while completed and active remote work remains intact. A persisted `cancel_requested` shard must confirm cancellation before the new attempt can resubmit it. Retryable upload, download, propagation `404`, throttling, and server-query failures preserve remote work for a later Harness recovery attempt.

The provider writes `submitting` before the remote call. A crash or network failure after the server accepts a submission but before its batch id is committed creates an irreducible ambiguity; recovery returns `EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS` and never submits the shard again automatically. An operator must reconcile the remote task and provider ledger before retrying.

Caller cancellation sends best-effort cancellation to every known non-terminal batch and retains `cancel_requested` when the remote cancellation cannot be confirmed. Disposal rejects new executions, aborts accepted executions through the same cancellation path, waits for them to settle, then closes the ledger.

## Model Experience

### Evaluator model request

#### What the model sees

Each GLM request receives the frozen checkpoint or Candidate system Prompt and one private sample in the segmentation request format. Raw samples and per-sample outputs remain in OSS, the provider ledger, and Kernel-private evaluation storage. The research Agent sees only the Kernel's aggregate evidence and public decision fields.

#### Token effect

Each `(logical call, sample)` pair consumes one batch request with the configured `maxTokens`. The provider shards by request count and exact UTF-8 bytes, while the Kernel reserves model-call and sample budgets before execution.

#### KV Cache effect

Requests are independent JSONL records. Cache behavior belongs to the remote batch service and is not assumed by Harness accounting.

## Known Limitations and Deferred Work

- JDCloud Batch exposes no reliable per-request progress before terminal status; shard completion is the observable progress unit.
- The provider retains private result JSON in SQLite so recovery does not depend on mutable remote objects. Deployments must protect and retire both the ledger and its OSS prefix together.
- Submission ambiguity requires operator reconciliation because automatic replay could duplicate a paid remote batch.
- This package supplies authoritative execution, not dataset import, scoring policy, Candidate selection, protected redaction, or Goal completion; those remain owned by the Prompt Optimization Kernel and Consumers.
