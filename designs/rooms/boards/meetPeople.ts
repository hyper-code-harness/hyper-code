/** People panel: lobby (admit/deny), raised hands in order, everyone with mic/cam state and host actions. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const I = (n: string) => ctx.fns.w.icon({ name: n, size: 16 });
    const t = d.parts.tile;
    const stage = `<div class="mt-stage">` + t({ key: "nr", name: "Nikolai", colour: "#5865f2", state: "talk" }) + t({ key: "as", name: "Anna", colour: "#e67e22", state: "muted" })
        + t({ key: "iv", name: "Ivan", colour: "#16a085", hand: 1 }) + t({ key: "lp", name: "Guest (lapop)", colour: "#8e44ad", hand: 2, state: "muted" }) + `</div>`;
    const ava = (n: string, c: string) => `<span class="rm-ava" style="background:${c}">${n[0]}</span>`;
    const person = (k: string, n: string, c: string, note: string, icons: string) => `<div class="mt-prow" ${id("p." + k)}>${ava(n, c)}<div class="mt-pn"><b>${n}</b><span class="mt-dim">${note}</span></div><span class="mt-picons">${icons}</span></div>`;
    const panel = `<div class="mt-ph"><b>People</b>${ctx.fns.w.icon({ name: "x" })}</div>`
        + `<div class="mt-input" style="margin:0" ${id("search")}>${I("magnifying-glass")} Search for people</div>`
        + `<div class="mt-sec">Waiting to join · 1</div>`
        + `<div class="mt-prow" ${id("lobby.guest")}>${ava("Maria (guest)", "#c0392b")}<div class="mt-pn"><b>Maria (guest)</b><span class="mt-dim">via invite link</span></div><span class="mt-mini pri" ${id("lobby.admit")}>Admit</span><span class="mt-mini" ${id("lobby.deny")}>Deny</span></div>`
        + `<div class="mt-sec">Raised hands · 2</div>`
        + person("h.iv", "Ivan", "#16a085", "1st", `<span class="mt-mini" ${id("h.iv.lower")}>Lower</span>`)
        + person("h.lp", "Guest (lapop)", "#8e44ad", "2nd", `<span class="mt-mini" ${id("h.lp.lower")}>Lower</span>`)
        + `<div class="mt-sec">In the meeting · 4</div>`
        + person("nr", "Nikolai (you)", "#5865f2", "Host", I("waveform"))
        + person("as", "Anna", "#e67e22", "", I("microphone-slash") + I("dots-three-vertical"))
        + person("iv", "Ivan", "#16a085", "", I("microphone") + I("dots-three-vertical"))
        + person("lp", "Guest (lapop)", "#8e44ad", "Guest", I("microphone-slash") + I("dots-three-vertical"))
        + `<div class="mt-menu" ${id("pmenu")}><div>${I("push-pin")} Pin</div><div>${I("microphone-slash")} Mute for everyone</div><div>${I("sign-out")} Remove from call</div></div>`;
    return d.board({ title: "Meeting — people & lobby", body: d.parts.meet({ stage, panel, on: ["people", "noise"], caption: "A guest knocks → toast «Maria wants to join» with Admit for everyone with host rights + a badge on People. Hands are listed in the order raised. ⋮ on a person: pin, mute for everyone, remove (host only)." }) });
}
