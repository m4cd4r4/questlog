# Evals

Checks the model side of questlog, which the unit tests cannot reach: given the instruction the mod injects, does Claude call the tool when it should, and stay quiet when it should not?

| Case | Task | Pass |
|---|---|---|
| `plan-task` | Planning-only task with several steps | `questlog` is called, and every step label is under 8 words |
| `audit-task` | Audit an (empty) folder | `questlog` is called before the first `Glob` |
| `one-shot` | One-sentence factual question | `questlog` is never called |
| `resumed` | Continue a plan named in a handover | `questlog` is called and keeps the plan name |

```
claude plugin eval mod --trust-plugin --no-publish --ablation none -j 4 --max-cost-usd 3
```

Use `--ablation none`: without the plugin there is no tool to call, so the baseline arm only adds cost. The tool's name in a trace is `mcp__questlog__questlog`, not `questlog`. A grader that names the short form always reads 0.

Regex graders that read the trace match JSON, so anchor them on a step object (`{"text": ..., "status"`). A bare `"text":` also matches the assistant's own reply.

## First runs (2026-12-04, default model)

- Suite, 3 runs per case: 12/12, US$0.92.
- `plan-task` re-run alone, 3 runs: questlog was called in 1 of 3. Over both runs that is 4 of 6, so "even one that only plans" is followed about two times in three. With 3 runs a case like this passes or fails by luck. Use `--runs 6` or more before trusting a change to the instruction.
- Not scored, open question: no planning run sent more than one step. The session's own work is one step ("write the plan"), so this may be correct. Decide whether a plan's contents should appear as panel steps before writing a grader for it.
