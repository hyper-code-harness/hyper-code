// End-to-end: two throwaway PG 18 clusters in a temp dir, repo = local directory (or PGBACKUP_TEST_REPO=s3://…).
// primary: archive_command = wal-push → base backup → more writes → standby from backup with restore_command = wal-fetch
// → standby catches up → PITR to a timestamp in a third cluster → counts and md5 match.
// PGBIN defaults to hyperdb/dist/pg18/bin. Run: bun test hyperd/pgbackup/pgbackup.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";

const BIN = process.env.PGBIN ?? resolve(import.meta.dir, "../../hyperdb/dist/pg18/bin");
const CLI = join(import.meta.dir, "cli.ts");
const T = mkdtempSync(join(process.env.PGBACKUP_TEST_DIR ?? tmpdir(), "pgb-"));
const SOCK = T, P1 = 55431, P2 = 55432, P3 = 55433;
const REPO = process.env.PGBACKUP_TEST_REPO ?? join(T, "repo");
const ENV = join(T, "pgbackup.env");

const sh = async (cmd: string[], env: Record<string, string> = {}, cwd?: string) => {
    const p = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    if (code !== 0) throw new Error(`${cmd.join(" ")} → ${code}\n${err}${out}`);
    return out.trim();
};
const psql = (port: number, sql: string) => sh([`${BIN}/psql`, "-h", SOCK, "-p", String(port), "-U", "postgres", "-d", "postgres", "-qAtX", "-c", sql]);
const pgctl = (dir: string, ...a: string[]) => sh([`${BIN}/pg_ctl`, "-D", dir, "-l", `${dir}.log`, "-w", "-t", "120", ...a]);
const conf = (port: number, extra: string) => `port=${port}\nlisten_addresses=''\nunix_socket_directories='${SOCK}'\n${extra}\n`;
const cli = (...a: string[]) => `${process.execPath} ${CLI} --env ${ENV} ${a.join(" ")}`;  // paths without spaces/quotes
const digest = (port: number) => psql(port, "select count(*)||' '||md5(string_agg(id||':'||v, ',' order by id)) from t");

beforeAll(async () => {
    await Bun.write(join(T, "key"), randomBytes(32).toString("hex")); chmodSync(join(T, "key"), 0o600);
    const s3 = REPO.startsWith("s3://") ? ["PGBACKUP_S3_ENDPOINT", "PGBACKUP_S3_REGION", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"].map(k => `${k}=${process.env[k]}`) : [];
    await Bun.write(ENV, [`PGBACKUP_REPO=${REPO}`, `PGBACKUP_KEY_FILE=${join(T, "key")}`, `PGBACKUP_PGBIN=${BIN}`, `PGBACKUP_LOG=1`, ...s3].join("\n"));
    await sh([`${BIN}/initdb`, "-D", `${T}/p`, "-U", "postgres", "-A", "trust", "--data-checksums", "-E", "UTF8", "--locale=C"]);
    await Bun.write(`${T}/p/postgresql.auto.conf`, conf(P1, `wal_level=replica\narchive_mode=on\narchive_timeout=5\narchive_command='${cli("wal-push", "%p")} 2>>${T}/push.log'\nsummarize_wal=on\nmax_wal_size=4GB`));
    await pgctl(`${T}/p`, "start");
}, 120_000);

afterAll(async () => {
    for (const d of ["p", "s", "r"]) await pgctl(`${T}/${d}`, "-m", "immediate", "stop").catch(() => {});
    if (!process.env.PGBACKUP_KEEP) rmSync(T, { recursive: true, force: true });
});

test("archive → backup → warm standby → PITR", async () => {
    await psql(P1, "create table t(id bigserial primary key, v text); insert into t(v) select md5(g::text) from generate_series(1, 200000) g");
    const bp = JSON.parse(await sh([process.execPath, CLI, "--env", ENV, "backup-push"], { PGHOST: SOCK, PGPORT: String(P1), PGUSER: "postgres", PGDATA: `${T}/p` }));
    expect(bp.stored).toBeGreaterThan(0);

    // standby from the backup
    await sh([process.execPath, CLI, "--env", ENV, "backup-fetch", "LATEST", `${T}/s`]);
    await Bun.write(`${T}/s/standby.signal`, "");
    await Bun.write(`${T}/s/postgresql.auto.conf`, conf(P2, `restore_command='${cli("wal-fetch", "%f", "%p")} 2>>${T}/fetch.log'\narchive_mode=off`));
    await pgctl(`${T}/s`, "start");

    await psql(P1, "insert into t(v) select md5(g::text) from generate_series(1, 100000) g");
    await Bun.sleep(1500);
    const target = await psql(P1, "select now()");
    const want = await digest(P1);
    await Bun.sleep(1500);
    await psql(P1, "delete from t where id % 3 = 0; insert into t(v) values ('after')");
    await psql(P1, "select pg_switch_wal()");
    const final = await digest(P1);

    // standby catches up
    let got = "";
    for (let i = 0; i < 60 && got !== final; i++) { await Bun.sleep(1000); got = await digest(P2).catch(() => ""); }
    expect(got).toBe(final);
    expect(await psql(P2, "select pg_is_in_recovery()")).toBe("t");

    // standby-report reaches the standby with PGHOST/PGPORT taken only from an --env file (as on hn-backup)
    const senv = join(T, "standby.env");
    await Bun.write(senv, (await Bun.file(ENV).text()) + `\nPGHOST=${SOCK}\nPGPORT=${P2}\nPGUSER=postgres\n`);
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("PG"))) as Record<string, string>;
    const sp = Bun.spawn([process.execPath, CLI, "--env", senv, "standby-report", "t"], { stdout: "pipe", stderr: "pipe", env: clean });
    const rep = JSON.parse((await new Response(sp.stdout).text()).trim());
    expect(rep.up).toBe(true);
    expect(rep.inRecovery).toBe(true);

    // PITR into a third cluster
    await sh([process.execPath, CLI, "--env", ENV, "backup-fetch", "LATEST", `${T}/r`, "--before", target]);
    await Bun.write(`${T}/r/recovery.signal`, "");
    await Bun.write(`${T}/r/postgresql.auto.conf`, conf(P3, `restore_command='${cli("wal-fetch", "%f", "%p")}'\narchive_mode=off\nrecovery_target_time='${target}'\nrecovery_target_action=promote`));
    await pgctl(`${T}/r`, "start");
    let pitr = "";
    for (let i = 0; i < 60; i++) { if ((await psql(P3, "select pg_is_in_recovery()").catch(() => "t")) === "f") { pitr = await digest(P3); break; } await Bun.sleep(500); }
    expect(pitr).toBe(want);

    // pushing the same segment twice is fine
    const firstWal = (await sh(["ls", `${T}/p/pg_wal`])).split("\n").find(n => /^[0-9A-F]{24}$/.test(n));
    if (firstWal) expect(await sh([process.execPath, CLI, "--env", ENV, "wal-push", `${T}/p/pg_wal/${firstWal}`], {}, `${T}/p`).then(() => "ok", e => String(e))).toBe("ok");
}, 300_000);

test("wal-push refuses a segment of another cluster", async () => {
    await sh([`${BIN}/initdb`, "-D", `${T}/x`, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--locale=C"]);
    const seg = (await sh(["ls", `${T}/x/pg_wal`])).split("\n").find(n => /^[0-9A-F]{24}$/.test(n))!;
    const r = await sh([process.execPath, CLI, "--env", ENV, "wal-push", `${T}/x/pg_wal/${seg}`], {}, `${T}/x`).then(() => "ok", e => String(e));
    expect(r).toMatch(/refusing to mix|system id/);
}, 60_000);

test("wrong key: push refused, fetch fails hard (126) outside standby, soft (1) on a standby", async () => {
    const bad = join(T, "badkey"), envBad = join(T, "bad.env");
    await Bun.write(bad, randomBytes(32).toString("hex")); chmodSync(bad, 0o600);
    await Bun.write(envBad, (await Bun.file(ENV).text()).replace(/PGBACKUP_KEY_FILE=.*/, `PGBACKUP_KEY_FILE=${bad}`));
    const seg = (await sh(["ls", `${T}/p/pg_wal`])).split("\n").filter(n => /^[0-9A-F]{24}$/.test(n)).at(-1)!;
    const push = Bun.spawnSync([process.execPath, CLI, "--env", envBad, "wal-push", `pg_wal/${seg}`], { cwd: `${T}/p`, stderr: "pipe" });
    expect(push.exitCode).toBe(1);
    expect(push.stderr.toString()).toMatch(/key file does not match/);
    const first = (await sh([process.execPath, CLI, "--env", ENV, "backup-list"])).split("\n").map(l => JSON.parse(l))[0].startWal;
    const dir = mkdtempSync(join(T, "f-"));
    const hard = Bun.spawnSync([process.execPath, CLI, "--env", envBad, "wal-fetch", first, "pg_wal/x"], { cwd: dir, stderr: "pipe" });
    expect(hard.exitCode).toBe(126);
    await Bun.write(join(dir, "standby.signal"), "");
    const soft = Bun.spawnSync([process.execPath, CLI, "--env", envBad, "wal-fetch", first, "pg_wal/x"], { cwd: dir, stderr: "pipe" });
    expect(soft.exitCode).toBe(1);
    const missing = Bun.spawnSync([process.execPath, CLI, "--env", ENV, "wal-fetch", "0000000900000000000000AA", "pg_wal/x"], { cwd: dir, stderr: "pipe" });
    expect(missing.exitCode).toBe(1);
    // restored copy must not archive by itself, and restore refuses a non-empty dir
    expect(await Bun.file(`${T}/s/postgresql.auto.conf`).exists()).toBe(true);
    const again = Bun.spawnSync([process.execPath, CLI, "--env", ENV, "backup-fetch", "LATEST", `${T}/s`], { stderr: "pipe" });
    expect(again.stderr.toString()).toMatch(/not empty/);
}, 60_000);

test("verify: restore test passes, writes base/<id>/verify.json + verify/last.json, removes its cluster; refuses a foreign dir", async () => {
    const vdir = join(T, "verify");
    // leftovers of a killed run: marked dir + dead socket dir → cleaned up before the run
    await Bun.write(join(vdir, ".pgbackup-verify"), "1 old\n"); await Bun.write(join(vdir, "junk"), "x");
    const env = { PGBACKUP_VERIFY_DIR: vdir, PGBACKUP_VERIFY_PORT: "55434", PGUSER: "postgres" };
    const out = JSON.parse(await sh([process.execPath, CLI, "--env", ENV, "verify"], env));
    expect(out.ok).toBe(true);
    expect(out.databases).toBeGreaterThan(0);
    expect(await Bun.file(vdir).exists()).toBe(false);
    expect((await sh(["ls", T])).split("\n").includes("verify")).toBe(false);
    const stats = JSON.parse(await sh([process.execPath, CLI, "--env", ENV, "repo-stats"]));
    expect(stats.verify.ok).toBe(true);
    // the result is also attached to the tested backup
    const tested = stats.backups.find((b: any) => b.id === out.backupId);
    expect(tested.verify.ok).toBe(true);
    expect(tested.verify.at).toBe(out.at);
    // a directory that is not ours is never deleted
    await Bun.write(join(vdir, "precious"), "keep");
    await expect(sh([process.execPath, CLI, "--env", ENV, "verify"], env)).rejects.toThrow();
    expect(await Bun.file(join(vdir, "precious")).exists()).toBe(true);
    const fail = JSON.parse(await sh([process.execPath, CLI, "--env", ENV, "repo-stats"])).verify;
    expect(fail.ok).toBe(false);
    rmSync(vdir, { recursive: true, force: true });
}, 300_000);
