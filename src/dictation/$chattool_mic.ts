// Message box tool: the dictation microphone before send. Shown only when dictation is set up on this instance —
// a token is stored and the voice server answers (dictation.status, cached for a minute so the box stays fast).
// Holding it (or holding Enter) records; /dictation/dictate.js does the recording.
// A failed check is retried soon: one blink of the voice server must not hide the mic for long. A check that hangs
// (a secret lookup waiting on a locked vault) is abandoned after CHECK_MS, so it cannot block every later refresh.
const FRESH_MS = 60_000, RETRY_MS = 5_000, CHECK_MS = 10_000;

async function ready(ctx: Context): Promise<boolean> {
    const st = ((ctx.state as any).dictation ??= {});
    const refresh = () => (st.pending ??= Promise.race([ctx.fns.dictation.status({}), Bun.sleep(CHECK_MS).then(() => { throw new Error("timeout"); })])
        .then(s => { st.ready = s.ok && s.tokenSet && s.engines.some(e => e.available); st.at = Date.now(); })
        .catch(() => { st.ready = false; st.at = Date.now(); })
        .finally(() => { st.pending = null; }));
    if (st.at === undefined) await Promise.race([refresh(), Bun.sleep(1000)]);
    else if (Date.now() - st.at > (st.ready ? FRESH_MS : RETRY_MS)) refresh().catch(() => {});
    return !!st.ready;
}

export default {
    order: 10,
    async render(ctx: Context): Promise<string | null> {
        if (!(await ready(ctx))) return null;
        return ctx.fns.w.iconButton({ icon: "microphone", label: "Hold to dictate — or just hold Enter", attrs: { "data-dictate-mic": true, "data-dictate-tool": true } });
    },
} satisfies types.chat.Tool;
