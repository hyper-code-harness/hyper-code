#!/usr/bin/env bun
/** Runs Hyper under hyperd (or launchd), applies staged fast-forward updates, and rolls code back when the new child fails health checks. */
import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const runtime = resolve(root, ".runtime");
const pendingPath = resolve(runtime, "update-pending.json");
const receiptPath = resolve(runtime, "update-result.json");
const backupPath = resolve(runtime, "update-database.dump");
const maxBytes = Math.max(1_048_576, Number(process.env.LOG_MAX_BYTES ?? 25 * 1024 * 1024));
const keep = Math.max(1, Math.min(10, Number(process.env.LOG_KEEP ?? 3)));
const port = Number(process.env.PORT ?? 3010);
// A pg_dump before migrations is opt-in: it dumps the WHOLE database (21 GB here, mail and samples included), and the
// server stays down for the many minutes it takes. Without it a failed update rolls back the code, not the database.
export function backupEnabled(env: Record<string, string | undefined> = process.env): boolean {
    return /^(1|true|yes|on)$/i.test(env.HYPER_UPDATE_BACKUP ?? "");
}
let child: any = null;
let stopping = false;

function rotate(path: string, incoming = 0): void {
    let size = 0; try { size = statSync(path).size; } catch {}
    if (size + incoming <= maxBytes) return;
    rmSync(`${path}.${keep}`, { force: true });
    for (let n = keep - 1; n >= 1; n--) if (existsSync(`${path}.${n}`)) renameSync(`${path}.${n}`, `${path}.${n + 1}`);
    if (existsSync(path)) renameSync(path, `${path}.1`);
}
async function pump(stream: ReadableStream<Uint8Array>, path: string): Promise<void> {
    for await (const chunk of stream) { rotate(path, chunk.byteLength); appendFileSync(path, chunk); }
}
// Bun.sql reaches a Unix socket through `?path=/tmp/.s.PGSQL.<port>`; pg_dump/pg_restore (libpq) do not know that
// parameter and refuse the URL, so the pre-update backup failed on every instance with a socket DATABASE_URL.
// libpq names the socket DIRECTORY as `host`, and the port from the URL picks the file inside it.
export function libpqUrl(url: string): string {
    let u: URL; try { u = new URL(url); } catch { return url; }
    const path = u.searchParams.get("path"); if (!path) return url;
    u.searchParams.delete("path");
    const m = /^(.*)\/\.s\.PGSQL\.(\d+)$/.exec(path);
    u.searchParams.set("host", m ? m[1]! || "/" : path);
    if (m && !u.port) u.port = m[2]!;
    return u.toString();
}
function command(argv: string[]): { ok: boolean; output: string } {
    const r = Bun.spawnSync(argv, { cwd: root, env: process.env, stdout: "pipe", stderr: "pipe" });
    return { ok: r.exitCode === 0, output: `${r.stdout.toString()}${r.stderr.toString()}`.trim() };
}
function applyPending(): { old: string; target: string; migrationsChanged: boolean; backedUp: boolean } | null {
    if (!existsSync(pendingPath)) return null;
    const p = JSON.parse(readFileSync(pendingPath, "utf8"));
    const current = command(["git", "rev-parse", "HEAD"]);
    const clean = command(["git", "status", "--porcelain=v1"]);
    if (!current.ok || current.output !== p.old || !clean.ok || clean.output) throw new Error("staged update precondition changed; refusing checkout");
    command(["git", "update-ref", `refs/hyper-update-backups/${p.requestedAt}`, p.old]);
    rmSync(backupPath, { force: true }); // never restore a dump left by an earlier update
    const backedUp = !!p.migrationsChanged && backupEnabled();
    if (backedUp) {
        const dbUrl = process.env.DATABASE_URL; if (!dbUrl) throw new Error("DATABASE_URL is not set (see .env; script/install.sh writes it)");
        const dump = command(["pg_dump", "--format=custom", "--no-owner", "--no-acl", "--file", backupPath, libpqUrl(dbUrl)]);
        if (!dump.ok) throw new Error(dump.output || "database backup failed");
    }
    const reset = command(["git", "reset", "--hard", p.target]);
    if (!reset.ok) throw new Error(reset.output || "git reset failed");
    if (p.lockChanged) {
        const install = command([process.execPath, "install", "--frozen-lockfile"]);
        if (!install.ok) { command(["git", "reset", "--hard", p.old]); command([process.execPath, "install", "--frozen-lockfile"]); throw new Error(install.output || "bun install failed"); }
    }
    return { old: p.old, target: p.target, migrationsChanged: !!p.migrationsChanged, backedUp };
}
async function healthy(timeoutMs = 30_000): Promise<boolean> {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
        if (child && await Promise.race([child.exited.then(() => true), Bun.sleep(250).then(() => false)])) return false;
        try { if ((await fetch(`http://127.0.0.1:${port}/`, { redirect: "manual", signal: AbortSignal.timeout(1500) })).status < 500) return true; } catch {}
        await Bun.sleep(500);
    }
    return false;
}
function start() {
    child = Bun.spawn([process.execPath, "src/$main.ts"], { cwd: root, env: { ...process.env, HYPER_UPDATE_SUPERVISOR: "run-service" }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    void pump(child.stdout as ReadableStream<Uint8Array>, resolve(runtime, "server.log"));
    void pump(child.stderr as ReadableStream<Uint8Array>, resolve(runtime, "server.error.log"));
    return child;
}
async function rollback(update: { old: string; target: string; migrationsChanged: boolean; backedUp: boolean }, reason: string) {
    child?.kill("SIGTERM"); try { await child?.exited; } catch {}
    const reset = command(["git", "reset", "--hard", update.old]);
    command([process.execPath, "install", "--frozen-lockfile"]);
    let database = !update.migrationsChanged ? "not changed" : update.backedUp ? "not restored: backup missing" : "not restored: no backup (HYPER_UPDATE_BACKUP off), new migrations stay applied";
    if (update.backedUp && existsSync(backupPath)) {
        const dbUrl = process.env.DATABASE_URL; if (!dbUrl) throw new Error("DATABASE_URL is not set (see .env; script/install.sh writes it)");
        const restore = command(["pg_restore", "--clean", "--if-exists", "--no-owner", "--no-acl", "--dbname", libpqUrl(dbUrl), backupPath]);
        database = restore.ok ? "restored" : `restore failed: ${restore.output}`;
    }
    writeFileSync(receiptPath, JSON.stringify({ ok: false, ...update, reason, reset: reset.output, database, at: Date.now() }) + "\n", { mode: 0o600 });
    rmSync(pendingPath, { force: true });
    start();
}
// Imported by tests for libpqUrl; the supervisor itself runs only as the entry point.
if (import.meta.main) {
    for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => { stopping = true; child?.kill(signal); });

    let update: { old: string; target: string; migrationsChanged: boolean; backedUp: boolean } | null = null;
    try { update = applyPending(); } catch (error) {
        writeFileSync(receiptPath, JSON.stringify({ ok: false, reason: String(error), at: Date.now() }) + "\n", { mode: 0o600 });
        rmSync(pendingPath, { force: true });
        rmSync(backupPath, { force: true });
    }
    start();
    if (update) {
        if (await healthy()) {
            writeFileSync(receiptPath, JSON.stringify({ ok: true, ...update, at: Date.now() }) + "\n", { mode: 0o600 });
            rmSync(pendingPath, { force: true });
            rmSync(backupPath, { force: true });
        } else await rollback(update, "new server failed health check");
    }
    while (!stopping && child) {
        const code = await child.exited;
        if (stopping) break;
        if (code === 75 && existsSync(pendingPath)) {
            try { update = applyPending(); start(); if (update && await healthy()) { writeFileSync(receiptPath, JSON.stringify({ ok: true, ...update, at: Date.now() }) + "\n", { mode: 0o600 }); rmSync(pendingPath, { force: true }); rmSync(backupPath, { force: true }); } else if (update) await rollback(update, "new server failed health check"); }
            catch (error) { writeFileSync(receiptPath, JSON.stringify({ ok: false, reason: String(error), at: Date.now() }) + "\n", { mode: 0o600 }); rmSync(pendingPath, { force: true }); start(); }
        } else break; // launchd restarts ordinary crashes, preserving its throttle policy.
    }
    process.exit(child?.exitCode ?? 1);
}
