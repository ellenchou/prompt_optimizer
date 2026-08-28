# dsh-prompt-optimization-evaluator-online

English | [中文](README.zh.md)

This package registers `online_evaluator`, an `online` Prompt Optimization evaluator backend over `ctx.llm`. It freezes the owning Agent's explicit provider, model, output-token limit, optional temperature, and optional reasoning effort; sends private paired inputs through that route; bounds every text response; and appends reconstruction events containing only hashes, Artifact identities, call coordinates, and non-secret route metadata.

The backend defaults to `evidenceGrade: advisory`. Advisory Screen evidence supports low-latency opt_train probes but cannot change a Candidate to `screen_passed` or `screen_rejected`, unlock Top-K, authorize finalist selection, enter protected evaluation, promote a Candidate, or complete a Goal. A trusted development or small-data deployment may configure `evidenceGrade: authoritative`; the registry then uses this backend for promotion-bearing Screen, Selection, dev, and protected work. The model cannot choose or override the configured authority.

## Configuration

- `evidenceGrade`: `advisory` by default; set `authoritative` only when the deployment accepts online calls as promotion-bearing evidence.
- `maxTokens`: positive fallback output-token limit when the Agent route omits one; default `4096`.
- `temperature`: optional value from `0` through `2`, frozen into the durable execution identity.
- `maxOutputBytes`: maximum complete UTF-8 response retained for one call; default `131072`.

The owning Agent must have an explicit provider and model. Preparation fails before Kernel mutation when the route is absent or cannot produce a bounded output-token limit. Recovery uses the exact persisted execution identity and rejects a route that resolves differently.

## Model Experience

### Evaluator model request

#### What the model sees

The selected evaluator model receives one frozen Candidate or checkpoint system Prompt and one private user request containing the trusted samples and required segmentation response format. This request is independent of the research Agent's conversation; the Session log stores only reconstruction hashes, call coordinates, Artifact identities, and non-secret route metadata.

#### Token effect

Each missing baseline or Candidate call incurs a separate online model request. `maxTokens` bounds generated output, while input size depends on the selected private manifest.

#### KV Cache effect

Each paired arm is an independent request. Cache behavior depends on the selected Harness LLM provider and the frozen system Prompt.

## Known Limitations and Deferred Work

- Calls execute sequentially within one Evaluation request.
- Online recovery replays only missing Kernel calls; it does not resume a partially streamed remote response.
- Large authoritative datasets should use a durable batch backend rather than increasing online request size or concurrency.
