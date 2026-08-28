# @deepseek-ai/dsh-prompt-optimization-autonomy-policy

English | [中文](README.zh.md)

Goal-round admission policy for one configured Prompt Optimization Study. It observes the deterministic Kernel before each automatic round, allows the Agent to choose one of the currently executable atomic actions, defers while Controller ownership or a live Evaluation Job is pending, and blocks when another owner or a recorded Gate rejection requires human intervention.

The policy never chooses a Hypothesis, Candidate, Evaluation, continuation directive, or Gate outcome. It only controls whether the generic Goal Round Driver may wake the same Agent again. Prompt Optimization commit and Evaluation settlement events wake deferred admission so the policy does not poll.

## Composition

```yaml
- id: goal-round-driver
  name: '@deepseek-ai/dsh-goal-round-driver'

- id: prompt-optimization-autonomy-policy
  name: '@deepseek-ai/dsh-prompt-optimization-autonomy-policy'
  config:
    studyId: segmentation-v1
```

## Model Experience

### Autonomous continuation

#### What the model sees

Each allowed continuation is the ordinary `<goal_round>` prompt from `dsh-goal-round-driver`. This package adds no model-visible prompt section or tool schema. A terminal promotion or exhaustion Certificate permits one final round in which the model can re-read the Goal and request completion.

#### Token effect

Zero tokens of its own. Allowed rounds have the token cost documented by `dsh-goal-round-driver`; deferred admission adds no request.

#### KV Cache effect

No direct effect. A newly admitted Goal Round appends through the existing driver and preserves its normal cache behavior.

## Known Limitations and Deferred Work

- The policy controls one configured Study per plugin instance.
- A rejected protected Gate blocks automatic retries only for the exact current Goal revision. An explicit Goal edit or resume creates a new revision and permits a new human-governed attempt.
