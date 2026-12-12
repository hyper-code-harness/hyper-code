// The chat's wake-ups in words, the alarm beside the chat input, and the wake-ups popup: list, run, cancel, add.
import { expect, test } from "bun:test";
import { mkDrawCtx, mkTestCtx } from "../_testCtx.entry";

const TZ = "Europe/Lisbon";
// Wed 10 Jun 2026 12:00 in Lisbon (UTC+1).
const NOW = Date.UTC(2026, 5, 10, 11, 0);
const text = async (r: Response) => await r.text();

async function chat() {
    const ctx: any = await mkTestCtx();
    ctx.state.registry.agent.wakeWorker = () => {};
    const a = await ctx.fns.agent.start({ model: "mock:test" });
    return { ctx, id: a.id as string };
}

test("wakeups: words for a wake-up, schedules and a watch, soonest first; the parking alarm is left out", async () => {
    const { ctx, id } = await chat();
    expect(await ctx.fns.jobs.wakeups({ agentId: id })).toEqual([]);
    await ctx.fns.jobs.schedule({ agentId: id, runner: "at", prompt: "Look at the build\nsecond line", nextAt: NOW + 25 * 60_000 });
    await ctx.fns.jobs.schedule({ agentId: id, runner: "cron", prompt: "Morning brief", nextAt: NOW + 20 * 3_600_000, spec: { expression: "0 8 * * *", timezone: TZ } });
    await ctx.fns.jobs.schedule({ agentId: id, runner: "cron", prompt: "Weekly", nextAt: NOW + 5 * 86_400_000, spec: { expression: "0 9 * * 1", timezone: "UTC" } });
    await ctx.fns.jobs.schedule({ agentId: id, runner: "watch", prompt: "Phone rang", nextAt: NOW + 5000, spec: { predicate: "runtime.fn", opts: { name: "phone.incoming" }, everyMs: 5000, mode: "edge" } });
    await ctx.fns.jobs.schedule({ agentId: id, runner: "at", prompt: "Resume after the limit", nextAt: NOW + 60_000, spec: { park: true } });

    const list = await ctx.fns.jobs.wakeups({ agentId: id, now: NOW, timezone: TZ });
    expect(list.map((w: any) => [w.kind, w.icon, w.what, w.repeat, w.when, w.short, w.runLabel])).toEqual([
        ["watch", "eye", "Phone rang", "checks phone.incoming every 5s", "each time it turns true", "5s", "Check now"],
        ["at", "alarm", "Look at the build", "once", "today 12:25", "12:25", "Run now"],
        ["cron", "repeat", "Morning brief", "every day at 08:00", "tomorrow 08:00", "Thu 08:00", "Run now"],
        ["cron", "repeat", "Weekly", "every Monday at 09:00 (UTC)", "Mon 12:00", "Mon 12:00", "Run now"],
    ]);
});

test("badge: a dimmed alarm when nothing is scheduled; the soonest time before the hourglass; an eye when there are only watches", async () => {
    const { ctx, id } = await chat();
    expect(await ctx.fns.jobs.badge({ agentId: id, onlyModel: true })).toEqual({ agentId: id, wake: { icon: "alarm", label: "No wake-ups — click to add one", idle: true } });
    expect(await ctx.fns.jobs.badge({ agentId: id })).toContain("data-idle");
    const watch = await ctx.fns.jobs.schedule({ agentId: id, runner: "watch", prompt: "File appeared", nextAt: Date.now() + 60_000, spec: { predicate: "file.exists", opts: { path: "/tmp/x" }, everyMs: 60_000, mode: "once" } });
    expect(await ctx.fns.jobs.badge({ agentId: id, onlyModel: true })).toEqual({
        agentId: id, wake: { icon: "eye", label: "Watching: checks file /tmp/x every 1 min — click to see, check or cancel" },
    });
    await ctx.fns.jobs.cancel({ id: watch.id });
    await ctx.fns.agent.wake({ id, inMs: 10 * 60_000, prompt: "Ping me" });
    const model = await ctx.fns.jobs.badge({ agentId: id, onlyModel: true });
    expect(model.wake.icon).toBe("alarm");
    expect(model.wake.text).toMatch(/^\d\d:\d\d$/);
    expect(model.wake.label).toMatch(/^Wakes up today \d\d:\d\d: Ping me — click to see, run or cancel$/);
    expect(model.count).toBeUndefined();
    expect(await ctx.fns.jobs.badge({ agentId: id })).toBe(ctx.fns.jobs.badgeDraw(model));
});

test("badgeDraw: alarm button with the time opens the wake-ups popup, then the hourglass", async () => {
    const ctx: any = await mkDrawCtx();
    const html = ctx.fns.jobs.badgeDraw({ agentId: "a1", count: 2, label: "2 jobs running", wake: { icon: "repeat", text: "Mon 09:00", label: "Next run Mon 09:00: Brief" } });
    expect(html).toContain("ph-repeat");
    expect(html).toContain("<span>Mon 09:00</span>");
    expect(html).toContain('hx-popup="jobs.wakePopup"');
    expect(html.indexOf("jobs.wakePopup")).toBeLessThan(html.indexOf("ph-hourglass-medium"));
    expect(html).toContain('hx-popup="jobs.popup"');
    const onlyWake = ctx.fns.jobs.badgeDraw({ agentId: "a1", wake: { icon: "eye", label: "Watching" } });
    expect(onlyWake).toContain("ph-eye");
    expect(onlyWake).not.toContain("hourglass");
});

test("wakePopup: adds once / every / daily / weekdays, refuses bad input with the draft, runs and cancels after asking", async () => {
    const { ctx, id } = await chat();
    const model = (o: any = {}) => ctx.fns.jobs.wakePopup({ agentId: id, onlyModel: true, ...o });

    const empty = await model();
    expect(empty.title).toBe("Wake-ups");
    expect(empty.rows).toEqual([]);
    expect(empty.draft).toMatchObject({ prompt: "", repeat: "in", amount: "30", unit: "min", interval: "1h", time: "09:00" });

    expect((await model({ action: "add", prompt: "  " })).error).toBe("Write what the agent should do then.");
    const bad = await model({ action: "add", prompt: "Brief", repeat: "daily", time: "25:00" });
    expect(bad.error).toBe("Give the time as HH:MM.");
    expect(bad.draft).toMatchObject({ prompt: "Brief", repeat: "daily", time: "25:00" });
    expect((await model({ action: "add", prompt: "x", repeat: "at", at: "2001-01-01T10:00" })).error).toBe("That time has passed — pick a later one.");
    expect((await model({ action: "add", prompt: "x", repeat: "every", interval: "7m" })).error).toBe("Pick an interval from the list.");
    expect(await ctx.fns.jobs.wakeups({ agentId: id })).toEqual([]);

    const added = await model({ action: "add", prompt: "Check the deploy", repeat: "in", amount: "20", unit: "min" });
    expect(added.notice).toBe("Added.");
    expect(added.draft.prompt).toBe("");
    expect(added.rows[0]).toMatchObject({ what: "Check the deploy", repeat: "once", icon: "alarm" });
    expect(added.rows[0].countdown.text).toMatch(/^(19|20)m \d\ds$/);
    await model({ action: "add", prompt: "Hourly", repeat: "every", interval: "15m" });
    await model({ action: "add", prompt: "Standup", repeat: "weekdays", time: "9:30" });
    const rows = await ctx.fns.jobs.wakeups({ agentId: id });
    expect(rows.map((r: any) => r.repeat).sort()).toEqual(["every 15 min", "once", "weekdays at 09:30"]);

    const target = rows.find((r: any) => r.what === "Check the deploy");
    const asking = await model({ ask: target.id });
    expect(asking.rows.find((r: any) => r.id === target.id).asking).toBe(true);
    const html = await text(await ctx.fns.jobs.wakePopup({ agentId: id, ask: target.id }));
    expect(html).toContain("Cancel it");
    expect(html).toContain(`&quot;cancel&quot;:&quot;${target.id}&quot;`);

    const ran = await model({ run: target.id });
    expect(ran.notice).toBe("Running now.");
    expect(Number((await ctx.fns.jobs.get({ id: target.id })).nextAt)).toBeLessThanOrEqual(Date.now());
    const cancelled = await model({ cancel: target.id });
    expect(cancelled.notice).toBe("Cancelled.");
    expect(cancelled.rows.map((r: any) => r.what).sort()).toEqual(["Hourly", "Standup"]);
    expect((await ctx.fns.jobs.get({ id: target.id })).status).toBe("cancelled");
    expect((await model({ cancel: target.id })).notice).toBe("It is no longer scheduled.");
});

test("wakePopup: another person's chat is refused; the drawn popup is the drawn model", async () => {
    const { ctx, id } = await chat();
    const as = (user: any) => { const c = Object.create(ctx); c.session = { kind: "http", user }; return c; };
    await ctx.fns.procs.db.run({ sql: "UPDATE agents SET created_by = 'ann' WHERE id = ?", params: [id] });
    const bob = as({ id: "bob", role: "member" });
    expect(await bob.fns.jobs.canSee({ agentId: id })).toBe(false);
    expect(await bob.fns.jobs.wakePopup({ agentId: id, onlyModel: true })).toBeNull();
    expect(await text(await bob.fns.jobs.wakePopup({ agentId: id }))).toContain("Not your chat.");
    const m = await ctx.fns.jobs.wakePopup({ agentId: id, onlyModel: true, now: NOW });
    expect(await text(await ctx.fns.jobs.wakePopup({ agentId: id, now: NOW }))).toBe(ctx.fns.jobs.wakePopupDraw(m));
});
