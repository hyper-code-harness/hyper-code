import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import page from "./$route__GET";
import state from "./$route_state_GET";

const stubbed = async (supervised: boolean) => {
    const ctx: any = await mkTestCtx();
    if (supervised) ctx.env.HYPER_UPDATE_SUPERVISOR = "run-service"; else delete ctx.env.HYPER_UPDATE_SUPERVISOR;
    ctx.state.serverStart = 1234;
    ctx.state.registry.update.check = async () => ({ state: "available", current: "a".repeat(40), target: "b".repeat(40), upstream: "origin/main", ahead: 0, behind: 1, clean: true, checkedAt: 0, message: "Update available" });
    ctx.state.registry.git.run = async () => ({ ok: true, stdout: "b1\tfix things\n", stderr: "" });
    ctx.state.registry.auth.csrfForms = async (_c: unknown, _s: unknown, o: { html: string }) => o.html;
    return ctx;
};
const req = new Request("http://localhost/update");

test("the update page carries the loader: native indeterminate progress, an alert slot, no live region of its own, the script", async () => {
    const out: any = await page(await stubbed(true), null, { req, params: {} });
    const html: string = out.main;
    // Native <progress> without a value is indeterminate; it has a name and no fallback text inside.
    expect(html).toMatch(/<progress class="w-spin"[^>]* aria-label="Updating Hyper"><\/progress>/);
    expect(html).not.toMatch(/<progress[^>]* value=/);
    // Hidden until the update starts; the phase text and the live region are separate nodes.
    expect(html).toMatch(/<div data-update-loader hidden>/);
    expect(html).toContain("data-update-phase");
    expect(html).not.toContain("aria-live");        // the page's one polite region belongs to ui/controlScript
    expect(html).not.toContain('role="status"');
    expect(html).toContain('role="alert" data-update-error hidden');
    expect(html).toContain('<script src="/update/update.js"></script>');
    // The form knows the process it was rendered by and the commit it will apply.
    expect(html).toContain('data-update-form data-boot="1234" data-target="' + "b".repeat(40) + '"');
});

test("the update page still has the loader slots when nothing can be applied (a reload after an update says Updated there)", async () => {
    const out: any = await page(await stubbed(false), null, { req, params: {} });
    expect(out.main).not.toContain("data-update-form");
    expect(out.main).toContain("data-update-loader");
});

test("GET /update/state names the process and the commit it runs, never cached", async () => {
    const ctx: any = await stubbed(true);
    ctx.state.registry.git.run = async () => ({ ok: true, stdout: "c".repeat(40) + "\n", stderr: "" });
    const res: Response = await state(ctx, null, { req, params: {} });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ boot: 1234, head: "c".repeat(40) });
});

test("update.js walks the phases in order and says Updated only for the staged commit", async () => {
    const js = await Bun.file(import.meta.dir + "/$script_update.js").text();
    const order = ["Updating Hyper…", "Restarting server…", "Reconnecting…", "Updated"].map(p => js.indexOf(p));
    expect(order.every(i => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(js).toContain("state.head === pending.target");
    expect(js).toContain("if (inFlight) return;");
    expect(js).toContain("x-procs-start");
    // A phase is announced once through the status line; polling never touches it.
    expect(js.match(/hyperAnnounce\?\.\(/g)?.length).toBe(1);
});
