import { expect, test } from "bun:test";
import redirect from "./redirect";

const nav = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", ...headers } });
const ctx = (h2: unknown) => ({ state: { h2 } }) as unknown as Context;

test("no configured public URL means no redirect, whatever else is set", () => {
    expect(redirect(ctx(undefined), null, { req: nav("http://127.0.0.1:3010/a") })).toBeUndefined();
    expect(redirect(ctx({ port: 3443, redirect: true, publicUrl: null }), null, { req: nav("http://127.0.0.1:3010/a") })).toBeUndefined();
});

test("a page load goes to the configured public URL with its path; other requests stay", () => {
    const h2 = { publicUrl: "https://hyper.example:3443", redirect: true };
    const r = redirect(ctx(h2), null, { req: nav("http://127.0.0.1:3010/rpc/x?y=1") });
    expect(r?.status).toBe(302);
    expect(r?.headers.get("location")).toBe("https://hyper.example:3443/rpc/x?y=1");
    expect(redirect(ctx(h2), null, { req: new Request("http://127.0.0.1:3010/a") })).toBeUndefined();
    expect(redirect(ctx(h2), null, { req: nav("http://127.0.0.1:3010/a", { "x-forwarded-for": "10.0.0.1" }) })).toBeUndefined();
    expect(redirect(ctx({ ...h2, redirect: false }), null, { req: nav("http://127.0.0.1:3010/a") })).toBeUndefined();
});
