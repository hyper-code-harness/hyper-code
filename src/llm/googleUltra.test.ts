import { afterEach, describe, expect, test } from "bun:test";
import stream from "./streamGoogleUltra";
import classifyError from "./classifyError";
import toSteps from "./toGoogleInteractionsSteps";
import dpopProof from "./googleUltraDpopProof";
import exchange from "./exchangeGoogleUltraOAuth";
import parseSSE from "./parseSSE";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const cfg = { clientId: "cid", clientSecret: "csec", scopes: "s", baseUrl: "https://g.test/v1beta", models: [], userAgent: "hyper/test",
    authorizeUrl: "https://a.test", tokenUrl: "https://oauth2.test/token", quotaScope: "q", termsUrl: "t" };
async function newKey() {
    const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]) as CryptoKeyPair;
    const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", privateKey) as any;
    return { kty, crv, x, y, d };
}
const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

describe("toGoogleInteractionsSteps", () => {
    test("maps user, assistant, tool calls and results; replays own signature, skips foreign", () => {
        const { system, steps } = toSteps({} as any, null, { modelId: "gemini-4-neon", messages: [
            { role: "system", content: "sys" },
            { role: "user", content: [{ type: "text", text: "hi" }, { type: "image", mimeType: "image/png", data: "AAA" }] },
            { role: "assistant", content: "looking", tool_calls: [{ id: "c1", name: "read", args: { path: "a" }, thoughtSignature: "SIG", thoughtModel: "gemini-4-neon" }] },
            { role: "tool", tool_call_id: "c1", content: "file body" },
            { role: "assistant", content: "", tool_calls: [{ id: "c2", name: "bash", args: {}, thoughtSignature: "OLD", thoughtModel: "other" }] },
        ] });
        expect(system).toBe("sys");
        expect(steps).toEqual([
            { type: "user_input", content: [{ type: "text", text: "hi" }, { type: "image", mime_type: "image/png", data: "AAA" }] },
            { type: "thought", signature: "SIG" },
            { type: "model_output", content: [{ type: "text", text: "looking" }] },
            { type: "function_call", id: "c1", name: "read", arguments: { path: "a" } },
            { type: "function_result", call_id: "c1", name: "read", result: "file body" },
            { type: "thought", signature: "skip_thought_signature_validator" },
            { type: "function_call", id: "c2", name: "bash", arguments: {} },
        ]);
    });
});

describe("googleUltraDpopProof", () => {
    test("ES256 JWT with public JWK only and a verifiable raw signature", async () => {
        const key = await newKey();
        const jwt = await dpopProof({} as any, null, { key, htu: "https://oauth2.test/token", jti: "j1", nonce: "n1", iat: 100 });
        const [h, p, s] = jwt.split(".");
        expect(decode(h!)).toEqual({ typ: "dpop+jwt", alg: "ES256", jwk: { kty: "EC", crv: "P-256", x: key.x, y: key.y } });
        expect(decode(p!)).toEqual({ jti: "j1", nonce: "n1", htm: "POST", htu: "https://oauth2.test/token", iat: 100 });
        const sig = Buffer.from(s!, "base64url");
        expect(sig.length).toBe(64);
        const pub = await crypto.subtle.importKey("jwk", { kty: key.kty, crv: key.crv, x: key.x, y: key.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
        expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, sig, new TextEncoder().encode(`${h}.${p}`))).toBe(true);
    });
});

describe("exchangeGoogleUltraOAuth", () => {
    function mkCtx() {
        const ctx: any = { state: {}, fns: { llm: { googleUltraConfig: async () => cfg, googleUltraDpopProof: (o: any) => dpopProof(ctx, null, o) } } };
        return ctx;
    }
    test("refresh retries once with Google's DPoP nonce and keeps it", async () => {
        const key = await newKey(), proofs: any[] = [];
        globalThis.fetch = (async (_url: string, init: any) => {
            proofs.push(decode(String(init.headers.DPoP).split(".")[1]!));
            expect(init.headers["user-agent"]).toBe("hyper/test");
            return proofs.length === 1
                ? Response.json({ error: "use_dpop_nonce" }, { status: 400, headers: { "dpop-nonce": "N2" } })
                : Response.json({ access_token: "acc", expires_in: 3600, scope: "s" }, { headers: { "dpop-nonce": "N3" } });
        }) as any;
        const tok = await exchange(mkCtx(), null, { grant: "refresh_token", refreshToken: "rt", dpopKey: key, dpopNonce: "N1" });
        expect(proofs.map(p => p.nonce)).toEqual(["N1", "N2"]);
        expect(proofs[0].jti).not.toBe(proofs[1].jti);
        expect(tok).toMatchObject({ access: "acc", refresh: null, dpopNonce: "N3" });
    });
    test("invalid_grant asks to sign in again without leaking the token", async () => {
        globalThis.fetch = (async () => Response.json({ error: "invalid_grant" }, { status: 400 })) as any;
        const e = await exchange(mkCtx(), null, { grant: "refresh_token", refreshToken: "secret-rt", dpopKey: await newKey() }).catch(e => e);
        expect(e.message).toContain("sign in again");
        expect(e.message).not.toContain("secret-rt");
    });
    test("code exchange uses the code hash as jti", async () => {
        let jti = "";
        globalThis.fetch = (async (_u: string, init: any) => { jti = decode(String(init.headers.DPoP).split(".")[1]!).jti; return Response.json({ access_token: "a", refresh_token: "r", id_token: "x.e30.y" }); }) as any;
        await exchange(mkCtx(), null, { grant: "authorization_code", code: "CODE", verifier: "v", redirectUri: "http://127.0.0.1:1/oauth2callback", dpopKey: await newKey() });
        expect(jti).toBe(Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("CODE"))).toString("base64url"));
    });
});

describe("streamGoogleUltra", () => {
    const sse = (...events: any[]) => new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
    function mkCtx(res: Response, seen: any) {
        const ctx: any = { state: {}, env: {} };
        ctx.fns = {
            agent: { buildLlmRequest: async () => ({ system: "sys", messages: [{ role: "user", content: "hi" }] }), wireTools: () => [{ type: "function", name: "read", description: "Read", parameters: { type: "object" }, strict: false }] },
            llm: {
                resolveEndpoint: () => ({ url: "https://g.test/v1beta/interactions:createPerUserQuota", modelId: "gemini-4-neon", provider: "google-ultra", account: "default", kind: "subscription", api: "interactions" }),
                getGoogleUltraOAuthToken: async () => "tok", googleUltraConfig: async () => cfg,
                resolveReasoningEffort: async () => ({ applied: "high" }),
                toGoogleInteractionsSteps: (o: any) => toSteps(ctx, null, o),
                connectFetch: async (o: any) => { seen.url = o.url; seen.init = o.init; return res; },
                parseSSE: (o: any) => parseSSE(ctx, null, o),
                accountAuthHealth: async () => undefined,
                classifyError: (o: any) => ({ kind: "auth", message: `google-ultra ${o.status}` }),
            },
        };
        return ctx;
    }
    test("folds step events into text, thinking, signed tool calls and usage", async () => {
        const seen: any = {}, deltas: any[] = [];
        const res = sse(
            { event_type: "step.start", index: 0, step: { type: "thought" } },
            { event_type: "step.delta", index: 0, delta: { type: "thought_summary", content: { type: "text", text: "plan" } } },
            { event_type: "step.delta", index: 0, delta: { type: "thought_signature", signature: "SI" } },
            { event_type: "step.delta", index: 0, delta: { type: "thought_signature", signature: "G" } },
            { event_type: "step.stop", index: 0 },
            { event_type: "step.start", index: 1, step: { type: "model_output" } },
            { event_type: "step.delta", index: 1, delta: { type: "text", text: "Hello" } },
            { event_type: "step.stop", index: 1 },
            { event_type: "step.start", index: 2, step: { type: "function_call", id: "c1", name: "read" } },
            { event_type: "step.delta", index: 2, delta: { type: "arguments_delta", arguments: "{\"path\":" } },
            { event_type: "step.delta", index: 2, delta: { type: "arguments_delta", arguments: "\"a\"}" } },
            { event_type: "step.stop", index: 2 },
            { event_type: "interaction.completed", interaction: { status: "requires_action", usage: { total_input_tokens: 10, total_cached_tokens: 4, total_output_tokens: 3, total_thought_tokens: 2 } } },
        );
        const out = await stream(mkCtx(res, seen), null, { agent: { id: "a", model: "google-ultra:gemini-4-neon" } as any, onEvent: e => deltas.push(e) });
        expect(out).toEqual({ text: "Hello", thinking: "plan", finishReason: "tool_calls",
            usage: { prompt_tokens: 6, completion_tokens: 5, cache_read_tokens: 4 } as any,
            toolCalls: [{ id: "c1", name: "read", args: { path: "a" }, thoughtSignature: "SIG", thoughtModel: "gemini-4-neon" } as any] });
        const body = JSON.parse(seen.init.body);
        expect(body).toMatchObject({ model: "gemini-4-neon", store: false, stream: true, system_instruction: "sys",
            input: [{ type: "user_input", content: [{ type: "text", text: "hi" }] }], generation_config: { thinking_level: "high", thinking_summaries: "auto" },
            tools: [{ type: "function", name: "read", description: "Read", parameters: { type: "object" } }] });
        expect(seen.init.headers).toMatchObject({ authorization: "Bearer tok", "user-agent": "hyper/test" });
        expect(deltas.map(d => d.type)).toEqual(["thinking_delta", "text_delta", "tool_args_delta", "tool_args_delta"]);
    });
    test("a stream without interaction.completed is an error", async () => {
        const res = sse({ event_type: "step.start", index: 0, step: { type: "model_output" } }, { event_type: "step.delta", index: 0, delta: { type: "text", text: "cut" } });
        await expect(stream(mkCtx(res, {}), null, { agent: { id: "a", model: "google-ultra:gemini-4-neon" } as any })).rejects.toThrow("interaction.completed");
    });
    test("HTTP failure goes through classifyError", async () => {
        const res = new Response(JSON.stringify({ error: { message: "nope" } }), { status: 401 });
        await expect(stream(mkCtx(res, {}), null, { agent: { id: "a", model: "google-ultra:gemini-4-neon" } as any })).rejects.toThrow("google-ultra 401");
    });
    test("sanitizes lone UTF-16 surrogates in steps", () => {
        const { system, steps } = toSteps({} as any, null, {
            modelId: "gemini-4-neon",
            messages: [
                { role: "system", content: "sys\uD800" },
                { role: "user", content: "hi\uDC00there" },
            ],
        });
        expect(system).toBe("sys\uFFFD");
        expect(steps[0].content[0].text).toBe("hi\uFFFDthere");
    });
    test("classifies Google 429 not-on-plan and array-wrapped errors", () => {
        const notOnPlan = classifyError({} as any, null, {
            provider: "google-ultra",
            kind: "subscription",
            status: 429,
            body: JSON.stringify([{ error: { message: "Rate limit exceeded for model x (limit: 0 requests per day)" } }]),
        });
        expect(notOnPlan.kind).toBe("fatal");
        expect(notOnPlan.retryable).toBe(false);

        const upgradeOnly = classifyError({} as any, null, {
            provider: "google-ultra",
            kind: "subscription",
            status: 429,
            body: JSON.stringify({ error: { message: "Quota exceeded. Please upgrade your tier." } }),
        });
        expect(upgradeOnly.kind).toBe("fatal");
        expect(upgradeOnly.retryable).toBe(false);
    });
});
