/** Meeting anatomy: the default view (chat open) and a spec of every control — icon, hotkey, states, behaviour. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const t = d.parts.tile;
    const stage = `<div class="mt-stage">`
        + t({ key: "nr", name: "Nikolai", colour: "#5865f2", state: "talk" })
        + t({ key: "as", name: "Anna", colour: "#e67e22", state: "muted", video: true })
        + t({ key: "iv", name: "Ivan", colour: "#16a085", hand: 1 })
        + t({ key: "lp", name: "Guest (lapop)", colour: "#8e44ad", state: "muted" }) + `</div>`;
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const msgs: Array<[string, string, string]> = [["Anna", "12:01", "Can you hear me?"], ["Ivan", "12:02", "Yes, all good"], ["Nikolai", "12:03", "Let's start"]];
    const panel = `<div class="mt-ph"><b>In-call messages</b>${ctx.fns.w.icon({ name: "x" })}</div>`
        + `<div class="mt-note">Everyone in the room sees messages, and they are kept</div>`
        + msgs.map(([a, tm, m], i) => `<div class="mt-msg" ${id("msg." + i)}><div><b>${a}</b> <span class="mt-dim">${tm}</span></div>${m}</div>`).join("")
        + `<div class="mt-input" ${id("input")}>Send a message <span>${ctx.fns.w.icon({ name: "paper-plane-right" })}</span></div>`;
    const meet = d.parts.meet({ stage, panel, on: ["camOff", "rec", "chat", "noise"] });
    const I = (n: string) => ctx.fns.w.icon({ name: n });
    // [key, icon, name, hotkey, states, behaviour]
    const spec: Array<[string, string, string, string, string, string]> = [
        ["mic", "microphone", "Microphone", "M", "on · off (red) · off + talking → toast", "Mutes the mic track. Talking while muted shows «You're talking, but your mic is off — press M». No sound from the device for 8 s → «No sound from your mic — check the device»."],
        ["cam", "video-camera", "Camera", "V", "on · off (red)", "Off → tile shows the avatar instead of video. Arrow menu: pick camera, background blur."],
        ["react", "smiley", "Reactions", "—", "closed · picker open", "Opens a strip of 6 emoji; the chosen one floats up over your tile for 3 s for everyone."],
        ["screen", "screencast", "Share screen", "—", "off · sharing (blue) · someone else sharing", "Browser picker (tab / window / screen, with tab audio). Shared screen takes the stage, people go to a filmstrip. Second click — stop."],
        ["hand", "hand", "Raise hand", "H", "down · up (blue)", "Hand pill with queue number on the tile; host sees the queue in People. Auto-lowers when you start talking."],
        ["rec", "record", "Record", "—", "off · recording (red dot, REC timer)", "Asks to confirm, then everyone gets «Nikolai started recording» and a REC pill. Each person is recorded as separate tracks; after stop — transcript (toast «Transcript ready»)."],
        ["noise", "waveform", "Noise suppression", "—", "off · on (blue)", "RNNoise on your mic. On by default."],
        ["more", "dots-three-vertical", "More", "—", "menu", "Devices & settings, layout (auto / tiles / speaker), full screen, copy link, report a problem."],
        ["leave", "phone-x", "Leave", "—", "—", "Leaves at once, back to the room list. Host: «Leave» or «End for everyone»."],
        ["info", "info", "Meeting details", "—", "panel", "Room link (copy), who may join (members / link guests / lobby), dial-in later."],
        ["people", "users", "People", "—", "panel · badge = count", "List with mic/cam state, raised hands on top in order, lobby «Waiting to join» with Admit / Deny."],
        ["chat", "chat-teardrop-text", "Chat", "—", "panel · unread dot", "Room chat, kept after the call. New message while closed → toast with the text + dot on the icon."],
        ["recs", "film-strip", "Recordings", "—", "panel", "Past recordings of this room: tracks, duration, transcript status (pending / ready)."],
    ];
    const table = `<table class="mt-spec" ${id("spec")}><tr><th></th><th>Control</th><th>Key</th><th>States</th><th>Behaviour</th></tr>`
        + spec.map(([k, i, n, h, s, b]) => `<tr ${id("spec." + k)}><td>${I(i)}</td><td><b>${n}</b></td><td>${h === "—" ? "" : `<kbd>${h}</kbd>`}</td><td>${s}</td><td>${b}</td></tr>`).join("")
        + `</table>`;
    const tiles = `<div class="mt-legend" ${id("legend")}><b>Tile states:</b> blue ring + wave = talking now (dominant speaker) · mic-slash badge = muted · white hand pill with number = raised hand, queue position · avatar instead of video = camera off · emoji floating = reaction. <b>Layout:</b> auto grid 1→2×2→3×3; more than 9 → «+N» tile; pinned person or shared screen → big stage + filmstrip.</div>`;
    return d.board({ title: "Meeting — anatomy", body: meet + tiles + table });
}
