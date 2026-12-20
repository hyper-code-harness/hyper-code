# Plan reminders: an agent does not stop silently on an open task

A chat's plan (`session.plan`) has one active task at a time. This page is the rule for what happens when the
agent ends its turn while that task is still active.

## The rule

**The agent judges its own progress; the runtime only refuses a silent stop.** When a turn ends, a plan task is
active, the plan is not paused and the agent is not waiting for anything, the runtime adds a reminder and asks the
model again. The agent then does one of five things:

| the agent… | call |
|---|---|
| keeps working on the task | — |
| finished it | `session.done({ agent, id })` |
| will not do it: not needed, impossible | `session.skip({ agent, id, reason })` |
| is stuck, or needs the person | `session.pausePlan({ agent, reason })` |
| is waiting for something | start the wait, then stop |

The runtime does not count tool calls, compare replies or guess whether work is moving. An earlier version did
(two text replies per task, five per run) and cut off agents that were working and reporting as they went; counting
"any tool call is progress" instead lets an agent repeat one failing command for the whole budget. Only the agent
knows which of the two it is, so it is asked.

## What ends a turn

Every way a turn can end goes through the same check, `agent.planOnStop` (called from `agent.run`):

- a text reply with no tool calls;
- an empty reply (no text, no tool calls);
- a `respondHtml` answer — the HTML is published once, then the reminder follows.

Not checked: a turn stopped by the person (Stop pauses the plan itself), a turn that lost its lease, a turn that
failed with an error, and the observer forks (self-compaction sleep, knowledge and goal sidecars).

The plan is checked before the chat's goal (`agent.checkGoal`): when the agent paused the plan or is waiting, the
goal checker does not push it on either.

## A stop with a wait is not a stop

No reminder while something the agent started will wake it:

| wait | what counts |
|---|---|
| background command or background eval | a `jobs` row of this agent, `kind = exec`, runner `bash` or `attached`, still `running` |
| `agent.wake`, `agent.watch` (once) | a running one-shot schedule: runner `at`, or `watch` whose mode is not `edge` |
| `input.request` | an input of this agent that is `open` or `processing` and was opened after the active task started |
| a delegated child | a direct team child whose delegation is `working` and that is alive: running, queued, or itself waiting on a job or an input |

Not a wait: `agent.cron` and edge watches (they fire for ever), self-compaction sleep jobs, attachment
subscriptions, an input left unanswered from before this task, a child marked `working` that nothing will run
again. A message sent to another agent (`agent.message`) leaves no durable mark either — an agent that waits for
such a reply pauses the plan with that reason, or sets an `agent.watch`.

## The reminder

A service message in the transcript (`role: user`, `message_type: "plan_feedback"`, excluded from the cursor), so
the model sees it and the person's unread cursor does not move:

```text
[plan] You stopped, but plan task "Build the report" (id: report) is still active. Reminder 3 of 20.
…the five ways out, with the calls spelled out for this task id…
After 20 reminders about one task the plan is paused automatically.
```

The first reminder about a task carries the task's instructions. When the model answers with nothing at all, the
previous reminder is rewritten with the new number rather than a second one stacked under it.

## The safety net: 20 reminders

The count is kept per task, in the memory of one `agent.run`. A fresh message from the person resets it; so does
moving to another task. After 20 ignored reminders about one task the runtime pauses the plan itself
(`pauseReason: "limit"`). That is a guard against a model that loops, not a progress meter — an agent that works
and reports never gets near it, because each `done` or `skip` moves to a new task and a new count.

## Skipped tasks

`session.skip` closes a task without doing it: `status: "skipped"`, `skipReason`, `completedAt`. Either the
active task (the next one starts) or a queued one ahead of time. A skipped task is closed for everything that asks
"is this plan finished" — `session.done`'s `complete`, `agent.finishTask`, the team view — and it is never counted
as done: the badge reads `1/3` with "1 skipped" in its title, the list shows it struck through with the reason.
`session.done` refuses a skipped task; the person brings one back with reopen in the plan list.

## Paused plans

| `plan.pauseReason` | set by | card in the chat |
|---|---|---|
| `"agent"` | `session.pausePlan({ agent, reason })` | "The agent paused the plan" + the reason |
| `"limit"` | the runtime after 20 ignored reminders | "Plan paused: reminders ignored" |
| *(none)* | the person: Stop, or tasks edited while the agent is idle | — |

`pausePlan` writes the pause only when the plan is not already paused and the active task is still the one it was
asked about (one compare-and-set on the scratchpad), stops that task's clock, and only then writes the card. The
card is a chat event (`plan_paused`), not a message: it is for the person and never enters the model's context —
the agent that called `pausePlan` knows already. `plan.pauseNote` keeps the reason for the plan list.

A paused plan resumes on the person's next message or on Continue in the plan (`agent.continuePlan`); both, and
`session.done`, `session.skip` of the active task, a reopened task and `agent.retryMember`, clear `pausedAt`,
`pauseReason` and `pauseNote` together.

A delegated child that pauses its plan — itself or by the limit — steers its parent with `blocked`.

## Where it lives

| what | file |
|---|---|
| the decision: none / remind / pause, the waits, the reminder text | `src/agent/planOnStop.ts` |
| where a turn ends | `src/agent/run.ts` (`planStop`) |
| skip a task | `src/session/skip.ts` |
| pause a plan | `src/session/pausePlan.ts` |
| the cards | `src/agent/renderEventHtml.ts` (`plan_paused`, `plan_task_skipped`) |
| what the agent is told | `src/agent/SYSTEM_PROMPT_CORE.txt`, Plans |
| tests | `src/agent/planReminder.test.ts`, `src/session/planSkipPause.test.ts` |
