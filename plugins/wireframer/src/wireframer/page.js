// The script of a Wireframer tab's page (wireframer.workspace inlines it into the sandboxed frame).
// It runs after the bridge: `window.hyper.data` is the design (wireframer.document) and `window.hyper.state`
// the tab's saved state — camera, selection, tool. Nothing about a particular design is in this file.
// Plain browser JavaScript, no imports; it must never contain the text of a closing script tag.
const data = window.hyper.data;
// The design's own styles, sizes and boards: nothing about a particular design is in this page.
const sheet = document.querySelector(".wf-sheet");
// …at document level, unless the design is isolated: then its sheet styles the boards' roots only (roots.js).
if (data.css && !data.isolate) {
    const st = document.createElement("style");
    st.textContent = data.css;
    document.head.append(st);
}
// A column is as wide as the design's boards are, or as the widest board in it that has a width of its own (d.board({ width })).
sheet.style.setProperty("--wf-board-width", data.boardWidth + "px");
sheet.style.gridTemplateColumns = "repeat(" + Math.min(data.columns, data.boards.length) + ",minmax(" + data.boardWidth + "px,max-content))";
sheet.innerHTML = data.html;
// An isolated board keeps its content in a shadow root. Everything below that looks for a widget — by selector,
// from an event, under the pointer, upwards to its board — goes through these, so a root is no boundary for it.
const roots = window.wfRoots(sheet, data.css, document.getElementById("wf-board-css")?.textContent || "");
const above = (n) => n?.parentElement || n?.getRootNode?.().host || null;
function up(node, selector) {
    for (let n = node; n; n = n.getRootNode?.().host || null) {
        const found = n.closest?.(selector);
        if (found) return found;
    }
    return null;
}
const origin = (e) => e.composedPath?.()[0] || e.target;
function inScene(node) {
    for (let n = node; n; n = n.getRootNode?.().host || null) if (scene.contains(n)) return true;
    return false;
}
const deep = (selector) => [...scene.querySelectorAll(selector), ...roots.flatMap((root) => [...root.querySelectorAll(selector)])];
function under(px, py) {
    let el = document.elementFromPoint(px, py);
    while (el?.shadowRoot) {
        const inner = el.shadowRoot.elementFromPoint(px, py);
        if (!inner || inner === el) break;
        el = inner;
    }
    return el;
}
const bar = document.querySelector(".tools"),
    fileLabel = document.createElement("span"),
    codeButton = document.createElement("button");
fileLabel.id = "wf-title";
codeButton.type = "button";
codeButton.className = "w-btn";
codeButton.textContent = "Code";
codeButton.title = "Show the source of this board";
bar.prepend(fileLabel);
document.getElementById("wf-context").insertBefore(codeButton, document.getElementById("wf-copy"));
const drawer = document.createElement("dialog");
drawer.id = "wf-code";
const picker = document.createElement("select"),
    closeCode = document.createElement("button"),
    pre = document.createElement("pre");
closeCode.textContent = "Close";
closeCode.className = "w-btn";
drawer.append(picker, closeCode, pre);
document.body.append(drawer);
for (const file of data.files) {
    const op = document.createElement("option");
    op.value = file.path;
    op.textContent = file.path;
    picker.append(op);
}
const folder = data.folder;
function boardFile(node) {
    const key = up(node, ".wf-board")?.dataset.widgetId?.slice(7);
    return key ? data.files.find((f) => f.id === key) || { id: key, path: null } : null;
}
function showSourceName(node) {
    const f = boardFile(node);
    fileLabel.textContent = data.title;
    fileLabel.title = folder + "/";
    if (!drawer.open) picker.value = f?.path || data.files[0].path;
}
// Where the id of a node is written in the sources, as the server found it: { file, line }, or null.
function whereIs(node) {
    const board = data.boards.find((b) => b.id === boardFile(node)?.id);
    return (node && board?.where?.[node.dataset.widgetId]) || null;
}
// The source as lines, so one of them can be marked and brought into view.
function sourceText(line) {
    const text = data.files.find((f) => f.path === picker.value)?.source || "";
    pre.replaceChildren(
        ...text.split("\n").map((row, i) => {
            const span = document.createElement("span");
            span.textContent = row + "\n";
            if (i + 1 === line) span.className = "wf-line";
            return span;
        }),
    );
    return pre.querySelector(".wf-line");
}
codeButton.onclick = () => {
    const at = whereIs(selected);
    picker.value = (at && data.files.some((f) => f.path === at.file) ? at.file : boardFile(selected)?.path) || data.files[0].path;
    const marked = sourceText(at?.line);
    drawer.showModal();
    marked?.scrollIntoView({ block: "center" });
};
closeCode.onclick = () => drawer.close();
picker.onchange = () => sourceText();
showSourceName(null);
const view = document.getElementById("view"),
    scene = document.getElementById("scene"),
    reset = document.getElementById("reset"),
    hand = document.getElementById("hand"),
    browse = document.getElementById("browse");
let z = 1,
    x = 0,
    y = 0,
    space = false,
    handMode = false,
    browseMode = false,
    drag = null;
let glide = 0;
function stopGlide() {
    clearTimeout(glide);
    glide = 0;
    scene.style.transition = "";
}
function draw() {
    scene.style.transform = "translate(" + x + "px," + y + "px) scale(" + z + ")";
    reset.textContent = Math.round(z * 100) + "%";
    view.dataset.mode = drag?.live ? "drag" : space || handMode ? "hand" : browseMode ? "browse" : "normal";
}
function home() {
    stopGlide();
    z = Math.min(1, Math.max(0.05, Math.min((view.clientWidth - 32) / scene.offsetWidth, (view.clientHeight - 48) / scene.offsetHeight)));
    x = Math.max(16, (view.clientWidth - scene.offsetWidth * z) / 2);
    y = 22;
    draw();
}
function center() {
    return [view.clientWidth / 2, view.clientHeight / 2];
}
function zoom(next, mx, my) {
    stopGlide();
    next = Math.max(0.05, Math.min(4, next));
    x = mx - ((mx - x) * next) / z;
    y = my - ((my - y) * next) / z;
    z = next;
    draw();
}
document.getElementById("zin").onclick = () => zoom(z * 1.2, ...center());
document.getElementById("zout").onclick = () => zoom(z / 1.2, ...center());
reset.onclick = () => zoom(1, ...center());
document.getElementById("fit").onclick = home;
hand.setAttribute("aria-pressed", "false");
hand.onclick = () => setMode(handMode ? "select" : "hand", true);
browse.setAttribute("aria-pressed", "false");
browse.onclick = () => setMode(browseMode ? "select" : "browse", true);
view.addEventListener(
    "wheel",
    (e) => {
        e.preventDefault();
        stopGlide();
        const step = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.clientHeight : 1;
        const p = view.getBoundingClientRect();
        if (e.ctrlKey || e.metaKey) {
            zoom(z * Math.exp(-e.deltaY * step * 0.002), e.clientX - p.left, e.clientY - p.top);
        } else {
            x -= e.deltaX * step;
            y -= e.deltaY * step;
            draw();
        }
        rehover();
    },
    { passive: false },
);
// A press pans at once with Hand, Space or the middle button. With Select it pans only once the pointer has moved, so a click still selects.
// One pointer owns a gesture from its press to its click; a second finger is ignored. What the gesture is — a pan or
// a pick — is decided by the press and the movement, not by what tool or key is down when the button is let go.
let swallow = null;
const overlay = () => !!document.querySelector("dialog[open],[popover]:popover-open");
function endDrag() {
    if (!drag) return;
    const was = drag;
    drag = null;
    if (was.live && was.primary) swallow = { id: was.id, at: performance.now() };
    draw();
    rehover();
}
view.addEventListener("pointerdown", (e) => {
    if (e.button > 1 || (drag && drag.id !== e.pointerId && (drag.live || e.isPrimary === false))) return;
    stopGlide();
    swallow = null;
    const now = e.button === 1 || space || handMode;
    // Browse: a press of the mouse belongs to the board — it starts a text selection, not a pan. A finger still
    // pans (it selects text by a long press, which does not move).
    if (browseMode && !now && e.pointerType !== "touch") return;
    if (now) e.preventDefault();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, live: now, primary: e.button === 0 };
    if (now) {
        view.setPointerCapture(e.pointerId);
        mark(null);
        draw();
    }
});
view.addEventListener("pointermove", (e) => {
    if (drag?.id !== e.pointerId) return;
    if (!drag.live) {
        if (!(e.buttons & 1)) {
            drag = null;
            return;
        }
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
        drag.live = true;
        view.setPointerCapture(e.pointerId);
        mark(null);
    }
    x += e.clientX - drag.x;
    y += e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    draw();
});
for (const type of ["pointerup", "pointercancel"])
    view.addEventListener(type, (e) => {
        if (drag?.id === e.pointerId) endDrag();
    });
// Only the view losing the pointer ends the pan: a widget handing its touch capture over to the view is how the pan starts.
view.addEventListener("lostpointercapture", (e) => {
    if (e.target === view && drag?.id === e.pointerId) endDrag();
});
window.addEventListener("keydown", (e) => {
    if (e.code !== "Space" || overlay() || origin(e).closest?.("button,a,input,textarea,select,[contenteditable]")) return;
    e.preventDefault();
    if (!space) {
        space = true;
        mark(null);
        draw();
    }
});
window.addEventListener("keyup", (e) => {
    if (e.code === "Space" && space) {
        space = false;
        draw();
        rehover();
    }
});
window.addEventListener("blur", () => {
    space = false;
    drag = null;
    swallow = null;
    draw();
});
// A tool pressed with the pointer gives the keyboard back to the canvas, so Space pans instead of pressing that button again.
for (const bar of document.querySelectorAll(".tools"))
    bar.addEventListener("click", (e) => {
        if (e.detail > 0 && e.target.closest("button")) view.focus({ preventScroll: true });
    });
const toggle = document.querySelector("#inspect-toggle"),
    badge = document.querySelector("#inspect-label");
const ctxRow = document.getElementById("wf-context"),
    ctxText = document.getElementById("wf-selected"),
    parentBtn = document.getElementById("wf-parent");
function showRow(on) {
    if (ctxRow.hidden === !on) return;
    const top = view.getBoundingClientRect().top;
    ctxRow.hidden = !on;
    y -= view.getBoundingClientRect().top - top;
    draw();
}
const okId = (n) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(n.dataset.widgetId || "");
function parentOf(n) {
    let p = up(above(n), "[data-widget-id]");
    while (p && !okId(p)) p = up(above(p), "[data-widget-id]");
    return p && inScene(p) ? p : null;
}
let force = true,
    over = null,
    selected = null,
    last = null;
// Shift+click adds widgets to the selection: `selected` is the one the row and the popup stand by, `also` the others.
let also = [];
const picked = (n) => ({ id: n.dataset.widgetId, boardId: boardFile(n)?.id || null });
function saveSelection() {
    window.hyper?.setState({ selectedWidget: selected ? picked(selected) : null, selectedWidgets: also.length ? also.map(picked) : null });
}
function toggleAlso(node) {
    if (!selected) return choose(node, true);
    if (node === selected) {
        // the first of the others takes its place
        if (!also.length) return choose(null, true);
        selected.removeAttribute("data-picked");
        selected = also.shift();
        selected.removeAttribute("data-picked-also");
        selected.setAttribute("data-picked", "");
        showSourceName(selected);
    } else if (also.includes(node)) {
        also = also.filter((n) => n !== node);
        node.removeAttribute("data-picked-also");
    } else if (also.length < 8) {
        also.push(node);
        node.setAttribute("data-picked-also", "");
    }
    refreshLabel();
    saveSelection();
}
const widgets = deep("[data-widget-id]").filter(okId);
function info(node) {
    return node
        ? {
              id: node.dataset.widgetId,
              kind: node.matches(".wf-board") ? "board" : "widget",
              design: data.title,
              boardId: boardFile(node)?.id,
              board: up(node, ".wf-board")?.dataset.selectionLabel,
              folder,
              file: boardFile(node)?.path || null,
              label:
                  node.dataset.selectionLabel ||
                  (
                      node.querySelector(".w-heading-title,.w-card-head > span,.w-row-label")?.textContent ||
                      node.getAttribute("title") ||
                      node.textContent ||
                      ""
                  )
                      .trim()
                      .slice(0, 120),
          }
        : null;
}
function mark(node) {
    if (over === node) return;
    over?.removeAttribute("data-hovered");
    over = node;
    over?.setAttribute("data-hovered", "");
    refreshLabel();
}
function refreshLabel() {
    const h = info(over),
        s = info(selected);
    badge.textContent = h ? h.label : s ? "" : force ? "Click to select · Shift+click adds · drag to pan · Esc to leave" : browseMode ? "Select text, hover, open · scroll or Space+drag to pan · V to select" : "Drag to pan · V to select";
    showRow(!!s);
    if (s) {
        const at = whereIs(selected);
        ctxText.textContent = s.id + (at ? " · " + at.file.split("/").pop() + ":" + at.line : s.file ? " · " + s.file.split("/").pop() : "") + (also.length ? "  + " + also.length + " more" : "");
        ctxText.title = [s.board, s.label, s.file].filter(Boolean).join(" · ");
        parentBtn.disabled = !parentOf(selected);
    }
}
function choose(node, save) {
    for (const n of also) n.removeAttribute("data-picked-also");
    also = [];
    showSourceName(node);
    selected?.removeAttribute("data-picked");
    selected = node;
    selected?.setAttribute("data-picked", "");
    refreshLabel();
    if (save) saveSelection();
}
function hit(target) {
    let n = up(target, "[data-widget-id]");
    while (n && !okId(n)) n = up(above(n), "[data-widget-id]");
    return n && inScene(n) ? n : null;
}
const pickable = () => force && !space && !drag?.live;
function rehover() {
    mark(pickable() && last ? hit(under(last.x, last.y)) : null);
}
view.addEventListener("pointermove", (e) => {
    last = { x: e.clientX, y: e.clientY };
    mark(pickable() ? hit(origin(e)) : null);
});
view.addEventListener("pointerleave", () => {
    last = null;
    mark(null);
});
view.addEventListener(
    "click",
    (e) => {
        const mine = swallow && (e.pointerId === undefined || e.pointerId === swallow.id) && performance.now() - swallow.at < 700;
        swallow = null;
        if (mine) {
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        // Browse: the board is a page. Nothing is picked, and a link goes nowhere — the frame has no other page to show.
        if (browseMode && !space) {
            if (up(origin(e), "a[href]")) e.preventDefault();
            return;
        }
        if (e.button !== 0 || handMode || space) return;
        const n = hit(origin(e));
        if (!n) {
            if (force && !up(origin(e), ".wf-board")) choose(null, true);
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) toggleAlso(n);
        else choose(n, true);
        view.focus({ preventScroll: true });
    },
    { capture: true },
);
window.addEventListener("keydown", (e) => {
    if (overlay() || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    const typing = origin(e).closest?.("input,textarea,select,[contenteditable]");
    if (e.key === "Escape") {
        /* first the selection, then the tool */ if (selected) {
            choose(null, true);
            mark(null);
        } else if (force) setMode("hand", true);
        else if (browseMode) setMode("select", true);
    } else if (typing) return;
    else if (e.code === "KeyV" || e.code === "KeyH" || e.code === "KeyB") setMode(e.code === "KeyV" ? "select" : e.code === "KeyH" ? "hand" : "browse", true);
    else if (e.code === "KeyF") {
        home();
        saveCamera();
    } else if (e.code === "Digit1") {
        zoom(1, ...center());
        saveCamera();
    } else if (e.code === "BracketLeft" || e.code === "BracketRight") stepBoard(e.code === "BracketRight" ? 1 : -1);
});
// [ and ] go to the previous and the next board. With no board selected, both go to the one nearest the middle of the view.
function stepBoard(by) {
    if (!boards.length) return;
    const at = boards.indexOf(up(selected, ".wf-board"));
    if (at >= 0) return focusNode(boards[(at + by + boards.length) % boards.length], true);
    const v = view.getBoundingClientRect();
    const far = (b) => {
        const r = b.getBoundingClientRect();
        return Math.hypot(r.left + r.width / 2 - v.left - v.width / 2, r.top + r.height / 2 - v.top - v.height / 2);
    };
    focusNode([...boards].sort((a, b) => far(a) - far(b))[0], true);
}
window.addEventListener("blur", () => {
    last = null;
    mark(null);
});
toggle.addEventListener("click", () => setMode(force ? "hand" : "select", true));
// The tool is the person's choice and stays with the tab, like the camera: leaving Select survives Refresh.
function setMode(m, save) {
    const wasBrowse = browseMode;
    handMode = m === "hand";
    browseMode = m === "browse";
    force = m === "select";
    // text selected while browsing is not left highlighted under a tool that cannot select text
    if (wasBrowse && !browseMode) getSelection()?.removeAllRanges();
    hand.setAttribute("aria-pressed", String(handMode));
    browse.setAttribute("aria-pressed", String(browseMode));
    toggle.setAttribute("aria-pressed", String(force));
    draw();
    refreshLabel();
    rehover();
    if (save) window.hyper?.setState({ tool: m });
}
const keptTool = window.hyper?.state?.tool;
setMode(keptTool === "hand" || keptTool === "browse" ? keptTool : "select");
function restore(state) {
    const s = state?.selectedWidget,
        same = widgets.filter((n) => n.dataset.widgetId === s?.id);
    choose((s?.boardId ? same.find((n) => boardFile(n)?.id === s.boardId) : same[0]) || null, false);
    if (!selected) return;
    for (const one of Array.isArray(state?.selectedWidgets) ? state.selectedWidgets.slice(0, 8) : []) {
        const node = widgets.find((n) => n.dataset.widgetId === one?.id && boardFile(n)?.id === one?.boardId);
        if (node && node !== selected && !also.includes(node)) {
            also.push(node);
            node.setAttribute("data-picked-also", "");
        }
    }
    if (also.length) refreshLabel();
}
// The camera is owned by this running frame, not by incoming widget updates.
let cameraTimer = 0;
function saveCamera() {
    clearTimeout(cameraTimer);
    cameraTimer = 0;
    const row = document.getElementById("wf-context"),
        ny = y + (row.hidden ? 0 : row.offsetHeight);
    window.hyper?.setState({ camera: { x: Math.round(x * 100) / 100, y: Math.round(ny * 100) / 100, z: Math.round(z * 10000) / 10000 } });
}
function queueCamera() {
    clearTimeout(cameraTimer);
    cameraTimer = setTimeout(saveCamera, 180);
}
// The frame can be running before the panel has given it a size; a camera worked out for an empty view would be wrong for good.
function whenSized(fn) {
    const ok = () => view.clientWidth > 40 && view.clientHeight > 40;
    if (ok() || typeof ResizeObserver !== "function") return fn();
    const ro = new ResizeObserver(() => {
        if (ok()) {
            ro.disconnect();
            fn();
        }
    });
    ro.observe(view);
}
const saved = window.hyper?.state?.camera;
if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y) && Number.isFinite(saved.z) && saved.z >= 0.05 && saved.z <= 4) {
    x = saved.x;
    y = saved.y;
    z = saved.z;
    draw();
} else {
    whenSized(home);
}
view.addEventListener("wheel", queueCamera, { passive: true });
view.addEventListener("pointermove", () => {
    if (drag?.live) queueCamera();
});
view.addEventListener("dragstart", (e) => e.preventDefault());
for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
    view.addEventListener(type, () => {
        if (cameraTimer) saveCamera();
    });
for (const id of ["zin", "zout", "reset", "fit"]) document.getElementById(id).addEventListener("click", saveCamera);
window.addEventListener("pagehide", () => {
    if (cameraTimer) saveCamera();
});
// Moves the camera so that a board or a widget fills the view; the agent asks for it through state.focus (wireframer.focus).
function focusNode(node, select) {
    if (!node) return;
    stopGlide();
    if (select) choose(node, true);
    const r = node.getBoundingClientRect(),
        s = scene.getBoundingClientRect(),
        lx = (r.left - s.left) / z,
        ly = (r.top - s.top) / z,
        lw = Math.max(1, r.width / z),
        lh = Math.max(1, r.height / z),
        pad = 56,
        vw = view.clientWidth,
        vh = view.clientHeight;
    const nz = Math.max(0.25, Math.min(1.5, (vw - pad * 2) / lw, (vh - pad * 2) / lh));
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!calm) scene.style.transition = "transform .28s ease";
    x = (vw - lw * nz) / 2 - lx * nz;
    y = (vh - lh * nz) / 2 - ly * nz;
    z = nz;
    draw();
    if (!calm) glide = setTimeout(stopGlide, 320);
    rehover();
    saveCamera();
}
let focusDone = window.hyper?.state?.focusDone;
function applyFocus(state) {
    const f = state?.focus;
    if (!f || typeof f.id !== "string" || f.n === focusDone || f.n === state.focusDone) return;
    focusDone = f.n;
    const node = widgets.find((n) => n.dataset.widgetId === f.id);
    if (!node) return;
    focusNode(node, true);
    window.hyper?.setState({ focusDone: f.n });
}
const boardsBtn = document.getElementById("wf-boards-btn"),
    boardsMenu = document.createElement("div"),
    boards = [...scene.querySelectorAll(".wf-board")];
boardsMenu.id = "wf-boards";
boardsMenu.className = "w-menu wf-pop";
boardsMenu.setAttribute("popover", "");
boardsMenu.setAttribute("role", "menu");
boardsMenu.setAttribute("aria-label", "Boards");
boardsBtn.querySelector("span").textContent = "Boards " + boards.length + " ▾";
for (const b of boards) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "w-menu-item";
    item.setAttribute("role", "menuitem");
    item.textContent = b.dataset.selectionLabel || b.dataset.widgetId;
    if (b.hasAttribute("data-wf-error")) item.dataset.danger = "";
    item.onclick = () => {
        boardsMenu.hidePopover();
        focusNode(b, true);
    };
    boardsMenu.append(item);
}
document.body.append(boardsMenu);
// Problems found while rendering (a failed board, a duplicate id): a red count that lists them and jumps to the board.
const problemsBtn = document.getElementById("wf-problems"),
    problemsList = document.createElement("div");
problemsList.id = "wf-problems-list";
problemsList.className = "w-menu wf-pop";
problemsList.setAttribute("popover", "");
problemsList.setAttribute("aria-label", "Problems");
for (const p of data.problems) {
    const row = document.createElement("button"),
        head = document.createElement("b"),
        board = data.boards.find((b) => b.id === p.boardId);
    row.type = "button";
    row.className = "wf-problem";
    head.textContent = board ? board.caption : p.boardId;
    row.append(head, document.createTextNode(p.message));
    row.onclick = () => {
        problemsList.hidePopover();
        focusNode(
            widgets.find((n) => n.dataset.widgetId === "screen." + p.boardId),
            true,
        );
    };
    problemsList.append(row);
}
document.body.append(problemsList);
problemsBtn.hidden = !data.problems.length;
problemsBtn.querySelector("span").textContent = data.problems.length + (data.problems.length === 1 ? " problem" : " problems");
for (const [btn, pop] of [
    [boardsBtn, boardsMenu],
    [problemsBtn, problemsList],
])
    pop.addEventListener("beforetoggle", (e) => {
        if (e.newState !== "open") return;
        const r = btn.getBoundingClientRect();
        pop.style.left = Math.max(4, Math.min(r.left, innerWidth - Math.min(520, innerWidth * 0.92) - 4)) + "px";
        pop.style.top = r.bottom + 4 + "px";
    });
function applyState(state) {
    restore(state);
    whenSized(() => applyFocus(window.hyper?.state || state));
}
applyState(window.hyper?.state);
window.hyper?.onState(applyState);
{
    const old = window.hyper?.state?.selectedWidget;
    if (old && Object.keys(old).some((k) => k !== "id" && k !== "boardId"))
        window.hyper.setState({
            selectedWidget: selected ? { id: selected.dataset.widgetId, boardId: boardFile(selected)?.id || null } : null,
        });
}
const ask = document.getElementById("wf-ask");
// The shell popup of this tab's kind (wireframer.askPopup) opens beside the selection; the page gives only the id.
function compose() {
    if (!selected) {
        badge.textContent = "Select an item first";
        return;
    }
    const r = selected.getBoundingClientRect();
    window.hyper.popup(
        { id: selected.dataset.widgetId, board: boardFile(selected)?.id, ...(also.length ? { also: also.map((n) => ({ id: n.dataset.widgetId, board: boardFile(n)?.id })) } : {}) },
        { x: Math.max(8, Math.min(innerWidth - 8, r.left)), y: Math.max(29, Math.min(innerHeight - 8, r.bottom)) },
    );
}
ask.addEventListener("click", (e) => {
    if (e.isTrusted) compose();
});
window.addEventListener("keydown", (e) => {
    if (
        e.isTrusted &&
        e.key === "Enter" &&
        !e.repeat &&
        !e.isComposing &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        !e.altKey &&
        !overlay() &&
        // Browse: Enter belongs to what has the focus on the board (a summary, a field), not to Ask
        !browseMode &&
        !origin(e).closest?.("button,a,.tools,dialog,[popover],input,textarea,select,[contenteditable]") &&
        selected
    ) {
        e.preventDefault();
        compose();
    }
});
// A board never sends a form anywhere, with any tool (the frame's policy refuses it too: form-action 'none').
for (const place of [view, ...roots]) place.addEventListener("submit", (e) => e.preventDefault(), true);
view.addEventListener("contextmenu", (e) => {
    // Browse leaves the browser's own menu: Copy for the selected text
    if (!e.isTrusted || browseMode) return;
    const node = hit(origin(e));
    if (!node) return;
    e.preventDefault();
    mark(null);
    choose(node, true);
    compose();
});
document.getElementById("wf-clear").onclick = () => {
    choose(null, true);
    mark(null);
};
parentBtn.onclick = () => {
    const p = parentOf(selected);
    if (p) choose(p, true);
};
document.getElementById("wf-copy").onclick = async (e) => {
    const label = e.currentTarget.querySelector("span"),
        id = selected?.dataset.widgetId;
    if (!id) return;
    let ok = false;
    try {
        await navigator.clipboard.writeText(id);
        ok = true;
    } catch {
        const t = document.createElement("textarea");
        t.value = id;
        document.body.append(t);
        t.select();
        try {
            ok = document.execCommand("copy");
        } catch {}
        t.remove();
    }
    label.textContent = ok ? "Copied" : "Copy failed";
    setTimeout(() => {
        label.textContent = "Copy id";
    }, 1200);
};
// The host page navigates this frame to the same address, so the boards are rendered again from source.
document.getElementById("wf-refresh").onclick = () => {
    if (cameraTimer) saveCamera();
    window.hyper.setState({ redraw: (Number(window.hyper.state?.redraw) || 0) + 1 });
    window.hyper.reload();
};
// The boards whose picture changed since this tab drew them last (the server compares) are outlined for a
// moment, so an edit made by the agent — or a save in an editor — is seen where it landed.
{
    const changed = boards.filter((b) => (data.changed || []).includes(b.dataset.widgetId.slice(7)));
    for (const b of changed) b.setAttribute("data-changed", "");
    if (changed.length) {
        badge.textContent = "Updated: " + changed.map((b) => b.dataset.selectionLabel).join(", ");
        setTimeout(() => {
            for (const b of changed) b.removeAttribute("data-changed");
        }, 2600);
    }
}
