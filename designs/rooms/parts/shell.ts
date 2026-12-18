/**
 * Frame shared by the room screens. One space; rooms live on floors (a floor = a team).
 * Sidebar: calendar and today on top, then floors — mine open with its rooms, the others folded to one line.
 * Who sits in a room is a light avatar stack at the right of its row.
 * `d.parts.shell({ title, body, active?, right? })`. Titles may hold icon markup; the board caption gets the plain text.
 */
export default function (ctx: Context, d: types.wireframer.Scope, opts: { title: string; body: string; active?: string; right?: string; modal?: string; collapsed?: boolean }): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const ic = (name: string) => ctx.fns.w.icon({ name });
    // [key, time, title, temporary?, people inside now — non-empty means the meeting is live]
    const today: Array<[string, string, string, boolean, string[]]> = [["demo", "14:00", "Demo lapop", true, ["nr", "lp", "as"]], ["daily2", "16:00", "Daily", false, []], ["patient", "17:30", "Visit: Ivanova", true, []]];
    type P = [initials: string, colour: string];
    const C = { nr: ["NR", "#5865f2"], as: ["AS", "#e67e22"], iv: ["IV", "#16a085"], mk: ["MK", "#c0392b"], do: ["DO", "#8e44ad"], eo: ["EO", "#2c3e50"], pk: ["PK", "#d35400"], ts: ["TS", "#27ae60"], lp: ["GL", "#8e44ad"] } as Record<string, P>;
    // floors: [key, name, open?, rooms: [key, name, icon, people]]
    const floors: Array<[string, string, boolean, Array<[string, string, string, string[]]>]> = [
        ["dev", "Engineering", true, [
            ["mine", "Nikolai's room", "rocket-launch", ["nr", "as"]],
            ["daily", "Daily", "sun-horizon", ["iv", "mk", "do"]],
            ["design", "Design", "paint-brush", []],
        ]],
        ["sales", "Sales", false, [["sales", "Meeting room", "handshake", ["eo"]], ["coffee", "Coffee break", "coffee", ["pk", "ts"]]]],
        ["clinic", "Clinic", false, [["exam", "Reception", "first-aid-kit", []]]],
    ];
    const stack = (ps: string[]) => ps.length ? `<span class="rm-stack">` + ps.slice(0, 3).map(p => `<span class="rm-ava xs" style="background:${C[p][1]}">${C[p][0]}</span>`).join("") + (ps.length > 3 ? `<span class="rm-more">+${ps.length - 3}</span>` : "") + `</span>` : "";
    const row = (k: string, cls: string, inner: string, extra = "") => `<div class="rm-room${opts.active === k ? " on" : ""}${cls}" ${id(k)}><span class="rm-ic">${inner}</span>${extra}</div>`;
    const floor = ([k, name, open, rooms]: (typeof floors)[number]) => {
        const all = rooms.flatMap(r => r[3]);
        const head = `<div class="rm-floor" ${id("floor." + k)}><span class="rm-ic">${ic(open ? "caret-down" : "caret-right")} ${name}</span>${open ? "" : stack(all)}</div>`;
        return head + (open ? rooms.map(([rk, l, icon, ps]) => row(rk, " in", `${ic(icon)} ${l}`, stack(ps))).join("") + row(`floor.${k}.new`, " in add", `${ic("plus")} Room`) : "");
    };
    let side = `<aside class="rm-side" ${id("sidebar")}><div class="rm-side-h rm-sech" ${id("space.title")}>Health Samurai <span title="Collapse ([)" ${id("collapse")}>${ic("sidebar-simple")}</span></div>`
        + row("calendar", " rm-cal", `${ic("calendar-blank")} Calendar`)
        + row("hall", " rm-hall", `${ic("presentation")} Hall<span class="rm-hall-ev"><i class="rm-live"></i>All-hands</span>`, `<span class="rm-more">21</span>`)
        + row("building", "", `${ic("buildings")} Building`)
        + `<div class="rm-sec">Today</div>`
        + today.map(([k, t, l, tmp, ps]) => row("today." + k, ps.length ? " live" : "", `<span class="rm-time">${ps.length ? '<i class="rm-live"></i>LIVE' : t}</span>${ic(tmp ? "hourglass-medium" : "sun-horizon")} ${l}`, stack(ps))).join("")
        + `<div class="rm-sec rm-sech">Floors <span ${id("floor.new")} title="New floor">${ic("plus")}</span></div>`
        + floors.map(floor).join("")
        + `<div class="rm-me" ${id("me")}><span class="rm-ava">NR</span> Nikolai <span class="rm-dim">· in my room</span></div></aside>`;
    // collapsed: a rail with only what is active now — live meetings of today and rooms where someone sits
    if (opts.collapsed) {
        const live = today.filter(t => t[4].length).map(([k, , l, , ps]) => [`today.${k}`, "hourglass-medium", l, ps] as const);
        const busy = floors.flatMap(([, , , rs]) => rs).filter(r => r[3].length).map(([k, l, icon, ps]) => [k, icon, l, ps] as const);
        const item = ([k, icon, l, ps]: readonly [string, string, string, readonly string[]], isLive = false) =>
            `<div class="rl-item${opts.active === k ? " on" : ""}${isLive ? " live" : ""}" title="${l} — ${ps.length} inside" ${id("rail." + k)}>${ctx.fns.w.icon({ name: icon, size: 20 })}`
            + `<i class="rl-n">${ps.length}</i></div>`;
        side = `<aside class="rl" ${id("sidebar")}><div class="rl-btn" title="Expand ([)" ${id("rail.expand")}>${ctx.fns.w.icon({ name: "sidebar-simple", size: 20 })}</div>`
            + `<div class="rl-btn${opts.active === "calendar" ? " on" : ""}" ${id("rail.calendar")}>${ctx.fns.w.icon({ name: "calendar-blank", size: 20 })}</div>`
            + `<div class="rl-item live${opts.active === "hall" ? " on" : ""}" title="Hall — All-hands, 21 inside" ${id("rail.hall")}>${ctx.fns.w.icon({ name: "presentation", size: 20 })}<i class="rl-n">21</i></div>`
            + `<div class="rl-btn${opts.active === "building" ? " on" : ""}" ${id("rail.building")}>${ctx.fns.w.icon({ name: "buildings", size: 20 })}</div>`
            + `<div class="rl-sep"></div>${live.map(x => item(x, true)).join("")}${busy.map(x => item(x)).join("")}`
            + `<div class="rl-sep"></div><div class="rl-btn" title="All rooms" ${id("rail.all")}>${ctx.fns.w.icon({ name: "dots-three", size: 20 })}</div>`
            + `<span class="rm-ava" style="margin-top:auto" ${id("rail.me")}>NR</span></aside>`;
    }
    const main = `<main class="rm-main"><header class="rm-head rm-ic" ${id("title")}>${opts.title}</header><div class="rm-body">${opts.body}</div></main>`;
    const right = opts.right ? `<aside class="rm-right" ${id("right")}>${opts.right}</aside>` : "";
    return d.board({ title: opts.title.replace(/<[^>]+>/g, "").trim(), body: `<div class="rm-app">${side}${main}${right}${opts.modal ? `<div class="rm-scrim"></div><div class="rm-modal" ${id("modal")}>${opts.modal}</div>` : ""}</div>` });
}
