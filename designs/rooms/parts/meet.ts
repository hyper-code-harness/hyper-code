/**
 * Google Meet–style meeting frame shared by the meeting boards: dark stage, bottom control bar, optional white side panel.
 * `d.parts.meet({ stage, panel?, on?, overlay?, title?, people? })` — `on` lists controls drawn in their active state
 * (micOff, camOff, screen, hand, rec, noise, react, more, info, people, chat, recs), `overlay` is absolutely placed over the stage.
 */
export default function (ctx: Context, d: types.wireframer.Scope, opts: {
    stage: string; panel?: string; on?: string[]; overlay?: string; title?: string; people?: number; caption?: string;
    /** Left rooms sidebar: open (full list) or collapsed (a thin rail). @default "collapsed" */
    rooms?: "open" | "collapsed";
}): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const on = new Set(opts.on ?? []);
    const ic = (name: string, size: 14 | 16 | 20 = 20) => ctx.fns.w.icon({ name, size });
    const btn = (k: string, icon: string, cls: string, tip: string) => `<span class="mt-btn ${cls}" title="${tip}" ${id("ctrl." + k)}>${ic(icon)}</span>`;
    const ctrls = btn("mic", on.has("micOff") ? "microphone-slash" : "microphone", on.has("micOff") ? "off" : "", "Microphone (M)")
        + btn("cam", on.has("camOff") ? "video-camera-slash" : "video-camera", on.has("camOff") ? "off" : "", "Camera (V)")
        + btn("react", "smiley", on.has("react") ? "sel" : "", "Reactions")
        + btn("screen", "screencast", on.has("screen") ? "sel" : "", "Share screen")
        + btn("hand", "hand", on.has("hand") ? "sel" : "", "Raise hand (H)")
        + btn("rec", "record", on.has("rec") ? "rec on" : "rec", "Record")
        + btn("noise", "waveform", on.has("noise") ? "sel" : "", "Noise suppression")
        + btn("more", "dots-three-vertical", on.has("more") ? "sel" : "", "More")
        + `<span class="mt-btn leave" title="Leave call" ${id("ctrl.leave")}>${ic("phone-x")}</span>`;
    const side = btn("info", "info", "", "Meeting details")
        + btn("invite", "user-plus", on.has("invite") ? "sel" : "", "Invite a guest")
        + btn("people", "users", on.has("people") ? "sel" : "", "People") + `<span class="mt-cnt">${opts.people ?? 4}</span>`
        + btn("agenda", "calendar-blank", on.has("info") ? "sel" : "", "Today")
        + btn("chat", "chat-teardrop-text", on.has("chat") ? "sel" : "", "Chat")
        + btn("recs", "film-strip", on.has("recs") ? "sel" : "", "Recordings");
    const bar = `<div class="mt-bar"><div class="mt-meta" ${id("meta")}>12:04 <span class="mt-sep">|</span> ${opts.title ?? "Daily"}</div>`
        + `<div class="mt-ctrls">${ctrls}</div><div class="mt-side">${side}</div></div>`;
    const rec = on.has("rec") ? `<div class="mt-recpill" ${id("recording")}>${ic("record", 14)} REC 03:12</div>` : "";
    const panel = opts.panel ? `<aside class="mt-panel" ${id("panel")}>${opts.panel}</aside>` : "";
    // the rooms sidebar, dark like the call; collapses to a rail of room icons with people dots
    const C: Record<string, string> = { nr: "#5865f2", as: "#e67e22", iv: "#16a085", mk: "#c0392b", do: "#8e44ad", eo: "#2c3e50" };
    const rooms: Array<[string, string, string, string[]]> = [["mine", "Nikolai's room", "rocket-launch", ["as"]], ["daily", "Daily", "sun-horizon", ["nr", "as", "iv", "lp"]], ["design", "Design", "paint-brush", []], ["ivan", "Ivan's room", "planet", []]];
    const stack = (ps: string[]) => ps.length ? `<span class="rm-stack">` + ps.slice(0, 3).map(p => `<span class="rm-ava xs" style="background:${C[p] ?? "#8e44ad"}">${p.slice(0, 2).toUpperCase()}</span>`).join("") + (ps.length > 3 ? `<span class="rm-more">+${ps.length - 3}</span>` : "") + `</span>` : "";
    const mode = opts.rooms ?? "collapsed";
    const nav = mode === "open"
        ? `<aside class="mt-nav" ${id("nav")}><div class="mt-navh"><b>Health Samurai</b><span ${id("nav.collapse")} title="Collapse ([)">${ic("sidebar-simple", 16)}</span></div>`
            + `<div class="mt-navrow cal" ${id("nav.calendar")}>${ic("calendar-blank", 16)} Calendar</div>`
            + `<div class="mt-navrow" ${id("nav.hall")}><span class="mt-navl">${ic("presentation", 16)} Hall</span><span class="rm-time"><i class="rm-live"></i>All-hands</span></div>`
            + `<div class="mt-navsec">Today</div><div class="mt-navrow live" ${id("nav.today.demo")}><span class="mt-navl"><span class="rm-time"><i class="rm-live"></i>LIVE</span> ${ic("hourglass-medium", 14)} Demo lapop</span>${stack(["nr", "lp", "as"])}</div>`
            + `<div class="mt-navsec">${ic("caret-down", 14)} Engineering</div>`
            + rooms.map(([k, l, i, ps]) => `<div class="mt-navrow${k === "daily" ? " on" : ""}" ${id("nav.room." + k)}><span class="mt-navl">${ic(i, 16)} ${l}</span>${stack(ps)}</div>`).join("")
            + `<div class="mt-navsec">${ic("caret-right", 14)} Sales ${stack(["eo", "mk"])}</div><div class="mt-navsec">${ic("caret-right", 14)} Clinic</div></aside>`
        : `<aside class="mt-rail" ${id("nav")}><span class="mt-rb" ${id("nav.expand")} title="Show rooms ([)">${ic("sidebar-simple", 20)}</span><span class="mt-rb" ${id("nav.calendar")}>${ic("calendar-blank", 20)}</span><span class="mt-rb" title="Hall — All-hands" ${id("nav.hall")}>${ic("presentation", 20)}<i class="mt-rdot live">21</i></span><span class="mt-rsep"></span>`
            + rooms.map(([k, , i, ps]) => `<span class="mt-rb${k === "daily" ? " on" : ""}" ${id("nav.room." + k)}>${ic(i, 20)}${ps.length ? `<i class="mt-rdot">${ps.length}</i>` : ""}</span>`).join("") + `</aside>`;
    const body = `<div class="mt-app">${nav}<div class="mt-main">${rec}${opts.stage}${opts.overlay ?? ""}${bar}</div>${panel}</div>`
        + (opts.caption ? `<div class="mt-caption">${opts.caption}</div>` : "");
    return body;
}
