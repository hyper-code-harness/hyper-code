// Isolated boards (d.board({ isolate }) or "isolate": true in studio.json): the board's content lives in a shadow
// root, so the design's stylesheet — another project's reset and utilities — styles that board and nothing else,
// and the page's own widget styles do not reach in. Used by the tab's page (page.js) and by wireframer.snapshot,
// which evaluates this same text. Plain browser JavaScript; it must never contain a closing script tag.
//
// wfRoots(scope, designCss, boardCss) attaches a root to every [data-wf-isolate] under `scope` (the content comes
// as a <template>, which a parser may already have turned into the root) and gives all of them the same three
// sheets, parsed once: the icon rules of the page, the design's CSS, and the board helpers (layout classes and
// selection marks). What only works at document level is copied there: @property (without it Tailwind's
// shadows, rings and transforms vanish) and @font-face.
window.wfRoots = function (scope, designCss, boardCss) {
    const hosts = [...scope.querySelectorAll("[data-wf-isolate]")];
    if (!hosts.length) return [];
    const sheetOf = (text) => {
        const made = new CSSStyleSheet();
        try {
            made.replaceSync(text || "");
        } catch {}
        return made;
    };
    const design = sheetOf(designCss);
    const global = [];
    const walk = (rules) => {
        for (const rule of rules) {
            if (rule instanceof CSSFontFaceRule || (typeof CSSPropertyRule === "function" && rule instanceof CSSPropertyRule)) global.push(rule.cssText);
            else if (rule.cssRules && !(rule instanceof CSSStyleRule)) walk(rule.cssRules);
        }
    };
    walk(design.cssRules);
    if (global.length) {
        const st = document.createElement("style");
        st.id = "wf-hoisted";
        st.textContent = global.join("\n");
        document.head.append(st);
    }
    // The page's icon font is a document-level face; the rules that pick a glyph have to be inside each root.
    const icons = [];
    for (const one of document.styleSheets) {
        let rules;
        try {
            rules = one.cssRules;
        } catch {
            continue;
        }
        for (const rule of rules) if (rule instanceof CSSStyleRule && /^\.ph(\.|:|$)/.test(rule.selectorText)) icons.push(rule.cssText);
    }
    // In order: where a board starts and the page's icon rules, then the design (which may say otherwise), then
    // the selection marks, which win over everything.
    // An isolated board starts as a bare page of a browser does, not as a piece of Hyper: nothing is inherited
    // from the page around it — its ink, its 14px, its dark theme — or a kit drawn for a light page shows light
    // text on its own white cards. (The frame of the board is the page's: what page.css says of it still holds.)
    const base = ":host{all:initial;background:Canvas;color:CanvasText}";
    const sheets = [sheetOf(base + icons.join("\n")), design, sheetOf(boardCss)];
    const roots = [];
    for (const host of hosts) {
        const template = host.querySelector(":scope > template");
        const root = host.shadowRoot || host.attachShadow({ mode: "open" });
        if (template) {
            root.append(template.content);
            template.remove();
        }
        root.adoptedStyleSheets = sheets;
        roots.push(root);
    }
    return roots;
};
