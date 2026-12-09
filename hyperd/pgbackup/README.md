# pgbackup

Continuous backup of a Postgres 18 cluster to S3, written in Bun (WAL-G style): WAL archiving, daily full
backups, retention, a nightly restore test and a warm standby fed from the same repository.
Runs the hyper database of niquola's Mac (`macniquola`) since 2026-12-05.

## Picture

```
Mac (hyper-db :54412)                    S3 niquola/pg/hs/macniquola/hyper          hn-backup (Debian, ZFS)
  archive_command → wal-push  ───────▶   wal/<seg>.zst.enc                 ◀───── wal-fetch (restore_command)
  03:30 backup-push           ───────▶   base/<id>/data.tar.zst.enc + meta.json     standby :5460 (hot_standby, read-only)
  then verify (throwaway      ◀──────▶   verify/last.json                  ◀───── standby-report every 60 s
  cluster: restore + amcheck) then expire  standby/hn-backup.json                    (systemd timer)
  Hyper Dock widget pgbackup  ◀── repo-stats (reads everything above) + pg_stat_archiver
```

## Repository layout (all data objects encrypted)

| object | what |
|---|---|
| `cluster.json` | systemId, segment size, keyCheck (HMAC of the key) — guards against mixing clusters or keys |
| `wal/<24 hex>.zst.enc` | WAL segment, zstd + AES-256-GCM (format PGB2: salt + HKDF per-object key, 64 KB chunks) |
| `base/<id>/data.tar.zst.enc` | `pg_basebackup -Ft -X none` tar stream (includes backup_manifest) |
| `base/<id>/meta.json` | id, systemId, start/stop LSN, startWal, timeline, times, sizes — written only after WAL start..stop is archived |
| `base/<id>/verify.json` | restore test of that backup (same shape as below); shown by backup-list, deleted with the backup by expire |
| `verify/last.json` | last restore test: `{ at, ok, backupId, seconds, restoredTo, replayedLsn, databases, detail }` |
| `standby/<name>.json` | standby report: `{ at, up, inRecovery, replayWal, archiveWal, behindSegments, replayedAt, error }` |

`meta.json`, `verify/` and `standby/` are plain JSON without secrets; everything else needs the key.

## Commands (`bun cli.ts --env FILE <cmd>`)

| command | what |
|---|---|
| `wal-push %p` | archive_command; checks systemId/size, reads back and decrypts after upload |
| `wal-fetch %f %p` | restore_command; exit 0 restored, 1 confirmed absent, 126 real error (on a standby 1, so it retries) |
| `backup-push` | full backup of the cluster PGHOST/PGPORT/PGUSER point to |
| `backup-fetch <id\|LATEST> <dir> [--before T]` | into a new empty dir; appends `archive_mode = off` |
| `backup-list`, `repo-stats` | backups; + bytes under base/ and wal/, verify/last.json, standby reports |
| `verify [id\|LATEST]` | restore test (below); writes verify/last.json, exit 1 on failure |
| `standby-report <name>` | lag of the local standby → standby/<name>.json |
| `expire [--keep-days N] [--dry-run]` | drop backups beyond the window (keeps the newest one older than it) and WAL older than every kept backup |
| `keygen` | 64 hex chars for a new key file |

Env: `PGBACKUP_REPO`, `PGBACKUP_KEY_FILE` (0600), `PGBACKUP_S3_ENDPOINT`, `PGBACKUP_S3_REGION`, `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`, `PGBACKUP_PGBIN`, `PGBACKUP_KEEP_DAYS` (2), `PGBACKUP_CONCURRENCY` (4), `PGBACKUP_PREFETCH` (8),
`PGBACKUP_ZSTD_LEVEL` (3), `PGBACKUP_VERIFY_DIR`, `PGBACKUP_VERIFY_PORT` (54499), `PGBACKUP_VERIFY_PRELOAD`.

## Restore test (`verify`)

1. Removes leftovers of a killed run: only a directory marked `.pgbackup-verify` (stopped first) and `/tmp/pgbv-<uid>-<pid>` of the same OS user (other users' dirs and dirs it cannot remove are skipped, never fail the test)
   of dead processes. A directory without the mark is never touched — the run fails instead.
2. `backup-fetch` into the marked dir, `pg_verifybackup -n` (file checksums against the manifest).
3. Throwaway server: socket only, archive off, own port, `recovery.signal`, restore_command = wal-fetch,
   `recovery_target_action = promote`; replays the whole archive.
4. `pg_amcheck --all` (heap + btree; data checksums are checked on every page read). Same OS as the primary,
   so text btree order matches; bm25 indexes are not checked.
5. Stops the server and deletes everything, also on SIGTERM/SIGINT; result → `base/<id>/verify.json` (next to the
   tested backup) and `verify/last.json`.

Recovery refuses to start when `max_connections`, `max_worker_processes`, `max_locks_per_transaction`, … are lower
than on the primary — keep them equal (first runs failed on exactly that).

## Production: macniquola (Mac)

- Code: pinned copy in `~/.hyper/pgbackup/bin` (update by copying from here after tests pass).
- Config `~/.hyper/pgbackup/` (0700): `hyper.env`, `hyper.key` (also secret://pgbackup/hyper-macniquola-key and
  1Password Personal "pgbackup hyper key (macniquola)"), `pgpass`, `daily.sh`, `push.log`.
- `~/.hyper/hyperdb/data/conf.d/zz-archive.conf`: archive_mode on, archive_timeout 60, archive_command wal-push,
  summarize_wal on. pg_hba: `local replication hyper scram-sha-256`.
- hyperd unit `pgbackup-hyper` runs `daily.sh`: 03:30 backup-push → verify → expire.

## Production: hr (Mac Studio user hr, since 2026-12-06)

Same layout under `/Users/hr/.hyper/pgbackup` (repo `pg/hs/macniquola/hr`, port 54416, verify 54498, unit
`pgbackup-hr` at 03:45), standby `pgbackup-standby@macniquola-hr` :5461. The recipe for every further Hyper:
hypermesh `docs/operations/hyper-db-backup.md`.

## Production: hn-backup warm standby

- Bun `/opt/pgbackup/bun`, code `/opt/pgbackup/code` (root, 644), config `/etc/pgbackup/hyper.env` + `hyper.key`
  (postgres, 0600). Postgres = `/opt/hyperdb/pg18` (same build as the Macs).
- ZFS `backup/data/pg/standby-hyper`, data `/backup/pg/standby-hyper/data`, logs `../log`, Mac's own conf.d
  files moved to `../orig-conf.d`. Settings in `conf.d/zz-standby.conf`: port 5460, localhost + socket
  `/var/run/postgresql`, hot_standby on, restore_command wal-fetch, `recovery_target_timeline = latest`,
  archive off, `cron.launch_active_jobs = off`, limits equal to the primary. pg_hba: local peer (postgres → hyper).
- systemd: `pgbackup-standby-hyper.service` (pg_ctl, `Restart=always` every 60 s, no start limit; ExecStartPre waits
  for the data dir), `pgbackup-standby-report.timer` (every 60 s → standby/hn-backup.json).
- After a reboot the ZFS pool is locked (key only in Hyper: secret://hn-backup/zfs-key). The Hyper cron
  `unlock-standby` (plugin pgbackup, `pgbackup.unlockStandby`, every 5 min) sees `keystatus=unavailable`, pipes the
  key over ssh stdin into `zfs load-key` + `zfs mount -a`; the unit then starts by itself. Tested 2026-12-05 by
  unload-key: standby back and caught up within ~2 min. Needs the Mac's Hyper running.
- Read on the standby only by seqscan for checks (`set enable_indexscan = off`): text btree indexes follow macOS
  collation and BM25 (pg_search) does not work on a standby. People read a ZFS clone → promote → REINDEX.

## Operations

| task | how |
|---|---|
| status | Hyper Dock shield (plugin `~/.hyper/user/pgbackup`), or `bun cli.ts --env … repo-stats` |
| is archiving flowing | `select * from pg_stat_archiver`; `ls pg_wal/archive_status/*.ready \| wc -l` |
| run a restore test now | `cd ~/.hyper/pgbackup && bun bin/cli.ts --env hyper.env verify` (~6 min for 20 GB) |
| restore to a point in time | `backup-fetch LATEST <new dir> --before '<time>'`, then `recovery.signal` + `restore_command` + `recovery_target_time` |
| standby state | `systemctl status pgbackup-standby-hyper`; `journalctl -u pgbackup-standby-report -n 3` |
| after hn-backup reboot | automatic (cron `unlock-standby`); by hand: `pgbackup.unlockStandby({})` in Hyper |
| fail over to the standby | `zfs snapshot` → `pg_ctl promote` → REINDEX text/bm25 indexes → point clients to it (Linux collation) |
| rebuild the standby | stop unit, `zfs destroy -r backup/data/pg/standby-hyper`, `zfs create`, `backup-fetch LATEST`, copy zz-standby.conf / pg_hba / pg_ident, `standby.signal`, start |

## Tests

`PGBIN=~/.hyper/hyperdb/pg18/bin bun test hyperd/pgbackup` — 12 tests: crypto, expire (timelines), archive →
backup → standby → PITR, foreign cluster refused, wrong key, verify (pass, cleanup, foreign dir refused).
Every test removes its temp dirs.

## Known limits

- Tablespaces are not supported (backup-push fails).
- Standby on Linux cannot serve text-index or BM25 queries before promote + REINDEX.
- The standby report is up to ~3 min old in the widget (60 s timer + 2 min cache).
