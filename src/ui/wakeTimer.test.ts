import { expect, test } from "bun:test";
import render from "./wakeTimer";

const ctx: any = { fns: { w: { escape: ({ text }: any) => String(text) } } };
const said = (wakeAt: number | null, now: number) => /^<span id="wake-timer-eh"(?: data-wake-at="(\d+)")?[^>]*>([^<]*)<\/span>$/.exec(render(ctx, null, { agent: { id: "eh", wakeAt } as any, now }))?.slice(1, 3);

test("the countdown is counted from the given `now` and carries the wake time for the browser to keep ticking; no wake-up says so", () => {
    const now = 1_000_000;
    expect(said(now + 65_000, now)).toEqual([String(now + 65_000), "1m 05s"]);
    expect(said(now + 2 * 3600_000 + 5 * 60_000 + 7_000, now)).toEqual([String(now + 7_507_000), "2h 5m 7s"]);
    expect(said(now + 3 * 86_400_000 + 3600_000, now)).toEqual([String(now + 262_800_000), "3d 1h 0m"]);
    // A wake time already passed counts as zero.
    expect(said(now - 5_000, now)?.[1]).toBe("0m 00s");
    expect(said(null, now)?.[1]).toBe("not scheduled");
});
