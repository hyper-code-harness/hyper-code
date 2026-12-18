/**
 * The building plan: every floor (team) a small top-down map, two per row; one group table in the centre of each room
 * (round, or long in a wide room), people as avatars on its seats. Room labels carry the room's icon.
 * `d.parts.plan({ peek?, sit? })` — `peek: "<floor>.<room>"` opens the «look inside» popover next to that room;
 * `sit` shows the hover state of the first free chair in that room: a click on a free chair sits you there = joins the call.
 */
export default function (ctx: Context, d: types.wireframer.Scope, opts: { peek?: string; sit?: string }): string {
    const I = (n: string, size: 12 | 14 | 16 = 14) => ctx.fns.w.icon({ name: n, size });
    type Who = [initials: string, colour: string, state?: "talk" | "muted" | "away", name?: string];
    type Room = { k: string; name: string; icon: string; x: number; y: number; w: number; h: number; tint: string; people: Who[]; live?: string; sched?: string; hall?: boolean };
    type Floor = { k: string; n: number; name: string; icon: string; rooms: Room[] };
    const floors: Floor[] = [
        { k: "clinic", n: 4, name: "Clinic", icon: "first-aid-kit", rooms: [
            { k: "exam", name: "Reception", icon: "first-aid-kit", x: 8, y: 8, w: 88, h: 78, tint: "#24393a", people: [["DP", "#00897b", undefined, "Dr. Petrova"]] },
            { k: "visit", name: "Visit: Ivanova", icon: "hourglass-medium", x: 104, y: 8, w: 88, h: 78, tint: "#24393a", people: [], sched: "17:30" },
            { k: "lab", name: "Lab", icon: "flask", x: 8, y: 114, w: 184, h: 78, tint: "#283238", people: [] },
        ] },
        { k: "sales", n: 3, name: "Sales", icon: "handshake", rooms: [
            { k: "meet", name: "Meeting room", icon: "handshake", x: 8, y: 8, w: 184, h: 78, tint: "#3a3527", people: [["EO", "#5c6bc0", "talk", "Elena"], ["S1", "#78909c", undefined, "Sever · Oleg"], ["S2", "#90a4ae", undefined, "Sever · Ira"]], live: "34 min" },
            { k: "coffee", name: "Coffee break", icon: "coffee", x: 8, y: 114, w: 88, h: 78, tint: "#3b2e27", people: [["PK", "#d35400", undefined, "Pavel"], ["TS", "#27ae60", "talk", "Tanya"]], live: "8 min" },
            { k: "lounge", name: "Lounge", icon: "armchair", x: 104, y: 114, w: 88, h: 78, tint: "#2d3236", people: [] },
        ] },
        { k: "dev", n: 2, name: "Engineering", icon: "code", rooms: [
            { k: "mine", name: "Nikolai's room", icon: "rocket-launch", x: 8, y: 8, w: 88, h: 78, tint: "#2b3550", people: [["NR", "#5865f2", "talk", "Nikolai"], ["AS", "#e67e22", "muted", "Anna"]], live: "4 h" },
            { k: "daily", name: "Daily", icon: "sun-horizon", x: 104, y: 8, w: 88, h: 78, tint: "#2c3b33", people: [["IV", "#16a085", "talk", "Ivan"], ["MK", "#c0392b", undefined, "Maria"], ["DO", "#8e44ad", "muted", "Dmitry"]], live: "12 min" },
            { k: "design", name: "Design", icon: "paint-brush", x: 8, y: 114, w: 88, h: 78, tint: "#3a2f3d", people: [] },
            { k: "ivan", name: "Ivan's room", icon: "planet", x: 104, y: 114, w: 88, h: 78, tint: "#2b3550", people: [] },
        ] },
        { k: "hall", n: 1, name: "Hall", icon: "presentation", rooms: [
            { k: "hall", name: "Hall · All-hands", icon: "presentation", x: 8, y: 8, w: 184, h: 120, tint: "#33304a", hall: true, live: "20 min", people: [
                ["NR", "#5865f2", "talk", "Nikolai"], ["AS", "#e67e22", undefined, "Anna"], ["IV", "#16a085", undefined, "Ivan"], ["MK", "#c0392b", undefined, "Maria"],
                ["EO", "#5c6bc0", undefined, "Elena"], ["PK", "#d35400", undefined, "Pavel"], ["TS", "#27ae60", undefined, "Tanya"], ["DO", "#8e44ad", "muted", "Dmitry"], ["DP", "#00897b", undefined, "Dr. Petrova"]] },
            { k: "wait", name: "Lobby · waiting", icon: "door-open", x: 8, y: 146, w: 120, h: 46, tint: "#2f3a2c", people: [["GL", "#8e44ad", undefined, "Guest (lapop)"], ["MG", "#c0392b", undefined, "Maria (guest)"]] },
            { k: "away", name: "Away", icon: "moon", x: 136, y: 146, w: 56, h: 46, tint: "#26272a", people: [["LE", "#607d8b", "away", "Leo"]] },
        ] },
    ];
    const ava = (x: number, y: number, [t, c, s]: Who) =>
        `<g opacity="${s === "away" ? .35 : 1}">${s === "talk" ? `<circle cx="${x}" cy="${y}" r="9.5" fill="none" stroke="#81c995" stroke-width="2"/>` : ""}`
        + `<circle cx="${x}" cy="${y}" r="7.5" fill="${c}" stroke="#1b1c1e" stroke-width="1.2"/><text x="${x}" y="${y + 2.3}" text-anchor="middle" font-size="6" font-weight="700" fill="#fff">${t}</text>`
        + (s === "muted" ? `<circle cx="${x + 6}" cy="${y - 6}" r="2.6" fill="#ea4335" stroke="#1b1c1e" stroke-width=".8"/>` : "") + `</g>`;
    // one group table in the centre: round by default, a long one in a wide room; seats around it
    const furnish = (f: Floor, r: Room) => {
        const sitHere = opts.sit === `${f.k}.${r.k}`;
        const cx = r.x + r.w / 2, cy = r.y + r.h / 2 + 5;
        let svg = "";
        const seats: Array<[number, number]> = [];
        if (r.hall) {
            // a stage on top, the speaker on it, then rows of seats facing it
            svg += `<rect x="${cx - 40}" y="${r.y + 16}" width="80" height="16" rx="3" fill="#5b4b8a"/><rect x="${cx - 30}" y="${r.y + 18}" width="60" height="4" rx="1" fill="#8ab4f855"/>`;
            seats.push([cx, r.y + 26]);
            for (let row = 0; row < 3; row++) for (let i = 0; i < 8; i++) seats.push([r.x + 26 + i * 19, r.y + 52 + row * 22]);
            svg += seats.slice(r.people.length).map(([x, y]) => `<rect x="${x - 4}" y="${y - 3}" width="8" height="6" rx="1.5" fill="#00000033" stroke="#ffffff22"/>`).join("");
            return svg + r.people.map((p, i) => ava(...seats[i], p)).join("") + `<text x="${r.x + r.w - 6}" y="${r.y + r.h - 5}" text-anchor="end" font-size="6" fill="#9aa0a6">+12 more</text>`;
        }
        if (r.h < 60) {
            r.people.forEach((p, i) => seats.push([r.x + 14 + i * 20, r.y + r.h - 14]));
            return r.people.map((p, i) => ava(...seats[i], p)).join("");
        }
        if (r.w > r.h * 1.6) {
            const tw = r.w * .5, th = 16;
            svg += `<rect x="${cx - tw / 2}" y="${cy - th / 2}" width="${tw}" height="${th}" rx="5" fill="#6d5a45" stroke="#00000066"/>`;
            for (let i = 0; i < 4; i++) { const x = cx - tw / 2 + tw * (i + .5) / 4; seats.push([x, cy - th / 2 - 10], [x, cy + th / 2 + 10]); }
            seats.push([cx - tw / 2 - 11, cy], [cx + tw / 2 + 11, cy]);
        } else {
            const R = Math.min(r.w, r.h) * .2;
            svg += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="#6d5a45" stroke="#00000066"/>`;
            for (let i = 0; i < 6; i++) { const a = -Math.PI / 2 + i * 2 * Math.PI / 6; seats.push([cx + Math.cos(a) * (R + 10), cy + Math.sin(a) * (R + 10)]); }
        }
        // free chairs: each one is a «sit here» target
        svg += seats.slice(r.people.length).map(([x, y], i) => {
            const hot = sitHere && i === 0;
            return `<g class="bd-seat${hot ? " hot" : ""}" data-widget-id="${d.id}.bd.seat.${f.k}.${r.k}.${i}"><circle cx="${x}" cy="${y}" r="${hot ? 7.5 : 4}" fill="${hot ? "#8ab4f8" : "#00000033"}" stroke="${hot ? "#fff" : "#ffffff22"}" stroke-dasharray="${hot ? "2 1.5" : ""}"/>`
                + (hot ? `<text x="${x}" y="${y + 2.4}" text-anchor="middle" font-size="7" font-weight="700" fill="#202124">+</text>` : "") + `</g>`;
        }).join("");
        return svg + r.people.map((p, i) => ava(...seats[i % seats.length], p)).join("");
    };
    const pct = (v: number) => `${v / 2}%`; // the plan is 200 units wide and tall
    // «look inside»: a tiny live view of the room, next to it on the plan
    const peek = (f: Floor, r: Room) => {
        // open beside the room toward the free side of the plan, aligned to the room's top
        const right = r.x + r.w < 150;
        const pos = right ? `left:calc(${pct(r.x + r.w)} + 8px)` : `right:calc(${pct(200 - r.x)} + 8px)`;
        const tiles = r.people.map(([t, c, s, n]) => `<div class="pk-tile${s === "talk" ? " talk" : ""}" data-widget-id="${d.id}.bd.peek.tile.${t}"><span class="rm-ava" style="background:${c}">${t}</span><i>${n ?? t}</i>${s === "muted" ? `<b class="pk-mute">${I("microphone-slash", 12)}</b>` : ""}</div>`).join("");
        return `<div class="bd-peek" style="${pos};top:${pct(r.y)}" data-widget-id="${d.id}.bd.peek">`
            + `<div class="pk-h">${I(r.icon)} <b>${r.name}</b>${r.live ? `<span class="pk-live"><i class="rm-live"></i>${r.live}</span>` : ""}${I("x")}</div>`
            + `<div class="pk-stage">${tiles}</div>`
            + `<div class="pk-now">${I("waveform", 12)} Ivan is talking</div>`
            + `<div class="pk-chat">${I("chat-teardrop-text", 12)} <b>Maria:</b> pushed the fix, check staging</div>`
            + `<div class="pk-act"><span class="rm-btn pri" data-widget-id="${d.id}.bd.peek.join">${I("sign-in")} Join</span><span class="rm-btn" data-widget-id="${d.id}.bd.peek.listen">${I("headphones")} Listen in</span><span class="rm-btn" data-widget-id="${d.id}.bd.peek.msg">${I("chat-teardrop-text")}</span></div></div>`;
    };
    const floorPlan = (f: Floor) => {
        let s = `<svg viewBox="0 0 200 200" width="100%" class="bd-svg" role="img" aria-label="${f.name}">`
            + `<rect x="2" y="2" width="196" height="196" rx="4" fill="#1b1c1e" stroke="#4a4d52" stroke-width="4"/>`
            + (f.k === "hall" ? `<rect x="8" y="128" width="184" height="18" fill="#232427"/>` : `<rect x="8" y="90" width="184" height="20" fill="#232427"/>`)
            + `<g transform="translate(0 ${f.k === "hall" ? 37 : 0})"><rect x="168" y="92" width="18" height="16" rx="2" fill="#3c4043"/><path d="M173 99l3-3 3 3M173 101l3 3 3-3" fill="none" stroke="#bdc1c6" stroke-width="1.1"/></g>`;
        let labels = "";
        for (const r of f.rooms) {
            const open = opts.peek === `${f.k}.${r.k}`;
            const doorY = r.y < 90 ? r.y + r.h : r.y; // door to the corridor
            s += `<g data-widget-id="${d.id}.bd.room.${f.k}.${r.k}"><rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${r.tint}"/>`
                + (r.sched ? `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="url(#hatch)"/>` : "")
                + `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="none" stroke="#4a4d52" stroke-width="2.5"/>`
                + `<rect x="${r.x + r.w / 2 - 9}" y="${doorY - 2}" width="18" height="4" fill="${r.tint}"/>`
                + (r.live ? `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="none" stroke="#81c995" stroke-opacity=".55" stroke-width="2"/>` : "")
                + (open ? `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="#8ab4f81a" stroke="#8ab4f8" stroke-width="2.5"/>` : "")
                + furnish(f, r) + `</g>`;
            labels += `<span class="bd-label" style="left:${pct(r.x + 3)};top:${pct(r.y + 2)};max-width:${pct(r.w - 6)}">${I(r.icon, 12)}<span>${r.name}</span>${r.live ? `<i class="rm-live"></i>` : ""}</span>`
                + (r.sched ? `<span class="bd-sched" style="left:${pct(r.x + 4)};top:${pct(r.y + 14)}">starts ${r.sched}</span>` : "");
        }
        s += `<defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="6" fill="#fbbc0414"/></pattern></defs></svg>`;
        const sitRoom = f.rooms.find(r => opts.sit === `${f.k}.${r.k}`);
        if (sitRoom) labels += `<span class="bd-sit" style="left:${pct(sitRoom.x + sitRoom.w / 2)};top:${pct(sitRoom.y + sitRoom.h + 2)}" data-widget-id="${d.id}.bd.sitTip">${I("armchair", 12)} Sit here · join ${sitRoom.name}</span>`;
        const opened = f.rooms.find(r => opts.peek === `${f.k}.${r.k}`);
        return `<div class="bd-plan">${s}${labels}${opened ? peek(f, opened) : ""}</div>`;
    };
    const card = (f: Floor) => {
        const here = f.rooms.reduce((a, r) => a + r.people.filter(p => p[2] !== "away").length, 0);
        return `<div class="bd-card" data-widget-id="${d.id}.bd.floor.${f.k}"><div class="bd-ch"><b>${f.n}</b>${I(f.icon)} ${f.name}<span class="rm-dim">${here} here</span></div>${floorPlan(f)}</div>`;
    };
    const order = ["clinic", "sales", "dev", "hall"].map(k => floors.find(f => f.k === k)!);
    const head = `<div class="bd-top"><b>${I("buildings")} Health Samurai</b><span class="rm-dim">4 floors · 20 online · All-hands in the Hall · click a room to look inside</span><span class="rm-btn" data-widget-id="${d.id}.bd.addFloor">${I("plus")} Floor</span></div>`;
    return head + `<div class="bd-grid">${order.map(card).join("")}</div>`;
}
