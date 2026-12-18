/** Calendar: a week; every event is time in a room — a permanent one (blue) or a temporary one (orange). */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const days = ["Mon 9", "Tue 10", "Wed 11", "Thu 12", "Fri 13"];
    const hours = ["10", "11", "12", "13", "14", "15", "16", "17", "18"];
    // [day, hour index, span, title, temporary?]
    const evs: Array<[number, number, number, string, boolean]> = [
        [0, 6, 1, "Daily", false], [1, 6, 1, "Daily", false], [2, 6, 1, "Daily", false], [3, 6, 1, "Daily", false], [4, 6, 1, "Daily", false],
        [3, 1, 1, "Sync with Ivan · mine", false], [3, 4, 2, "<span class='rm-livepill'><i class='rm-live'></i>LIVE</span><span class='rm-stack'><span class='rm-ava xs' style='background:#5865f2'>NR</span><span class='rm-ava xs' style='background:#8e44ad'>GL</span><span class='rm-ava xs' style='background:#e67e22'>AS</span></span> Demo lapop <i class='w-icon ph ph-hourglass-medium' aria-hidden='true'></i> ", true], [3, 7, 1, "Visit: Ivanova <i class='w-icon ph ph-hourglass-medium' aria-hidden='true'></i> ", true],
        [1, 2, 2, "Design review", false], [4, 0, 2, "Sales: Sever <i class='w-icon ph ph-hourglass-medium' aria-hidden='true'></i> ", true],
    ];
    let cells = `<div></div>` + days.map((x, i) => `<div class="h" ${id("day." + i)}>${x}</div>`).join("");
    hours.forEach((h, r) => {
        cells += `<div class="t">${h}:00</div>`;
        days.forEach((_, c) => {
            const e = evs.find(([dd, hh]) => dd === c && hh === r);
            const covered = evs.some(([dd, hh, sp]) => dd === c && hh < r && hh + sp > r);
            if (covered) return;
            cells += e
                ? `<div class="rm-ev${e[4] ? " tmp" : ""}" style="grid-row:span ${e[2]}" ${id(`ev.${c}.${r}`)}>${e[3]}</div>`
                : `<div class="c"></div>`;
        });
    });
    const head = `<div class="rm-ctrl" style="justify-content:space-between"><span><span class="rm-btn" ${id("prev")}>‹</span> <b>Dec 9–13</b> <span class="rm-btn" ${id("next")}>›</span></span><span class="rm-dim"><span class="rm-dot"></span>permanent room <span class="rm-dot tmp"></span>temporary</span><span class="rm-btn pri" ${id("new")}>+ Schedule</span></div>`;
    return d.parts.shell({ title: "<i class='w-icon ph ph-calendar-blank' aria-hidden='true'></i> Calendar", active: "calendar", body: head + `<div class="rm-week">${cells}</div>` });
}
