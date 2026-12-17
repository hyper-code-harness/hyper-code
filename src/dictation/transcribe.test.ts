import { describe, test, expect, afterEach } from 'bun:test';
import { mkTestCtx } from '../_testCtx.entry';

// A fake voice server on a random port stands in for voice-server/serve.ts.
let server: ReturnType<typeof Bun.serve> | null = null;
afterEach(() => { server?.stop(true); server = null; });

function fake(handler: (req: Request) => Response | Promise<Response>) {
    server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: handler });
    return `http://127.0.0.1:${server.port}`;
}

describe('dictation.transcribe', () => {
    test('posts the WAV with engine, language, prompt and the bearer token', async () => {
        let seen: { auth: string | null; q: URLSearchParams; prompt: string | null; bytes: number } | null = null;
        const url = fake(async req => {
            const u = new URL(req.url);
            seen = { auth: req.headers.get('authorization'), q: u.searchParams, prompt: req.headers.get('x-prompt'), bytes: (await req.arrayBuffer()).byteLength };
            return Response.json({ text: 'привет', engine: u.searchParams.get('engine'), ms: 5 });
        });
        const ctx = await mkTestCtx();
        ctx.env.HYPER_VOICE_URL = url;
        ctx.state.registry.secrets.get = async () => 'tok-1';
        const out = await ctx.fns.dictation.transcribe({ wav: new Uint8Array(100), prompt: 'x'.repeat(500), language: 'en' });
        expect(out).toEqual({ text: 'привет', engine: 'whisper.turbo', ms: 5 });
        expect(seen!.auth).toBe('Bearer tok-1');
        expect(seen!.q.get('language')).toBe('en');
        expect(decodeURIComponent(seen!.prompt!).length).toBe(220);
        expect(seen!.bytes).toBe(100);
    });

    test('without a token nothing is sent', async () => {
        let called = false;
        const url = fake(() => { called = true; return Response.json({ text: 'x' }); });
        const ctx = await mkTestCtx();
        ctx.env.HYPER_VOICE_URL = url;
        ctx.state.registry.secrets.get = async () => '';
        await expect(ctx.fns.dictation.transcribe({ wav: new Uint8Array(10) })).rejects.toThrow('no voice server token');
        expect(called).toBe(false);
    });

    test('a server error becomes a thrown error with its message', async () => {
        const url = fake(() => Response.json({ error: 'busy' }, { status: 429 }));
        const ctx = await mkTestCtx();
        ctx.env.HYPER_VOICE_URL = url;
        ctx.state.registry.secrets.get = async () => 't';
        await expect(ctx.fns.dictation.transcribe({ wav: new Uint8Array(10) })).rejects.toThrow('voice server: busy');
    });

    test('POST /dictation/stt returns the text, keeps 429, 502 when the server is down', async () => {
        let busy = false;
        const url = fake(() => busy ? Response.json({ error: 'busy' }, { status: 429, headers: { 'retry-after': '2' } }) : Response.json({ text: 'ok', engine: 'whisper.turbo', ms: 1 }));
        const ctx = await mkTestCtx();
        ctx.env.HYPER_VOICE_URL = url;
        ctx.state.registry.secrets.get = async () => 't';
        const post = () => ctx.fns.procs.http.dispatch({ method: 'POST', url: '/dictation/stt', body: new Uint8Array(10), headers: { 'content-type': 'audio/wav' } } as any);
        const res = await post();
        expect(res.status).toBe(200);
        expect((await res.json()).text).toBe('ok');
        busy = true;
        const b = await post();
        expect(b.status).toBe(429);
        expect(b.headers.get('retry-after')).toBe('2');
        ctx.env.HYPER_VOICE_URL = 'http://127.0.0.1:1';
        expect((await post()).status).toBe(502);
        const wrong = await ctx.fns.procs.http.dispatch({ method: 'POST', url: '/dictation/stt', body: new Uint8Array(10), headers: { 'content-type': 'text/plain' } } as any);
        expect(wrong.status).toBe(415);
    });
});
