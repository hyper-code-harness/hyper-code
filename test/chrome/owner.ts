// Only the worker holds the write end of stdin. Keep cleanup outside its process.
import { rmSync } from "node:fs";
import { dirname, basename, resolve } from "node:path";
import { tmpdir } from "node:os";

const [bin, profile, ...flags] = process.argv.slice(2);
if (!bin || !profile || dirname(resolve(profile)) !== resolve(tmpdir()) || !/^hyper-chrome-[a-zA-Z0-9]+$/.test(basename(profile))) {
    throw new Error("Expected a temporary Chrome profile");
}
try {
    const closed = new Promise<void>(done => {
        process.stdin.once("end", done);
        process.stdin.once("error", () => done());
        process.once("SIGTERM", done);
        process.once("SIGINT", done);
        process.stdin.resume();
    });
    const chrome = Bun.spawn({
        cmd: [bin, ...flags, "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"],
        stdio: ["ignore", "ignore", "ignore"],
    });
    await Promise.race([closed, chrome.exited]);
    process.stdin.destroy();
    if (chrome.exitCode === null && chrome.signalCode === null) {
        chrome.kill("SIGTERM");
        const timer = setTimeout(() => chrome.kill("SIGKILL"), 2000);
        await chrome.exited;
        clearTimeout(timer);
    }
} finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
}
