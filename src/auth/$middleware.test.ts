import { expect, test } from "bun:test";
import middleware from "../$middleware";
import guard from "../http/guardRequest";
import publicOrigin from "../http/publicOrigin";
import frameSignIn from "./frameSignIn";
import page from "./page";

const nik = { id: "nik", email: null, name: "Nik", role: "owner", hasPassword: true, canSignIn: true, configuredAt: 1, createdAt: 1, disabledAt: null };

function context(who: { user: any; required: boolean }): any {
    const ctx: any = { fns: { auth: { currentUser: async () => who }, h2: { redirect: () => null }, settings: { get: async () => ["localhost", "hyper.example"] } }, state: { procs: { http: { server: { server: { requestIP: () => ({ address: "127.0.0.1" }) } } } } } };
    ctx.fns.http = { guardRequest: (o: any) => guard(ctx, null, o), publicOrigin: (o: any) => publicOrigin(ctx, null, o) };
    return ctx;
}

test("sign-in gate redirects HTML and rejects JSON", async () => {
    const ctx = context({ user: null, required: true });
    const html = await middleware(ctx, null, { req: new Request("https://hyper.example/agent/ab", { headers: { accept: "text/html", host: "hyper.example" } }) });
    expect(html?.status).toBe(303);
    expect(html?.headers.get("location")).toBe("/auth/login?next=%2Fagent%2Fab");
    const api = await middleware(ctx, null, { req: new Request("https://hyper.example/api/mobile/v1/agents", { headers: { accept: "application/json", host: "hyper.example" } }) });
    expect(api?.status).toBe(401);
});

test("open instance (no users, or one user without password) is unchanged", async () => {
    expect(await middleware(context({ user: null, required: false }), null, { req: new Request("http://localhost/agent/ab", { headers: { host: "localhost" } }) })).toBeUndefined();
    const session: any = {};
    expect(await middleware(context({ user: nik, required: false }), session, { req: new Request("http://localhost/agent/ab", { headers: { host: "localhost" } }) })).toBeUndefined();
    expect(session.user?.id).toBe("nik");
});

test("setup and login stay reachable before sign-in", async () => {
    const ctx = context({ user: null, required: true });
    expect(await middleware(ctx, null, { req: new Request("http://localhost/auth/setup", { headers: { host: "localhost" } }) })).toBeUndefined();
    expect(await middleware(ctx, null, { req: new Request("https://hyper.example/auth/login", { headers: { host: "hyper.example" } }) })).toBeUndefined();
});

test("signed-in user is attached to the session", async () => {
    const session: any = {};
    await middleware(context({ user: nik, required: true }), session, { req: new Request("https://hyper.example/agent/ab", { headers: { host: "hyper.example" } }) });
    expect(session.user?.id).toBe("nik");
});

test("authenticated cross-origin writes are rejected", async () => {
    const response = await middleware(context({ user: nik, required: true }), null, { req: new Request("https://hyper.example/api/mobile/v1/agents/ab/stop", { method: "POST", headers: { origin: "https://evil.example", host: "hyper.example" } }) });
    expect(response?.status).toBe(403);
});

test("LinkedIn extension POST /li/ext/* with its device bearer passes the origin guard; without it or from a site, 403", async () => {
    const ctx = context({ user: null, required: true });
    const token = "Bearer li_" + "0".repeat(48);
    const ext = (headers: Record<string, string>) => middleware(ctx, null, { req: new Request("https://hyper.example/li/ext/capture", { method: "POST", body: "{}",
        headers: { host: "hyper.example", origin: "chrome-extension://" + "a".repeat(32), "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors", "content-type": "application/json", ...headers } }) });
    expect(await ext({ authorization: token })).toBeUndefined();
    expect((await ext({}))?.status).toBe(403);
    expect((await ext({ authorization: token, origin: "https://evil.example" }))?.status).toBe(403);
});

test("an extension Origin with a bearer does not open the sign-in gate of ordinary routes", async () => {
    const ctx = context({ user: null, required: true });
    const res = await middleware(ctx, null, { req: new Request("https://hyper.example/api/mobile/v1/agents", { method: "POST", body: "{}",
        headers: { host: "hyper.example", origin: "chrome-extension://" + "a".repeat(32), "sec-fetch-site": "cross-site", authorization: "Bearer forged", "content-type": "application/json" } }) });
    expect(res?.status).toBe(401);
});

test("an anonymous frame (canvas tab) gets a break-out sign-in page, not a redirect inside the frame", async () => {
    const ctx = context({ user: null, required: true });
    ctx.fns.auth.frameSignIn = (o: any) => frameSignIn(ctx, null, o);
    ctx.fns.auth.page = (o: any) => page(ctx, null, o);
    ctx.fns.w = { escape: ({ text }: any) => Bun.escapeHTML(text) };
    const res = await middleware(ctx, null, { req: new Request("https://hyper.example/code/tests", { headers: { accept: "text/html", host: "hyper.example", "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin", referer: "https://hyper.example/agent/ab?x=1" } }) });
    expect(res?.status).toBe(401);
    expect(res?.headers.get("location")).toBeNull();
    expect(res?.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    const html = await res!.text();
    expect(html).toContain(`href="/auth/login?next=%2Fagent%2Fab%3Fx%3D1" target="_top"`);
    expect(html).toContain(`target="_blank"`);
    // a top-level page still redirects as before
    const top = await middleware(ctx, null, { req: new Request("https://hyper.example/code/tests", { headers: { accept: "text/html", host: "hyper.example", "sec-fetch-dest": "document" } }) });
    expect(top?.status).toBe(303);
});

test("frame sign-in never returns to another site or to an auth page", async () => {
    const ctx: any = { fns: { auth: {}, w: { escape: ({ text }: any) => Bun.escapeHTML(text) } } };
    ctx.fns.auth.page = (o: any) => page(ctx, null, o);
    for (const referer of ["https://evil.example/agent/ab", "https://hyper.example/auth/login?next=/x", "not a url"]) {
        const html = await frameSignIn(ctx, null, { req: new Request("https://hyper.example/gcal/", { headers: { referer } }) }).text();
        expect(html).toContain(`href="/auth/login?next=%2F" target="_top"`);
    }
});

test("the supervisor's liveness probe answers before sign-in, guards and the database", async () => {
    const ctx = context({ user: null, required: true });
    let asked = 0;
    ctx.fns.auth.currentUser = async () => { asked++; return { user: null, required: true }; };
    ctx.fns.http.guardRequest = async () => { asked++; return new Response("guarded", { status: 403 }); };
    const live = await middleware(ctx, null, { req: new Request("http://127.0.0.1:3010/health/live", { headers: { host: "127.0.0.1:3010" } }) });
    expect(live?.status).toBe(200);
    expect(await live?.text()).toBe("ok");
    expect(live?.headers.get("cache-control")).toBe("no-store");
    const head = await middleware(ctx, null, { req: new Request("http://127.0.0.1:3010/health/live", { method: "HEAD" }) });
    expect(head?.status).toBe(200);
    expect(asked).toBe(0);
    // Only the exact path and only reads: anything else goes through the gate as before.
    const post = await middleware(ctx, null, { req: new Request("http://127.0.0.1:3010/health/live", { method: "POST" }) });
    expect(post?.status).toBe(403);
    const other = await middleware(ctx, null, { req: new Request("http://127.0.0.1:3010/health/live/x") });
    expect(other?.status).toBe(403);
});
