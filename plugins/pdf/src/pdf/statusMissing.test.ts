import { expect, test } from "bun:test";
import marker from "../../../marker/src/marker/status";
import mineru from "../../../mineru/src/mineru/status";

// Without the engines status answers "not installed" instead of throwing ENOENT from spawn. The test makes them
// missing itself — an empty home and a PATH of system folders only — because a developer's machine has them in
// ~/.local/bin, which the inherited PATH names by its absolute path whatever HOME says.
test("marker and mineru status report a missing engine instead of throwing", async () => {
    const saved = { HOME: process.env.HOME, PATH: process.env.PATH };
    process.env.HOME = "/nonexistent-home-for-status-test";
    process.env.PATH = "/usr/bin:/bin";
    try {
        const m = await mineru({} as any, null, {});
        expect(m.installed).toBe(false);
        expect(m.error).toBeTruthy();
        const k = await marker({} as any, null, {});
        expect(k.installed).toBe(false);
    } finally { process.env.HOME = saved.HOME; process.env.PATH = saved.PATH; }
});
