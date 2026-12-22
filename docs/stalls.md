# Stalls: finding what blocks Hyper

Hyper is one Bun process. When something holds its main thread — a CPU loop in an in-process `eval`, a
`spawnSync`, a huge `JSON.stringify` — every agent, every HTTP request and the worker stop together. The stall
watchdog makes such a hang visible while it happens, names who was running at the time, stops a runaway `eval`,
and keeps the agent that hung the server from starting again by itself after a restart.

## Three layers

| layer | where | what it does |
|---|---|---|
| marks | main thread, `ctx.fns.stall.mark/done` | every hot place writes "I am running" into a slot of a `SharedArrayBuffer` and clears it when done |
| watcher | `src/stall/watcher.entry.ts`, a Bun `Worker` | sees the main thread's heartbeat stop, writes `stall.started` at once with the marks it finds, `stall.ended` with the full duration, a native `sample` after 30 s |
| liveness | `GET /health/live` + hyperd `health` | the supervisor asks Hyper itself every 10 s; after 6 failures it reports (and, with `action: restart`, restarts) |

The watcher lives in another thread on purpose: a stalled main thread cannot report its own stall.

## Marks

A mark is a slot in one of five groups; a full group counts `overflow` and the call goes on unmarked.

| kind | slots | who writes it | label |
|---|---|---|---|
| `tool` | 4 | `tools.call` | tool name, agent id, tool run id, hash of `args.code` |
| `http` | 4 | `procs/http/handle.ts` | `METHOD <route template>` — never the raw URL |
| `turn` | 3 | `agent.buildLlmRequest` | `build request` + agent id |
| `job` | 3 | `cron.runOne`, `jobs.poll` | `cron <task>` / `job <runner>` |
| `sync` | 2 | `procs/repl/typecheck.ts` | `eval typecheck` |

No secrets, no code text, no URLs with query strings: a mark carries names, ids and an 8-hex hash.
Slots use a seqlock (generation odd while writing), so the watcher skips a slot it caught half-written instead
of spinning.

```ts
const token = ctx.fns.stall?.mark?.({ kind: "job", label: `cron ${name}` }) ?? -1;
try { await work(); } finally { ctx.fns.stall?.done?.({ token }); }
```

## Records

`.runtime/stalls/stalls.ndjson` (0600; rotated at 5 MB, keeps `.1`–`.9`):

```json
{"type":"stall.started","since":1798012345678,"at":1798012346690,"pid":46762,"suspects":[{"kind":"tool","label":"eval","agentId":"cbuy","runId":"r_…","codeHash":"9f2c1e07","startedAt":1798012345600}],"load":[7.1,5.2,4.0],"rssMb":812}
{"type":"stall.sample","since":1798012345678,"at":1798012376700,"pid":46762,"file":".runtime/stalls/sample-46762-1798012376700.txt"}
{"type":"stall.ended","since":1798012345678,"at":1798012391200,"pid":46762,"durationMs":45522}
```

- `stall.started` is written the moment the heartbeat has been silent for `thresholdMs`, so it survives a kill.
- `stall.sample` (macOS): one `/usr/bin/sample <pid> 3` after `sampleAfterMs`, at most one per
  `sampleEveryMs`, 10 s timeout, no shell. On Linux a `stall.hint` says how to take a stack by hand.
- A sleeping laptop is not a stall: a wall-clock jump much larger than the monotonic one resets the watch.

Read them from code:

```ts
await ctx.fns.stall.list({ since: Date.now() - 86_400_000 })   // records, newest last
ctx.fns.stall.current({})                                       // enabled, open stall, recent, overflow, lag
ctx.fns.stall.lag({ reset: true })                              // { maxMs, p99Ms } of timer lateness
```

## Actions

- **Runaway eval.** When exactly one `eval` was marked during a stall, its hold time accumulates per tool run.
  Past `abortSuspectAfterMs` (10 s) the main thread stops that run with `tools.abortRun` — the code ends at its
  next `ctx.fns` call (`ctx.signal`) — and the agent's chat gets a card "Stopped eval: it held Hyper for N s".
  Two evals at once: nobody is stopped (`stall.ambiguous` in the log). bash and other tools are never stopped.
- **Quarantine after a restart.** On boot, before the worker starts, `stall.quarantine` reads the newest
  `stall.started` of a previous process that has no `stall.ended`. Agents among its `tool`/`turn` suspects are
  set idle with no queue, their plan is paused (`pauseReason: "stall"`), and their chat gets a card "Hyper was
  restarted after hanging N min" plus a toast. Every other agent continues. A suspect is not a proven culprit:
  quarantine only pauses — a message or Continue resumes the agent. Each stall quarantines once (`kv`
  `stall:quarantined:<pid>:<since>`).

## Liveness and hyperd

`GET /health/live` answers `200 ok` from `src/$middleware.ts` before guards, sign-in and the database: it proves
the event loop turns, nothing more. A hyperd unit checks it continuously with `health`:

```yaml
health:
  http: http://127.0.0.1:3010/health/live
  intervalMs: 10000      # between probes
  timeoutMs: 5000        # one probe
  failures: 6            # in a row before it is unhealthy
  graceMs: 120000        # after ready, before the first probe
  action: report         # or restart
  restartEveryMs: 600000 # at most one health restart per 10 min
  skipIf: /path/to/.runtime/update-pending.json   # pause while this file exists
```

On `failures` hyperd emits one `unhealthy` event, takes a native `sample` of the child and up to three of its
children (macOS, files in the run directory, `health_sample` event), and with `action: restart` kills the run
(`health_restart`) so the restart policy starts it again. A recovered service emits `healthy`.

## Settings (`src/stall/$config.ts`)

| key | default | env |
|---|---|---|
| `enabled` | true | `STALL_ENABLED` |
| `thresholdMs` | 1000 | |
| `beatMs` | 100 | |
| `sampleAfterMs` | 30000 | |
| `sampleEveryMs` | 600000 | |
| `abortSuspectAfterMs` | 10000 | `STALL_ABORT_SUSPECT_AFTER_MS` |
| `quarantine` | true | |

## Limits

- A stall inside unmarked code shows no suspects; the native sample still shows the stack.
- A pure-JS loop that never calls `ctx.fns` is not stopped by `abortRun`; quarantine catches it after the
  restart, and `eval({ background: true })` is the way to run such code.
- `stall.*` and the marks start with the process: changing `$start.ts`, `handle.ts` or `$middleware.ts` needs a
  restart; the health block needs a hyperd restart.

## Files

| file | role |
|---|---|
| `src/stall/$start.ts`, `$stop.ts`, `$config.ts` | buffer, heartbeat, Worker |
| `src/stall/watcher.entry.ts` | the watcher thread |
| `src/stall/mark.ts`, `done.ts` | slots |
| `src/stall/onRecord.ts` | records on the main thread, runaway eval stop |
| `src/stall/quarantine.ts` | boot-time hold of the suspects (called from `agent/$start.ts`) |
| `src/stall/list.ts`, `current.ts`, `lag.ts` | readers |
| `hyperd/Unit.ts`, `hyperd/main.ts` | `health` check |
