/** How diagramer.draw is put together: pieces, composition, layout with hints, wires, checks and render onto a board; drawn with diagramer.draw itself. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const g = ctx.fns.diagramer.draw;
    const font = 15;
    const card = (label: string, note: string | undefined, tone: types.diagramer.draw.Piece["tone"], id: string) => g.chip({ label, note, tone, font, noteWidth: 20, id });
    const folder = (title: string, body: types.diagramer.draw.Piece, tone?: types.diagramer.draw.Piece["tone"]) => g.box({ title, body, font, tone });

    // ── step 1: pieces with a measured size
    const measure = card("measure", "ширина текста\nшрифтом svg", "neutral", "measure");
    const chip = card("chip · drum · text", "блок, база, подпись", "blue", "pieces");
    const frame = card("box", "рамка с заголовком", "blue", "box");
    const pieces = folder("1 · Кирпичи", g.row({ items: [chip, frame], gap: 3 }), "blue");

    // ── step 2: composition
    const flow = card("row · col · wrap", "в ряд, в столбик, с переносом", "purple", "flow");
    const tree = card("tree · free", "родитель над детьми, свои места", "purple", "tree");
    const gap = card("gap · space", "место под подпись, пустота", "purple", "gap");
    const compose = folder("2 · Сборка дерева", g.row({ items: [flow, tree, gap], gap: 3 }), "purple");

    // ── step 3: layout
    const layout = card("layout", "абсолютные места\nв шагах по 8 px", "green", "layout");
    const hints = card("under · align", "подсказки: под, на одной линии", "green", "hints");
    const place = folder("3 · Раскладка", g.row({ items: [hints, layout], gap: g.gap({ label: "двигают" }) }), "green");

    // ── step 4: wires
    const link = card("link", "одна стрелка, подпись\nна длинном отрезке", "yellow", "link");
    const fan = card("fan", "одна → многим, шина", "yellow", "fan");
    const wires = folder("4 · Стрелки", g.row({ items: [link, fan], gap: 3 }), "yellow");

    // ── step 5: checks and output
    const report = card("report", "что наехало, где,\nна сколько, совет", "red", "report");
    const check = card("check", "те же проблемы фразами", "red", "check");
    const checks = folder("5 · Самопроверка", g.row({ items: [report, check], gap: g.gap({ label: "текст" }) }), "red");
    const render = card("render", "SVG, каждый кусок выделяется", "blue", "render");
    const board = card("доска wireframer", "k8s, pgdraw…", "neutral", "board");
    const out = g.row({ items: [render, board], gap: g.gap({ label: "html" }) });

    const root = g.col({ items: [g.row({ items: [measure, pieces], gap: g.gap({ label: "размеры" }) }), compose, place, wires, g.row({ items: [checks, out], gap: 8 })], gap: 6 });
    const L = g.layout({ root });

    const ws = [
        g.link({ layout: L, from: measure, to: chip, label: "размеры" }),
        g.link({ layout: L, from: pieces, to: compose, label: "кирпичи" }),
        g.link({ layout: L, from: compose, to: place, label: "дерево" }),
        g.link({ layout: L, from: hints, to: layout, label: "двигают" }),
        g.link({ layout: L, from: place, to: wires, label: "места" }),
        g.fan({ layout: L, from: wires, to: [checks, render], label: "раскладка + стрелки" }),
        g.link({ layout: L, from: check, to: report, label: "текст" }),
        g.link({ layout: L, from: render, to: board, label: "html" }),
    ];

    const problems = g.check({ layout: L, wires: ws, maxWidth: 145 });
    const note = problems.length ? `<pre style="color:#da1e28;font-size:12px;white-space:pre-wrap">${problems.map(p => "• " + p).join("\n").replace(/</g, "&lt;")}</pre>` : "";
    return d.board({ title: "Движок diagramer.draw", body: g.render({ sheet: d.id, layout: L, wires: ws }) + note });
}
