import { expect, test } from "bun:test";

test("w-tiles keeps unfilled grid cells on document surface and draws hairlines on real tiles", async () => {
    const css = await Bun.file(new URL("./$style_w.css", import.meta.url)).text();
    const tilesRule = css.match(/^\.w-tiles\s*\{([^}]*)\}/m)?.[1] ?? "";
    const tileRule = css.match(/^\.w-tile\s*\{([^}]*)\}/m)?.[1] ?? "";

    expect(tilesRule).toContain("background: var(--w-surface-document)");
    expect(tilesRule).not.toContain("background: var(--w-border)");
    expect(tilesRule).toContain("overflow: hidden");
    expect(tilesRule).toContain("gap: 1px");
    expect(tilesRule).toContain("padding-bottom: 1px");

    expect(tileRule).toContain("background: var(--w-surface-document)");
    expect(tileRule).toContain("box-shadow: 0 0 0 1px var(--w-border)");
});

test("w-tiles and w-tile CSS rules obey design-system stylesheet constraints", async () => {
    const css = await Bun.file(new URL("./$style_w.css", import.meta.url)).text();
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .map(m => ({ sel: m[1]!.trim().split("\n").pop()!.trim(), body: m[2]! }))
        .filter(r => /^\.w-tile(?:s|-head|-title|-meta|-actions|\[|$)/.test(r.sel));

    expect(rules.length).toBeGreaterThanOrEqual(5);
    const bad: string[] = [];
    for (const { sel, body } of rules) {
        for (const m of body.matchAll(/(?<![-\w])box-shadow:\s*([^;]+)/g)) {
            if (/^0 \d+px \d+px/.test(m[1]!.trim())) bad.push(`${sel}: raw shadow`);
        }
        for (const m of body.matchAll(/(?<![-\w])(?:padding|margin|gap)[\w-]*:\s*([^;]+)/g)) {
            for (const t of m[1]!.match(/-?[\d.]+(?:px|rem)\b/g) ?? []) {
                const px = Math.abs(t.endsWith("rem") ? parseFloat(t) * 16 : parseFloat(t));
                if (px > 2 && px % 4) bad.push(`${sel}: spacing ${t}`);
            }
        }
        for (const m of body.matchAll(/(?<![-\w])(border(?:-top|-bottom|-left|-right)?|outline)\s*:\s*([^;]+)/g)) {
            if (/\d+px solid/.test(m[2]!) && !/^1px solid transparent$/.test(m[2]!.trim())) {
                bad.push(`${sel}: ${m[1]} ${m[2]!.trim()}`);
            }
        }
    }
    expect(bad).toEqual([]);
});
