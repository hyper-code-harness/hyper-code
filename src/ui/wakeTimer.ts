/**
 * Render the countdown to an agent's next wake-up, or "not scheduled".
 *
 * Reads nothing: the wake time and the clock come in as opts, so a test or a design board draws the countdown as it
 * was at any moment (docs/draw-functions.md). The browser keeps it ticking from `data-wake-at` (ui/wake-timer.js).
 * @param opts.agent Agent whose timer is drawn: its id, and `wakeAt` in ms since epoch when a wake-up is scheduled.
 * @param opts.now Current time in ms since epoch — the countdown is counted from it. @default Date.now()
 */
export default function (ctx: Context, _session: Session | null, opts: {
        /** Agent whose timer is drawn: its id, and `wakeAt` in ms since epoch when a wake-up is scheduled. */ agent: types.agent.Agent;
        /** Current time in ms since epoch — the countdown is counted from it. @default Date.now() */ now?: number }): string {
    const esc = (s: any) => ctx.fns.w.escape({ text: s });
    const wakeAt = Number(opts.agent.wakeAt ?? 0);
    if (!wakeAt) return `<span id="wake-timer-${esc(opts.agent.id)}" class="text-3xs text-faint">not scheduled</span>`;
    const remaining = Math.max(0, wakeAt - (opts.now ?? Date.now()));
    const totalSeconds = Math.ceil(remaining / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const countdown = days ? `${days}d ${hours}h ${minutes}m` : hours ? `${hours}h ${minutes}m ${seconds}s` : `${minutes}m ${String(seconds).padStart(2, '0')}s`;
    return `<span id="wake-timer-${esc(opts.agent.id)}" data-wake-at="${wakeAt}" class="wake-timer inline-block w-[5.5rem] shrink-0 whitespace-nowrap text-right font-mono text-xs font-normal tabular-nums text-subtle" title="${esc(new Date(wakeAt).toLocaleString())}">${esc(countdown)}</span>`;
}
