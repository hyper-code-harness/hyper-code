/** What the meeting says by itself: toasts, warnings, recording consent, reconnecting. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const I = (n: string) => ctx.fns.w.icon({ name: n, size: 16 });
    const t = d.parts.tile;
    const stage = `<div class="mt-stage">` + t({ key: "nr", name: "Nikolai (you)", colour: "#5865f2", state: "warn" }) + t({ key: "as", name: "Anna", colour: "#e67e22", state: "talk" })
        + t({ key: "iv", name: "Ivan", colour: "#16a085", state: "muted" }) + t({ key: "lp", name: "Guest (lapop)", colour: "#8e44ad", state: "muted" }) + `</div>`;
    const toast = (k: string, icon: string, text: string, action = "") => `<div class="mt-toast" ${id("toast." + k)}>${I(icon)} <span>${text}</span>${action ? `<b class="mt-link">${action}</b>` : ""}</div>`;
    const toasts = `<div class="mt-toasts">`
        + toast("muted", "microphone-slash", "You're talking, but your mic is off — press <kbd>M</kbd>", "Unmute")
        + toast("rec", "record", "Anna started recording")
        + toast("chat", "chat-teardrop-text", "Ivan: shall we take the demo first?", "Reply")
        + toast("knock", "door-open", "Maria (guest) wants to join", "Admit")
        + toast("transcript", "file-text", "Transcript of the 11:00 recording is ready", "Open") + `</div>`;
    const banner = `<div class="mt-banner" ${id("reconnect")}>${I("wifi-slash")} Reconnecting… your mic and camera will come back by themselves</div>`;
    const confirm = `<div class="mt-dialog" ${id("recConfirm")}><b>Start recording?</b><div class="mt-dim">Everyone will be told. Each person is recorded as separate tracks; a transcript is made after the call.</div><div class="mt-row"><span class="mt-mini" ${id("recConfirm.cancel")}>Cancel</span><span class="mt-mini pri" ${id("recConfirm.start")}>Start</span></div></div>`;
    return d.board({ title: "Meeting — notifications & states", body: d.parts.meet({ stage, overlay: banner + toasts + confirm, on: ["micOff", "noise"], caption: "Toasts stack bottom-left above the bar, 4 s (warnings 8 s), newest at the bottom, one action each. Connection lost → yellow banner on top, controls stay; after 30 s — «Rejoin». Recording asks once, then everyone sees the REC pill." }) });
}
