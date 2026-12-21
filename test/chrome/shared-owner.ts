// Owner of the machine-wide test Chrome (test/chrome/headless.ts sharedChrome()). Detached from whoever started
// it, so it outlives a single test run: every run of every agent on this account borrows the same browser instead
// of launching (and code-signing) its own. It keeps Chrome while any process holds a lease and for an idle period
// after the last one is gone, then stops Chrome, removes the profile and its state file, and exits.
//
// Leases are files <dir>/leases/<pid>; a lease counts while that process is alive. Never port 9222: Chrome picks
// a free port itself (--remote-debugging-port=0) and the owner publishes it in <dir>/state.json.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";

const [bin, dir, ...flags] = process.argv.slice(2);
if (!bin || !dir) throw new Error("usage: shared-owner.ts <chrome> <state dir> [flags…]");
const idleMs = Math.max(5_000, Number(process.env.HYPER_TEST_CHROME_IDLE_MS) || 15 * 60_000);
const profile = join(dir, `profile-${process.pid}`);
const stateFile = join(dir, "state.json");
const leases = join(dir, "leases");
const log = (msg: string) => { try { appendFileSync(join(dir, "owner.log"), `${new Date().toISOString()} ${process.pid} ${msg}\n`); } catch {} };
mkdirSync(leases, { recursive: true });

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; } };

const chrome = Bun.spawn({
    cmd: [bin, ...flags, "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"],
    stdio: ["ignore", "ignore", "ignore"],
});
let finished = false;
const finish = async (why: string) => {
    if (finished) return;
    finished = true;
    log(`stopping: ${why}`);
    try {
        const state = JSON.parse(readFileSync(stateFile, "utf8"));
        if (state.ownerPid === process.pid) rmSync(stateFile, { force: true });
    } catch {}
    if (chrome.exitCode === null && chrome.signalCode === null) {
        chrome.kill("SIGTERM");
        const timer = setTimeout(() => chrome.kill("SIGKILL"), 3000);
        await chrome.exited;
        clearTimeout(timer);
    }
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    process.exit(0);
};
process.once("SIGTERM", () => void finish("SIGTERM"));
process.once("SIGINT", () => void finish("SIGINT"));
chrome.exited.then(() => void finish(`chrome exited (${chrome.exitCode ?? chrome.signalCode})`));

// Publish the port once Chrome is listening.
const portFile = join(profile, "DevToolsActivePort");
const deadline = Date.now() + 20_000;
let port = 0;
while (!port && Date.now() < deadline) {
    if (existsSync(portFile)) port = Number(readFileSync(portFile, "utf8").split("\n")[0]) || 0;
    if (!port) await Bun.sleep(25);
}
if (!port) await finish("Chrome did not open a DevTools port");
writeFileSync(stateFile, JSON.stringify({ port, ownerPid: process.pid, chromePid: chrome.pid, startedAt: Date.now() }));
log(`ready on 127.0.0.1:${port} (idle limit ${idleMs} ms)`);

let lastBusy = Date.now();
for (;;) {
    await Bun.sleep(Math.min(10_000, idleMs / 2));
    let busy = false;
    for (const name of readdirSync(leases)) {
        const pid = Number(name);
        if (Number.isInteger(pid) && pid > 0 && alive(pid)) busy = true;
        else rmSync(join(leases, name), { force: true });
    }
    if (busy) lastBusy = Date.now();
    else if (Date.now() - lastBusy >= idleMs) await finish("idle");
}
