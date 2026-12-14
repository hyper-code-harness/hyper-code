// apple-bridge: read-only loopback HTTP bridge to local Apple data. The only process that needs Full Disk Access.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { contactDbs, searchContacts, resolveName } from "./contacts";
import { disclaimOrServe } from "./disclaim";
import * as messages from "./messages";
import * as src from "./sources";
import { SourceError, clamp, home, lib, probe, type Status } from "./util";

export const VERSION = "0.1.0";

type Handler = (q: URLSearchParams) => unknown;

export const routes: Record<string, Handler> = {
    "/messages/recent": messages.recent,
    "/messages/search": messages.search,
    "/messages/chats": messages.chats,
    "/messages/codes": messages.codes,
    "/contacts/search": q => {
        const limit = clamp(q.get("limit"), 20, 1, 500);
        const contacts = searchContacts(q.get("q")?.trim() || null, limit);
        return { count: contacts.length, contacts };
    },
    "/contacts/resolve": q => {
        const handles = String(q.get("handles") ?? "").split(",").map(s => s.trim()).filter(Boolean).slice(0, 200);
        return { names: Object.fromEntries(handles.map(h => [h, resolveName(h)])) };
    },
    "/calls": src.calls,
    "/calendar/events": src.calendarEvents,
    "/reminders": src.reminders,
    "/notes": src.notes,
    "/notes/get": src.note,
    "/safari/history": src.safari,
    "/photos": src.photos,
    "/photos/albums": src.photoAlbums,
    "/voicememos": src.voiceMemos,
    "/screentime": src.screenTime,
    "/mail": src.mail,
};

type Health = { status: Status; detail?: string };

function fileHealth(path: string | null, missing: Status = "not-used"): Health {
    if (!path) return { status: missing };
    const p = probe(path);
    return p === "ok" ? { status: "ok" } : p === "denied" ? { status: "no-fda" } : { status: missing, detail: "not found" };
}

function guard(fn: () => Health): Health {
    try { return fn(); } catch (e) {
        if (e instanceof SourceError) return { status: e.status, detail: e.message };
        return { status: "error", detail: (e as Error).message };
    }
}

/** Status of every source, without reading any content. */
export function health() {
    // TCC.db stays unreadable on newer macOS even with Full Disk Access, so a readable FDA-only source counts too
    // (Photos lives in ~/Pictures and may be readable without FDA, so it does not count).
    const tcc = probe(join(home(), "Library", "Application Support", "com.apple.TCC", "TCC.db")) === "ok";
    const sources: Record<string, Health> = {
        messages: guard(() => fileHealth(messages.chatDb())),
        contacts: guard(() => { const f = contactDbs(); return fileHealth(f[0]!); }),
        calls: guard(() => fileHealth(src.callDb())),
        calendar: guard(() => fileHealth(src.calendarDb())),
        reminders: guard(() => {
            if (!existsSync(lib("Group Containers", "group.com.apple.reminders"))) return { status: "not-used" };
            const s = src.reminderStores();
            return s.length ? fileHealth(s[0]!) : { status: "not-used" };
        }),
        notes: guard(() => fileHealth(src.notesDb())),
        safari: guard(() => fileHealth(src.safariDb())),
        photos: guard(() => fileHealth(src.photosDb())),
        voicememos: guard(() => fileHealth(src.voiceMemoDb())),
        screentime: guard(() => {
            const h = fileHealth(src.knowledgeDb(), "not-available");
            if (h.status !== "ok") return h;
            src.screenTime(new URLSearchParams({ since: "30d", limit: "1" }));
            return h;
        }),
        mail: guard(() => {
            const h = fileHealth(src.mailDb());
            if (h.status === "ok") src.mail(new URLSearchParams({ since: "1d", limit: "1" }));
            return h;
        }),
        findmy: guard(() => { const f = src.findMy(); return { status: f.status as Status, detail: f.detail }; }),
    };
    const fda = tcc || ["messages", "calls", "safari", "notes", "contacts"].some(k => sources[k]?.status === "ok");
    return { ok: true, service: "apple-bridge", version: VERSION, pid: process.pid, fullDiskAccess: fda, sources };
}

function json(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

/** Constant-time bearer check. */
function authorized(req: Request, token: string): boolean {
    const got = req.headers.get("authorization") ?? "";
    const want = `Bearer ${token}`;
    if (got.length !== want.length) return false;
    let diff = 0;
    for (let i = 0; i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
    return diff === 0;
}

/** Request handler; exported for tests. */
export function handle(req: Request, token: string): Response {
    const url = new URL(req.url);
    if (req.method !== "GET") return json({ error: "read-only service: only GET" }, 405);
    if (!authorized(req, token)) return json({ error: "unauthorized" }, 401);
    try {
        if (url.pathname === "/health") return json(health());
        const fn = routes[url.pathname];
        if (!fn) return json({ error: "not found", endpoints: ["/health", ...Object.keys(routes)] }, 404);
        return json(fn(url.searchParams));
    } catch (e) {
        if (e instanceof SourceError) return json({ error: e.message, status: e.status }, e.status === "error" ? 400 : 503);
        console.error(`[apple-bridge] ${url.pathname}: ${(e as Error).message}`);
        return json({ error: (e as Error).message, status: "error" }, 500);
    }
}

if (import.meta.main && disclaimOrServe()) {
    const token = process.env.APPLE_BRIDGE_TOKEN ?? "";
    if (token.length < 24) {
        console.error("[apple-bridge] APPLE_BRIDGE_TOKEN is missing or too short; refusing to start");
        process.exit(2);
    }
    const port = Number(process.env.APPLE_BRIDGE_PORT ?? 47823);
    Bun.serve({ hostname: "127.0.0.1", port, fetch: req => handle(req, token) });
    console.log(`[apple-bridge] ${VERSION} listening on http://127.0.0.1:${port} (read-only, loopback)`);
}
