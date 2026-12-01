import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../../../../src/_testCtx.entry";

const testCtx = (opts: { env?: Record<string, string> } = {}) => mkTestCtx({ env: { PROCS_PLUGINS: "./plugins", ...opts.env } });

// Two Hypers in one process: "remote" is plain core Hyper with portal trust on and auto-create off; a fake hub
// in front of it signs X-Hn-Assertion for whoever it is told the caller is (as the real hub does from the
// overlay address). "local" has this plugin, with the hub as its only peer. No real network, accounts or LLM.
const AUD = "hn:zlata/studio/hyper";
let issuerServer: ReturnType<typeof Bun.serve>, hub: ReturnType<typeof Bun.serve>, catalog: ReturnType<typeof Bun.serve>;
let issuer = "";
let key: CryptoKeyPair;
let remote: any, local: any;
let caller = "niquola@health-samurai.io";
let chatId = "";
const hubLog: string[] = [];

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
async function assertion(email: string) {
    const now = Math.floor(Date.now() / 1000);
    const head = b64({ alg: "RS256", typ: "JWT", kid: "k1" });
    const body = b64({ iss: issuer, aud: AUD, sub: `p-${email}`, email, name: email.split("@")[0], iat: now, exp: now + 60, hn_device: "dev" });
    const sig = await crypto.subtle.sign({ name: "RSASSA-PKCS1-v1_5" }, key.privateKey, new TextEncoder().encode(`${head}.${body}`));
    return `${head}.${body}.${Buffer.from(sig).toString("base64url")}`;
}

beforeAll(async () => {
    key = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
    const jwk = { ...(await crypto.subtle.exportKey("jwk", key.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
    issuerServer = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(req) {
        const p = new URL(req.url).pathname;
        if (p === "/.well-known/openid-configuration") return Response.json({ issuer, jwks_uri: `${issuer}/jwks` });
        if (p === "/jwks") return Response.json({ keys: [jwk] });
        return new Response("no", { status: 404 });
    } });
    issuer = `http://127.0.0.1:${issuerServer.port}`;

    remote = await testCtx({ env: { HYPER_PORTAL_TRUST: "true", HYPER_PORTAL_AUDIENCE: AUD, HYPER_PORTAL_ISSUER: issuer, HYPER_PORTAL_AUTO_CREATE: "false" } });
    await remote.fns.auth.createUser({ name: "Owner", email: "owner@example.com", password: "password-123" });
    await remote.fns.auth.createUser({ name: "Nik", email: "niquola@health-samurai.io", password: "password-123", role: "owner" });
    await remote.fns.auth.createUser({ name: "Member", email: "member@example.com", password: "password-123" });
    const chat = await remote.fns.agent.start({ model: "mock:echo", title: "Мультики" });
    chatId = chat.id;
    await remote.fns.session.appendMessage({ id: chatId, message: { role: "user", content: "сценарий про моржа" } });
    await remote.fns.session.appendMessage({ id: chatId, message: { role: "assistant", content: "морж готов к съёмке" } });
    await remote.fns.session.appendEvent({ id: chatId, event: { type: "user", text: "сценарий про моржа", messageIdx: 0 } });
    await remote.fns.session.appendEvent({ id: chatId, event: { type: "assistant", text: "морж готов к съёмке" } });

    // The hub: strips any client X-Hn-*, adds the signed assertion for the caller, forwards to the remote Hyper.
    hub = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
        const url = new URL(req.url);
        hubLog.push(`${req.method} ${url.pathname}`);
        const headers: Record<string, string> = {};
        req.headers.forEach((v, k) => { if (!k.startsWith("x-hn-") && k !== "cookie" && k !== "host") headers[k] = v; });
        if (caller) headers["x-hn-assertion"] = await assertion(caller);
        const body = req.method === "GET" ? undefined : await req.arrayBuffer();
        return remote.fns.procs.http.dispatch({ method: req.method, url: `https://hyper.zlata.example${url.pathname}${url.search}`, headers, body });
    } });

    catalog = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch() {
        return Response.json({ version: 1, services: [
            { id: "zlata/studio/hyper", name: "hyper", label: "hyper.zlata", team: "zlata", node: "studio", kind: "hyper", url: "https://hyper.zlata.in.hn.hyper-mesh.xyz", online: true, up: true, mine: true, access: "granted" },
            { id: "cs/node-1/hyper", name: "hyper", label: "hyper.cs", team: "cs", node: "node-1", kind: "hyper", url: "https://hyper.cs.in.hn.hyper-mesh.xyz", online: true, up: true, mine: false, access: "granted" },
            { id: "x/node/git", name: "git", label: "git.x", team: "x", node: "node", kind: "http", url: "https://git.x.in.hn.hyper-mesh.xyz", online: true, up: true, mine: false, access: "granted" },
            { id: "evil/node/hyper", name: "hyper", label: "", team: "evil", node: "node", kind: "hyper", url: "https://evil.example", online: true, up: true, mine: false, access: "granted" },
        ] });
    } });
    local = await testCtx();
    await local.fns.settings.set({ module: "hyperchats", scopeType: "global", key: "peers", value: [{ name: "zlata", url: `http://127.0.0.1:${hub.port}` }] });
    await local.fns.settings.set({ module: "hyperchats", scopeType: "global", key: "catalogUrl", value: `http://127.0.0.1:${catalog.port}/v1/net/catalog?kind=hyper` });
});
afterAll(() => { catalog?.stop(true); hub?.stop(true); issuerServer?.stop(true); });

test("lists and finds chats by title", async () => {
    caller = "niquola@health-samurai.io";
    expect((await local.fns.hyperchats.peers({})).map((p: any) => p.name)).toEqual(["zlata"]);
    const all = await local.fns.hyperchats.chats({ peer: "zlata" });
    expect(all.chats.map((c: any) => c.title)).toContain("Мультики");
    const found = await local.fns.hyperchats.chats({ peer: "zlata", query: "Мульт" });
    expect(found.chats[0].id).toBe(chatId);
});

test("searches messages across chats and opens the place", async () => {
    const hits = await local.fns.hyperchats.search({ peer: "zlata", query: "морж" });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]).toMatchObject({ chat: chatId, title: "Мультики" });
    expect(hits[0].snippet).toContain("**");
    const page = await local.fns.hyperchats.read({ peer: "zlata", chat: chatId });
    expect(page.messages.map((m: any) => m.text)).toEqual(["сценарий про моржа", "морж готов к съёмке"]);
});

test("sends as the signed-in person, idempotently, and gets the agent's reply by cursor", async () => {
    const sent = await local.fns.hyperchats.send({ peer: "zlata", chat: chatId, text: "привет из другого Hyper", key: "k-1" });
    expect(sent.duplicate).toBe(false);
    const again = await local.fns.hyperchats.send({ peer: "zlata", chat: chatId, text: "привет из другого Hyper", key: "k-1" });
    expect(again).toMatchObject({ duplicate: true, messageIdx: sent.messageIdx });
    const users = (await remote.fns.session.getMessages({ id: chatId })).filter((m: any) => m.role === "user" && m.content === "привет из другого Hyper");
    expect(users).toHaveLength(1);
    // Authored by the remote Hyper's own user, not by the remote owner by default.
    const events = await remote.fns.session.getEvents({ id: chatId });
    const nik = (await remote.fns.auth.listUsers({})).find((u: any) => u.email === "niquola@health-samurai.io");
    expect(events.find((e: any) => e.type === "user" && e.text === "привет из другого Hyper").actor).toBe(nik.id);

    // The remote worker is not running in tests: run the turn the way it would.
    const live = remote.state.agent[chatId] ?? await remote.fns.session.load({ id: chatId });
    live.scratchpad = { ...(live.scratchpad ?? {}), mockLLM: { echoUser: true } };
    remote.state.agent[chatId] = live;
    await remote.fns.procs.db.run({ sql: "UPDATE agents SET next_run_at = NULL WHERE id = ?", params: [chatId] });
    await remote.fns.agent.run({ agent: live, userText: "", userMessageAlreadyAppended: true });
    const reply = await local.fns.hyperchats.reply({ peer: "zlata", chat: chatId, after: sent.cursor, waitMs: 5000 });
    expect(reply.done).toBe(true);
    expect(reply.messages[0]).toMatchObject({ role: "user", author: "Nik", text: "привет из другого Hyper" });
    expect(reply.answer?.length).toBeGreaterThan(0);
    const later = await local.fns.hyperchats.reply({ peer: "zlata", chat: chatId, after: reply.next, waitMs: 0 });
    expect(later.messages).toEqual([]);
});

test("a person who is not a user of the remote Hyper gets nothing, and nothing is created there", async () => {
    caller = "stranger@example.com";
    await expect(local.fns.hyperchats.chats({ peer: "zlata" })).rejects.toThrow(/did not let you in/);
    await expect(local.fns.hyperchats.send({ peer: "zlata", chat: chatId, text: "x" })).rejects.toThrow(/did not let you in/);
    expect((await remote.fns.auth.listUsers({ includeDisabled: true })).map((u: any) => u.email)).toEqual(["owner@example.com", "niquola@health-samurai.io", "member@example.com"]);
    caller = "";
    await expect(local.fns.hyperchats.search({ peer: "zlata", query: "морж" })).rejects.toThrow(/did not let you in/);
});

test("a disabled user is cut off at once", async () => {
    caller = "niquola@health-samurai.io";
    const nik = (await remote.fns.auth.listUsers({})).find((u: any) => u.email === caller);
    await remote.fns.auth.setUserDisabled({ id: nik.id, disabled: true });
    await expect(local.fns.hyperchats.chats({ peer: "zlata" })).rejects.toThrow(/did not let you in/);
    await remote.fns.auth.setUserDisabled({ id: nik.id, disabled: false });
});

test("lists the Hypers hypermesh shows this person, only real hypermesh Hyper addresses", async () => {
    const hypers = await local.fns.hyperchats.hypers({ refresh: true });
    expect(hypers.map((h: any) => [h.name, h.url])).toEqual([["zlata", "https://hyper.zlata.in.hn.hyper-mesh.xyz"], ["cs", "https://hyper.cs.in.hn.hyper-mesh.xyz"]]);
    expect((await local.fns.hyperchats.hypers({ query: "CS" })).map((h: any) => h.name)).toEqual(["cs"]);
});

test("read-only SQL for owners of the remote Hyper; members refused; writes fail", async () => {
    caller = "niquola@health-samurai.io";
    const r = await local.fns.hyperchats.sql({ peer: "zlata", sql: "SELECT title FROM agents WHERE id = $1", params: [chatId] });
    expect(r.rows).toEqual([{ title: "Мультики" }]);
    await expect(local.fns.hyperchats.sql({ peer: "zlata", sql: "DELETE FROM agents" })).rejects.toThrow(/zlata:/);
    await expect(local.fns.hyperchats.sql({ peer: "zlata", sql: "SELECT 1) q; COMMIT; DELETE FROM agents; SELECT (1" })).rejects.toThrow(/zlata:/);
    expect(await remote.fns.procs.db.select({ sql: "SELECT id FROM agents WHERE id = ?", params: [chatId] })).toHaveLength(1);
    caller = "member@example.com";
    await expect(local.fns.hyperchats.sql({ peer: "zlata", sql: "SELECT 1" })).rejects.toThrow(/refused: Only owners/);
    expect((await local.fns.hyperchats.chats({ peer: "zlata" })).chats.length).toBeGreaterThan(0);
    caller = "niquola@health-samurai.io";
});

test("sends files, finds them by name and text, downloads them; starts a new chat", async () => {
    caller = "niquola@health-samurai.io";
    const dir = await local.fns.workspace.tmp({ path: "hc-test" });
    const notes = `${dir}/moose-notes.txt`, logo = `${dir}/logo.png`;
    await Bun.write(notes, "moose budget: 17 antlers\nsecond line");
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
    await Bun.write(logo, png);
    const sent = await local.fns.hyperchats.send({ peer: "zlata", chat: chatId, text: "файлы", files: [notes, logo], key: "files-1" });
    expect(sent.files.map((f: any) => f.name)).toEqual(["moose-notes.txt", "logo.png"]);
    expect((await local.fns.hyperchats.send({ peer: "zlata", chat: chatId, text: "файлы", files: [notes, logo], key: "files-1" })).duplicate).toBe(true);

    const hits = await local.fns.hyperchats.search({ peer: "zlata", query: "antlers" });
    const fileHit = hits.find((h: any) => h.kind === "file");
    expect(fileHit).toMatchObject({ peer: "zlata", chat: chatId, file: { name: "moose-notes.txt" } });
    expect(fileHit.snippet).toContain("**antlers**");
    const got = await local.fns.hyperchats.file({ peer: "zlata", chat: chatId, id: fileHit.file.id });
    expect(got.name).toBe("moose-notes.txt");
    expect(await Bun.file(got.path).text()).toBe("moose budget: 17 antlers\nsecond line");

    const page = await local.fns.hyperchats.read({ peer: "zlata", chat: chatId, limit: 5 });
    const withFiles = page.messages.find((m: any) => m.files?.length === 2);
    const image = withFiles.files.find((f: any) => f.name === "logo.png");
    const img = await local.fns.hyperchats.file({ peer: "zlata", chat: chatId, id: image.id });
    expect(new Uint8Array(await Bun.file(img.path).arrayBuffer())).toEqual(png);
    expect(img.mimeType).toBe("image/png");

    const fresh = await local.fns.hyperchats.newChat({ peer: "zlata", title: "Новый из другого Hyper", text: "первое сообщение" });
    expect(fresh.cursor).not.toBeNull();
    expect((await local.fns.hyperchats.chats({ peer: "zlata", query: "Новый из" })).chats[0].id).toBe(fresh.chat);
    expect((await local.fns.hyperchats.read({ peer: "zlata", chat: fresh.chat })).messages[0]).toMatchObject({ role: "user", author: "Nik", text: "первое сообщение" });
});

test("searchAll asks every reachable Hyper and reports the ones it could not enter", async () => {
    caller = "niquola@health-samurai.io";
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
        const u = String(input?.url ?? input);
        if (u.startsWith("https://hyper.cs.")) return new Response("", { status: 401 });
        if (u.startsWith("https://hyper.zlata.")) return Response.json({ hits: [{ kind: "message", agentId: "z1", title: "Zlata chat", messageIdx: 3, role: "user", ts: 1, snippet: "<b>морж</b>" }] });
        return realFetch(input, init);
    }) as typeof fetch;
    try {
        const r = await local.fns.hyperchats.searchAll({ query: "морж" });
        // "zlata" is configured (local hub) and also in the catalog: the configured one wins, one entry.
        expect(r.searched).toEqual(["zlata"]);
        expect(r.skipped).toEqual([{ peer: "cs", reason: expect.stringContaining("did not let you in") }]);
        expect(r.hits.length).toBeGreaterThan(0);
        expect(r.hits.every((h: any) => h.peer === "zlata")).toBe(true);
    } finally { globalThis.fetch = realFetch; }
});

test("only configured peers and only the chat API are reachable", async () => {
    await expect(local.fns.hyperchats.chats({ peer: "nope" })).rejects.toThrow(/unknown peer/);
    // A catalog Hyper is a peer without configuration: the call goes to its hypermesh address (stubbed, no network).
    const realFetch = globalThis.fetch;
    const seen: string[] = [];
    globalThis.fetch = (async (input: any, init?: any) => {
        const u = String(input?.url ?? input);
        if (u.startsWith("https://hyper.cs.")) { seen.push(u); return Response.json({ agents: [{ id: "c1", title: "CS chat" }], hasMore: false }); }
        return realFetch(input, init);
    }) as typeof fetch;
    try { expect((await local.fns.hyperchats.chats({ peer: "cs" })).chats.map((c: any) => c.title)).toEqual(["CS chat"]); }
    finally { globalThis.fetch = realFetch; }
    expect(seen[0]).toStartWith("https://hyper.cs.in.hn.hyper-mesh.xyz/api/mobile/v1/agents?");
    await expect(local.fns.hyperchats.request({ peer: "zlata", path: "/rpc" })).rejects.toThrow(/outside the chat API/);
    await expect(local.fns.hyperchats.request({ peer: "zlata", path: "/api/mobile/v1/../../rpc" })).rejects.toThrow(/outside the chat API/);
    await expect(local.fns.hyperchats.request({ peer: "zlata", path: "/api/mobile/v1/%2e%2e/%2e%2e/rpc" })).rejects.toThrow(/outside the chat API/);
    await expect(local.fns.hyperchats.file({ peer: "zlata", chat: chatId, id: "../x" })).rejects.toThrow(/invalid file id/);
    await local.fns.settings.set({ module: "hyperchats", scopeType: "global", key: "peers", value: [{ name: "evil", url: "http://evil.example" }] });
    await expect(local.fns.hyperchats.chats({ peer: "evil" })).rejects.toThrow(/https hypermesh address/);
});
