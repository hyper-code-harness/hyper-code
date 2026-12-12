/**
 * Draws the wake-ups popup of a chat from its model: the list with Run now / Cancel and the form that adds one.
 *
 * The pure half of jobs.wakePopup (docs/draw-functions.md): every word, time and state comes in the model, so a
 * design board or a test draws it with a model written by hand. A row asks "Cancel it / Keep" when its `asking` is
 * set; the form shows only the fields of the chosen repeat (CSS :has on the select), all of them carry a default.
 * @param opts.agentId Chat the buttons and the form act on.
 * @param opts.title Popup title, e.g. "Wake-ups · 2".
 * @param opts.timezone Zone the times are in, shown under the form.
 * @param opts.notice Line above the list: what the last action did; absent = none.
 * @param opts.error Line in the form: why the last add was refused; absent = none.
 * @param opts.rows Active wake-ups, schedules and watches, soonest first.
 * @param opts.draft Values of the add form.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat the buttons and the form act on. */
    agentId: string;
    /** Popup title, e.g. "Wake-ups · 2". */
    title: string;
    /** Zone the times are in, shown under the form. */
    timezone: string;
    /** Line above the list: what the last action did; absent = none. */
    notice?: string;
    /** Line in the form: why the last add was refused; absent = none. */
    error?: string;
    /** Active wake-ups, schedules and watches, soonest first. */
    rows: Array<{
        id: string;
        icon: "alarm" | "repeat" | "eye";
        what: string;
        repeat: string;
        when: string;
        /** Countdown shown while less than an hour is left: the time it fires (ms) and its first text ("12m 05s"). */
        countdown?: { at: number; text: string };
        runLabel: string;
        /** The row asks to confirm Cancel. */
        asking?: boolean;
    }>;
    /** Values of the add form. */
    draft: { prompt: string; repeat: "in" | "at" | "every" | "daily" | "weekdays"; amount: string; unit: "min" | "h" | "d"; at: string; interval: string; time: string };
}): string {
    const w = ctx.fns.w;
    const esc = (text: unknown) => w.escape({ text: String(text ?? "") });
    const act = (params: Record<string, string>) => ({ popup: { method: "jobs.wakePopup", params: { agentId: opts.agentId, ...params } } });
    const row = (r: (typeof opts.rows)[number]) => {
        const buttons = r.asking
            ? w.button({ label: "Cancel it", tone: "danger", size: "sm", action: act({ cancel: r.id }), marks: { action: "cancel-confirm", entity: "trigger", id: r.id } })
              + w.button({ label: "Keep", tone: "ghost", size: "sm", action: act({}), marks: { action: "keep", entity: "trigger", id: r.id } })
            : w.button({ label: r.runLabel, icon: "play", tone: "ghost", size: "sm", action: act({ run: r.id }), marks: { action: "run", entity: "trigger", id: r.id } })
              + w.iconButton({ icon: "x", label: "Cancel", size: 24, action: act({ ask: r.id }), marks: { action: "cancel", entity: "trigger", id: r.id } });
        const countdown = r.countdown ? ` · in <span class="wake-timer" data-wake-at="${r.countdown.at}">${esc(r.countdown.text)}</span>` : "";
        return `<li class="w-wake-row"${r.asking ? " data-asking" : ""} data-entity="trigger" data-id="${esc(r.id)}">${w.icon({ name: r.icon, size: 16 })}
<div class="w-wake-text"><div class="w-wake-what" title="${esc(r.what)}">${esc(r.what)}</div><div class="w-wake-when">${esc(r.repeat)} · ${esc(r.when)}${countdown}</div></div>
<div class="w-wake-actions">${buttons}</div></li>`;
    };
    const list = opts.rows.length
        ? `<ul class="w-wake-list">${opts.rows.map(row).join("")}</ul>`
        : `<p class="text-sm text-muted">Nothing scheduled in this chat.</p>`;
    const d = opts.draft;
    const units = [{ value: "min", label: "minutes" }, { value: "h", label: "hours" }, { value: "d", label: "days" }];
    const intervals = [["5m", "5 minutes"], ["10m", "10 minutes"], ["15m", "15 minutes"], ["30m", "30 minutes"], ["1h", "hour"], ["2h", "2 hours"], ["3h", "3 hours"], ["4h", "4 hours"], ["6h", "6 hours"], ["12h", "12 hours"]].map(([value, label]) => ({ value: value!, label: label! }));
    const repeats = [{ value: "in", label: "Once, in…" }, { value: "at", label: "Once, at…" }, { value: "every", label: "Every…" }, { value: "daily", label: "Every day at…" }, { value: "weekdays", label: "Weekdays at…" }];
    const form = `<form class="w-wake-form" hx-popup="jobs.wakePopup" hx-popup-params="${esc(JSON.stringify({ agentId: opts.agentId }))}" data-form="wake-add">
${w.textarea({ name: "prompt", value: d.prompt, placeholder: "What should the agent do then?", label: "Message to the agent", rows: 2, maxlength: 4000 })}
<div class="w-wake-fields">${w.select({ name: "repeat", options: repeats, value: d.repeat, label: "Repeat" })}
<span data-when="in">${w.input({ name: "amount", type: "number", value: d.amount, min: 1, max: 1000, step: 1, width: "short", label: "Amount" })}${w.select({ name: "unit", options: units, value: d.unit, label: "Unit" })}</span>
<span data-when="at">${w.input({ name: "at", type: "datetime-local", value: d.at, label: "Date and time" })}</span>
<span data-when="every">${w.select({ name: "interval", options: intervals, value: d.interval, label: "Interval" })}</span>
<span data-when="daily weekdays">${w.input({ name: "time", type: "time", value: d.time, label: "Time" })}</span>
${w.button({ label: "Add", icon: "plus", tone: "primary", size: "sm", submit: { name: "action", value: "add" }, marks: { action: "add-wake", entity: "agent", id: opts.agentId } })}</div>
${opts.error ? `<p class="text-xs text-error" role="alert">${esc(opts.error)}</p>` : ""}<p class="text-3xs text-faint">Times are ${esc(opts.timezone)}.</p></form>`;
    const notice = opts.notice ? `<p class="text-xs text-muted" role="status">${esc(opts.notice)}</p>` : "";
    return ctx.fns.ui.popupContent({ title: opts.title, html: `<div class="w-wake">${notice}${list}${form}</div>` });
}
