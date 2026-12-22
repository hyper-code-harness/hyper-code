# hyperd — process supervisor

hyperd keeps processes running for you and for agents: databases, dev servers, background commands, terminal
sessions. Every process runs under its own small holder, so restarting hyper (or hyperd) does not kill it.
State is in files under `~/.hyper/run/hyperd/` (hyperd may be what starts the database).

## Container shutdown (explicit opt-in)

`HYPERD_SHUTDOWN=stop` makes SIGTERM/SIGINT drain all managed units before the daemon exits.
It disables restarts and write API requests, stops dependents before their `after` dependencies,
and waits for each unit's normal stop timeout/escalation. Dependency cycles drain together.
Without this environment variable, daemon restart/adoption semantics are unchanged.
In this mode a readiness success alone does not reset the crash-loop counter: the process must
survive 10 seconds. Set finite `restart.maxRestarts` explicitly for every container service.

Use an actual PID 1 reaper (for example `tini -- bun /opt/hyperd/main.ts`), not Bun as PID 1.
Set PostgreSQL `stop.signal: SIGINT` and `stop.timeoutMs: 60000` (fast, clean shutdown),
and Docker `stop_grace_period` greater than the sum of all sequential stop budgets plus margin
(for example 150 seconds for a small stack). Readiness is a startup gate; continuous health is the
separate `health` check (see below), which reports and, with `action: restart`, restarts a hung service.
A daemon restart with the opt-in drains services; do not use it for an adoption-only restart.

The API grants arbitrary process execution as the daemon's UID. There is no per-unit UID field.
Never expose its Unix socket over TCP or grant a non-root app access to a root daemon socket.
Mixing PostgreSQL UID 999 and app/browser UID 1000 in one daemon therefore needs a separately
reviewed privilege model; this flag does not solve that problem. Container deployment also needs
Linux validation of browser sandboxing, process reaping, persisted data and actual PG shutdown.

## Chrome graceful shutdown (explicit opt-in)

A process-group SIGTERM is not Chrome's normal browser exit: Chrome may return zero while leaving
`Singleton*` symlinks and `profile.exit_type=SessionEnded`. Use the bundled `hyperd/chrome.ts` supervisor:

```yaml
cmd: [bun, /opt/hyperd/chrome.ts, --, google-chrome, --remote-debugging-port=9222, --user-data-dir=/home/browser/profile]
env:
  CDP_BROWSER_URL: http://127.0.0.1:9222
stop:
  target: process
  timeoutMs: 20000
```

`stop.target` defaults to `group`; `process` sends only the initial stop signal to the wrapper, so
Chrome's renderers are not terminated before `Browser.close`. The wrapper sends CDP `Browser.close`
and waits for Chrome to exit. CDP discovery, websocket connection and browser exit share an 8-second
budget (`CHROME_CLOSE_TIMEOUT_MS`, 100–60000 ms). Failure falls back to the browser leader's SIGTERM;
hyperd's stop deadline still SIGKILLs the entire group, even with `target: process`. Keep the unit's
stop budget larger than the wrapper's. This fallback is bounded, not a guarantee of a clean profile.
The endpoint must be loopback and belong exclusively to this child. Keep existing sandbox flags,
profile and dependency ordering; do not suppress restore warnings or edit crash markers.


## Install

hyperd needs only Bun (≥ 1.3, for PTY) and this checkout. It must be started by the OS, not by hyper,
otherwise it dies with hyper and your services with it.

```bash
bun hyperd/cli.ts install                 # prints the service file for this machine and the commands
bun hyperd/cli.ts install --out /tmp/hd   # writes it to /tmp/hd/com.hyper.<user>-hyperd.plist (or hyperd.service)
```

Targets (`--target`): `launchd-system` (macOS default: `/Library/LaunchDaemons`, runs as your user via
`UserName`, works without a GUI login — needs sudo once), `launchd-user` (`~/Library/LaunchAgents`, only
with a GUI login session), `systemd-user` (Linux default, plus `loginctl enable-linger`), `systemd-system`.
The file uses the bun on PATH, this checkout and your HOME; `install` never runs sudo itself.

One hyperd per user, so the service name says whose it is (the scheme of `com.hyper.<user>`,
`com.hyper.<user>-pf`): launchd label `com.hyper.<user>-hyperd` (both launchd targets), systemd system unit
`hyperd-<user>`, systemd user unit `hyperd` (it already lives in that user's namespace). Several users on
one Mac each get their own daemon, socket and units, and installing one never replaces another's.

macOS, as an administrator, from the directory with the written plist (here for user `ann`):

```bash
sudo install -m 644 -o root -g wheel com.hyper.ann-hyperd.plist /Library/LaunchDaemons/com.hyper.ann-hyperd.plist
sudo launchctl bootstrap system /Library/LaunchDaemons/com.hyper.ann-hyperd.plist
```

A daemon installed before this scheme runs as `com.hyper.hyperd`: `sudo launchctl bootout system/com.hyper.hyperd`,
remove its plist, install the new one — services keep running and the new daemon adopts them.

Linux (user service):

```bash
mkdir -p ~/.config/systemd/user && install -m 644 hyperd.service ~/.config/systemd/user/
loginctl enable-linger $USER && systemctl --user daemon-reload && systemctl --user enable --now hyperd
```

Check, then point hyper at it:

```bash
bun hyperd/cli.ts doctor      # daemon answers, parent is launchd/systemd, unit files valid, a PTY run works
```

In hyper set `jobs.backend` to `hyperd` (Settings, or `settings.set({ module: "jobs", scopeType: "global",
key: "backend", value: "hyperd" })`). Without an installed service hyper starts hyperd itself on first use
(`hyperd.ensure`) — fine for trying it out, not for production. If such a daemon is still running when you
install the service, the service-started copy waits until it exits; stop it with
`kill $(cat ~/.hyper/run/hyperd/hyperd.pid)` (your services keep running and are adopted).

Upgrade: `git pull`, then restart the daemon (`sudo launchctl kickstart -k system/com.hyper.<user>-hyperd` or
`systemctl --user restart hyperd`). Running services keep running: the new daemon adopts them.
Uninstall: the `uninstall` lines printed by `install`; units keep their files in `~/.hyper/units`.

## Services: write a unit file

`~/.hyper/units/<name>.yaml` (also `.json`, `.jsonc`, `.ts` with `export default { ... }`):

```yaml
kind: service                 # service = keep alive | task = run once | session = terminal
cmd: ["bun", "run", "dev"]    # argv, or a string run through bash -lc
cwd: ~/projects/web
env: { PORT: "3000" }         # values are strings — quote numbers
after: [pg-test]              # start once these are ready
ready: { http: "http://127.0.0.1:3000/health" }   # or tcp: 3000 | exec: [...] | log: "listening"
health: { http: "http://127.0.0.1:3000/health/live", action: report }   # optional, while running (docs/stalls.md)
restart: { policy: on-failure, backoffMs: [1000, 30000], maxRestarts: 0 }
stop: { signal: SIGTERM, timeoutMs: 10000 }       # whole process group; SIGKILL after the timeout
logMatch: ["/error/i"]        # emit a log_match event for matching lines
ttlMs: 3600000                # optional: stop after this long
```

Then `hyperd.reload({})` (or `bun hyperd/cli.ts reload`). Unknown keys and wrong types are rejected with the
field name. A file named `web.yaml` is unit `web` unless it sets `name`.


## From an agent (ctx.fns.hyperd.*)

| Call | What it does |
|---|---|
| `status({})` | all units: state, pid, run, last exit |
| `reload({})` | reread unit files, start new services |
| `start / stop / restart({ name })` | control one unit |
| `run({ name, cmd, kind?, cwd?, env?, pty?, ttlMs?, logMatch? })` | transient unit without a file (like `systemd-run`); env is not stored |
| `logs({ name, offset?, limit?, day? })` | output by byte offset; pass `next` to continue; `day` reads an earlier day |
| `send({ name, data })` | input into a pty unit (`"\n"` = Enter) |
| `events({ after, waitMs? })` | event journal: started, ready, exited, restarting, gave_up, log_match … |

Background commands of agents (`bash({ background: true })`, `jobs.start`) run as hyperd task units named
after the job id when the setting `jobs.backend` is `hyperd` (local jobs only; SSH hosts use tmux). Use the
jobs functions for them, not hyperd directly.

States: `waiting` (for after) → `starting` (ready check) → `ready` → `stopping` → `exited` | `failed`;
`backoff` between restarts.

Good to know:

- `run({ env })` keeps env in hyperd's memory only, never on disk. A service restarted by hyperd itself gets it
  again; after a restart of hyperd the next run gets only the unit's own `env`.
- A `task` without a pty gets no stdin (EOF at once). Services and sessions keep stdin for `send`.
- When a process exits, whatever it left in its process group is killed.
- Finished transient units (background jobs) are removed with their logs a day after they ended (`HYPERD_GC_MS`).
- A ready check that never passes leaves the unit in `starting` and emits `unhealthy`; it is not restarted.
- `health` probes a running service every `intervalMs` (10 s) after `graceMs` (2 min): `failures` (6) misses in
  a row emit one `unhealthy` with a native `sample` of the process (macOS), and with `action: restart` kill the
  run so the restart policy starts it again — at most once per `restartEveryMs`. A file named in `skipIf` pauses
  the probe (an update in progress). Details and the Hyper side (`/health/live`, stall records): `docs/stalls.md`.
- Logs are daily, the logrotate way but lazy: on the first write of a new day the writer (the holder for a
  run's `out.log`, hyperd for `events.ndjson`) moves the file to `out.<YYYY-MM-DD>.log` /
  `events.<YYYY-MM-DD>.ndjson` and starts a fresh one. About once an hour hyperd gzips day files that have
  settled (`*.log.gz`) and removes those older than `HYPERD_LOG_KEEP_DAYS` (default 14); a finished run whose
  logs have all expired is removed with its directory. `logs({ day })` reads an earlier day, gzipped or not;
  the answer lists the available `days`. A follower whose offset is past the end of a just-rolled `out.log`
  gets the rest of the rolled file and `next: 0`.
- Not yet: Linux/systemd has unit tests but no live run so far.

## CLI

```
bun hyperd/cli.ts status | reload | start|stop|restart <u> | logs <u> [-f] [--offset N]
                  run <name> [--pty] -- <cmd...> | send <u> <text> | attach <u> | events [-f] [--after N]
                  install [--target T] [--out DIR] | doctor
```

`attach` connects your terminal to a pty unit; detach with Ctrl-\.

## Where things are

- code: `hyperd/` (main.ts daemon, holder.ts, Unit.ts, cli.ts, client.ts), hyper client `src/hyperd/`
- unit files: `~/.hyper/units/` (`HYPERD_UNITS`), state: `~/.hyper/run/hyperd/` (`HYPERD_HOME`)
- per unit: `units/<name>/spec.json`, `state.json`, `run-<n>/out.log` (+ `out.<day>.log[.gz]`), `exit.json`, `pty.sock`
- OS service file: generated by `hyperd/service.ts` (`cli.ts install`); daemon log `~/.hyper/run/hyperd/daemon.log`
- design and plan: `docs/hyperd-design.md`

## Hyper under hyperd: run it through script/run-service.ts

A Hyper unit must use `cmd: ["/opt/homebrew/bin/bun", "script/run-service.ts"]`, not `src/$main.ts`. The UI button
"Update and restart" only stages `.runtime/update-pending.json` and exits 75; `script/run-service.ts` is what applies it
(clean-tree check, `pg_dump` backup when migrations changed and `HYPER_UPDATE_BACKUP=1` — off by default, `git reset --hard <target>`, `bun install`, start, health
check, rollback on failure). hyperd knows nothing about updates and simply restarts the same old code, so with
`src/$main.ts` as the command the instance stays down after an update (crm, 2026-11-12). run-service.ts sets
`HYPER_UPDATE_SUPERVISOR` for its child; without it `/update` hides the button and `POST /update/apply` answers 409
without stopping anything. Its application log goes to `.runtime/server.log` (rotated), not to the hyperd run log.

