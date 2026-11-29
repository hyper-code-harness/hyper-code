// Mind map page (read-only): lays the tree out on both sides of the centre, draws curved branches, folds, pans, zooms,
// opens branch articles in a side panel and follows changes made to the file elsewhere. Fold state stays in the browser.
(() => {
"use strict";
const MM = window.MM;
const PALETTE = ["#ff6b6b", "#f59f00", "#37b24d", "#1c7ed6", "#7048e8", "#e64980", "#0ca678", "#f76707", "#4263eb", "#ae3ec9"];
const HGAP = [0, 56, 40, 32, 28], VGAP = [0, 22, 10, 6, 4];
const $nodes = document.getElementById("nodes"), $links = document.getElementById("links"), $stage = document.getElementById("stage");
const $status = document.getElementById("status");
const NS = "http://www.w3.org/2000/svg";

let root = MM.root, version = MM.version, uid = 0, selected = null, openDoc = null;
const FOLD_KEY = "mmFold:" + MM.path;
const $doc = document.getElementById("doc"), $docBody = document.getElementById("doc-body"), $docTitle = document.getElementById("doc-title");
const view = { x: 0, y: 0, z: 1 };
const els = new Map(); // node id -> { el, path }

const say = (t) => { $status.textContent = t; };
const prep = (n, parent, depth) => {
    n._id ??= ++uid; n._parent = parent; n._depth = depth; n.children ??= [];
    n.children.forEach(c => prep(c, n, depth + 1));
};
const walk = (n, f) => { f(n); n.children.forEach(c => walk(c, f)); };
const visible = (n) => { for (let p = n._parent; p; p = p._parent) if (p.folded) return false; return true; };
const count = (n) => n.children.reduce((s, c) => s + 1 + count(c), 0);
const pathOf = (n) => { const p = []; for (let x = n; x._parent; x = x._parent) p.unshift(x._parent.children.indexOf(x)); return p; };
const byPath = (p) => { let n = root; for (const i of p) { n = n.children[i]; if (!n) return null; } return n; };
const widgetId = (n) => (MM.path.replace(/\.mindmap\.ts$/, "").split("/").pop() + "." + (n._parent ? "b" + pathOf(n).join("-") : "centre")).slice(0, 160);

// Each first-level branch keeps one colour for its whole subtree, and a side: right first, then balance by size.
function sides() {
    const kids = root.children; let r = 0, l = 0;
    kids.forEach((c, i) => {
        c._color = PALETTE[i % PALETTE.length];
        const w = 1 + (c.folded ? 0 : count(c));
        if (c._side === undefined || kids.length < 3) c._side = (kids.length < 3 || r <= l) ? 1 : -1;
        c._side === 1 ? (r += w) : (l += w);
        walk(c, d => { d._color = c._color; d._side = c._side; });
    });
}

// DOM: one absolutely positioned element per node, reused across renders so moves animate.
function ensure(n) {
    let rec = els.get(n._id);
    if (!rec) {
        const el = document.createElement("div");
        el.className = "node";
        el.innerHTML = `<span class="t"></span><span class="k"></span><span class="a" title="Статья (двойной клик)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8"/><path d="M16 17H8"/></svg></span>`;
        const path = document.createElementNS(NS, "path");
        $nodes.appendChild(el); $links.appendChild(path);
        rec = { el, path, n };
        el._n = n;
        els.set(n._id, rec);
    }
    rec.n = n; rec.el._n = n;
    const t = rec.el.firstChild;
    if (t.textContent !== n.text) t.textContent = n.text || " ";
    rec.el.className = `node d${Math.min(n._depth, 5)} ${n._side === -1 ? "left" : "right"}${n.folded && n.children.length ? " folded" : ""}${selected === n ? " sel" : ""}${n.doc ? " has-doc" : ""}${openDoc === n ? " doc-open" : ""}`;
    rec.el.style.setProperty("--c", n._depth === 0 ? "var(--ink)" : n._color);
    rec.el.dataset.widgetId = widgetId(n);
    rec.el.dataset.selectionLabel = (n.text || "").slice(0, 120);
    const k = rec.el.querySelector(".k");
    k.textContent = n.children.length ? (n.folded ? String(count(n)) : "–") : "";
    k.style.display = n.children.length && n._depth > 0 ? "" : "none";
    rec.el.querySelector(".a").style.display = n.doc ? "" : "none";
    return rec;
}

function layout() {
    prep(root, null, 0); sides();
    const live = new Set();
    walk(root, n => { live.add(n._id); const r = ensure(n); r.w = r.el.offsetWidth; r.h = r.el.offsetHeight; });
    for (const [id, r] of els) if (!live.has(id)) { r.el.remove(); r.path.remove(); els.delete(id); }
    const R = (n) => els.get(n._id);
    // Height of a subtree: its own box or its visible children stacked, whichever is taller.
    const size = (n) => {
        const r = R(n), kids = n.folded ? [] : n.children, gap = VGAP[Math.min(n._depth + 1, 4)];
        const sum = kids.reduce((s, c) => s + size(c), 0) + Math.max(0, kids.length - 1) * gap;
        return (r.sub = Math.max(r.h, sum));
    };
    const place = (n, x, yMid, side) => {
        const r = R(n); r.x = side === 1 ? x : x - r.w; r.y = yMid - r.h / 2;
        if (n.folded) return;
        const gap = VGAP[Math.min(n._depth + 1, 4)], h = HGAP[Math.min(n._depth + 1, 4)];
        const total = n.children.reduce((s, c) => s + R(c).sub, 0) + Math.max(0, n.children.length - 1) * gap;
        let y = yMid - total / 2;
        for (const c of n.children) { place(c, side === 1 ? r.x + r.w + h : r.x - h, y + R(c).sub / 2, side); y += R(c).sub + gap; }
    };
    const rr = R(root); rr.x = -rr.w / 2; rr.y = -rr.h / 2;
    for (const side of [1, -1]) {
        const kids = root.folded ? [] : root.children.filter(c => c._side === side);
        kids.forEach(size);
        const total = kids.reduce((s, c) => s + R(c).sub, 0) + Math.max(0, kids.length - 1) * VGAP[1];
        let y = -total / 2;
        for (const c of kids) { place(c, side === 1 ? rr.x + rr.w + HGAP[1] : rr.x - HGAP[1], y + R(c).sub / 2, side); y += R(c).sub + VGAP[1]; }
    }
    // Hidden nodes shrink into their nearest visible ancestor, so folding and unfolding animate.
    walk(root, n => {
        const r = R(n), show = visible(n);
        if (!show) { let p = n._parent; while (!visible(p)) p = p._parent; const pr = R(p); r.x = pr.x + pr.w / 2 - r.w / 2; r.y = pr.y + pr.h / 2 - r.h / 2; }
        r.el.style.transform = `translate(${r.x}px, ${r.y}px)` + (show ? "" : " scale(.3)");
        r.el.style.opacity = show ? "1" : "0";
        r.el.style.pointerEvents = show ? "" : "none";
        if (!n._parent) { r.path.setAttribute("d", ""); return; }
        const p = R(n._parent), side = n._side, d = n._depth;
        // Pills attach at their middle; underlined branches at the line under the text.
        const anchorY = (q, depth) => depth <= 1 ? q.y + q.h / 2 : q.y + q.h - 1;
        const x1 = side === 1 ? p.x + p.w : p.x, y1 = anchorY(p, d - 1);
        const x2 = side === 1 ? r.x : r.x + r.w, y2 = anchorY(r, d);
        const mx = (x1 + x2) / 2;
        const dd = show ? `M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}` + (d >= 2 ? `H${side === 1 ? r.x + r.w : r.x}` : "") : `M${x1} ${y1}C${x1} ${y1} ${x1} ${y1} ${x1} ${y1}` + (d >= 2 ? `H${x1}` : "");
        r.path.setAttribute("d", dd);
        r.path.setAttribute("stroke", n._color);
        r.path.setAttribute("stroke-width", String(Math.max(1.6, 4.5 - d * 0.9)));
        r.path.style.opacity = show ? "1" : "0";
    });
    applyView();
}

function applyView() { $stage.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`; }
function fit() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    walk(root, n => { if (!visible(n)) return; const r = els.get(n._id); x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); });
    const W = innerWidth, H = innerHeight - 60, pad = 40;
    view.z = Math.min(1.4, Math.max(0.2, Math.min((W - pad * 2) / (x1 - x0 || 1), (H - pad * 2) / (y1 - y0 || 1))));
    view.x = W / 2 - (x0 + x1) / 2 * view.z; view.y = H / 2 - (y0 + y1) / 2 * view.z + 10;
    $stage.style.transition = "transform .35s cubic-bezier(.2,.8,.2,1)"; applyView();
    setTimeout(() => { $stage.style.transition = ""; }, 400);
}
// Keep a node in view after keyboard moves.
function reveal(n) {
    const r = els.get(n._id); if (!r) return;
    const sx = view.x + r.x * view.z, sy = view.y + r.y * view.z, m = 60;
    let dx = 0, dy = 0;
    if (sx < m) dx = m - sx; else if (sx + r.w * view.z > innerWidth - m) dx = innerWidth - m - sx - r.w * view.z;
    if (sy < m) dy = m - sy; else if (sy + r.h * view.z > innerHeight - 70) dy = innerHeight - 70 - sy - r.h * view.z;
    if (dx || dy) { view.x += dx; view.y += dy; $stage.style.transition = "transform .25s"; applyView(); setTimeout(() => { $stage.style.transition = ""; }, 300); }
}

// Fold state belongs to the viewer: kept per map in localStorage by branch path, never written to the file.
function saveFolds() { const f = {}; walk(root, n => { if (n.children.length) f[pathOf(n).join("-")] = !!n.folded; }); try { localStorage[FOLD_KEY] = JSON.stringify(f); } catch {} }
function loadFolds() { let f; try { f = JSON.parse(localStorage[FOLD_KEY] || "null"); } catch {} if (!f) return; prep(root, null, 0); walk(root, n => { const k = pathOf(n).join("-"); if (k in f && n.children.length) n.folded = f[k]; }); }

// Following the file: the agent or an editor changed it — take the new version (ETag, 304 when unchanged).
async function poll() {
    if (document.hidden) return;
    try {
        const res = await fetch(`${location.pathname}?path=${encodeURIComponent(MM.path)}&raw=1`, { cache: "no-cache", headers: version ? { "if-none-match": `"${version}"` } : {} });
        if (res.status !== 200) return;
        const r = await res.json();
        if (r.version === version) return;
        const keep = selected ? pathOf(selected) : null, keepDoc = openDoc ? pathOf(openDoc) : null;
        version = r.version; root = r.root; selected = null; openDoc = null;
        els.forEach(x => { x.el.remove(); x.path.remove(); }); els.clear();
        loadFolds(); layout(); if (keep) select(byPath(keep) || root);
        if (keepDoc) { const d = byPath(keepDoc); d?.doc ? showDoc(d) : closeDoc(); }
        say(r.error ? "ошибка в файле карты" : "обновлено из файла");
    } catch {}
}
setInterval(poll, 2000);

function select(n) { const changed = selected !== n; selected = n; for (const r of els.values()) r.el.classList.toggle("sel", r.n === n); if (n) reveal(n); if (changed) track(); }
// Unfolding opens one level by default: children that have their own children come up folded ("step" mode,
// a viewer preference). Shift/Alt on the dot or "*" opens or closes the whole subtree.
let step = localStorage.mmStep !== "0";
function toggle(n, deep = false) {
    if (!n.children.length) return;
    const open = n.folded;
    if (deep) walk(n, d => { if (d.children.length) d.folded = !open; });
    else { n.folded = !open; if (open && step) n.children.forEach(c => { if (c.children.length) c.folded = true; }); }
    layout(); saveFolds();
}
// Show the map down to a depth: levels 1..n open, deeper branches folded; 0 = everything.
function showLevels(depth) {
    walk(root, n => { n.folded = depth > 0 && n._depth >= depth && n.children.length > 0; });
    layout(); saveFolds(); setTimeout(fit, 400); markLevel(depth);
}
function markLevel(depth) { document.querySelectorAll("#bar [data-level]").forEach(b => b.classList.toggle("on", Number(b.dataset.level) === depth)); }
function markStep() { const b = document.querySelector("#bar [data-act=step]"); if (b) { b.classList.toggle("on", step); b.title = step ? "Раскрывать по одному уровню (вкл)" : "Раскрывать ветку целиком (вкл)"; } }

// Articles: a popup over almost the whole page; the fragment comes sanitized from GET /mindmapper/doc.
// `openDoc` is the branch whose article is shown (null for an article reached by a link inside another one).
let docPath = null;
const docNodes = () => { const out = []; walk(root, n => { if (n.doc) out.push(n); }); return out; };
function showDoc(n) {
    if (!n?.doc) { if (n) say("у ветки нет статьи"); return; }
    openDoc = n; unfoldTo(n); layout(); select(n);
    loadDoc(n.doc, n.text);
}
async function loadDoc(doc, title) {
    docPath = doc;
    const list = docNodes(), i = openDoc ? list.indexOf(openDoc) : -1;
    $doc.querySelector("[data-act=prev]").disabled = i <= 0;
    $doc.querySelector("[data-act=next]").disabled = i < 0 || i >= list.length - 1;
    $docTitle.textContent = title; $doc.hidden = false; $docBody.innerHTML = '<p class="missing">…</p>';
    track();
    try {
        const res = await fetch(`/mindmapper/doc?map=${encodeURIComponent(MM.path)}&doc=${encodeURIComponent(doc)}`, { cache: "no-cache" });
        if (docPath !== doc) return;
        $docBody.innerHTML = await res.text();
        const frag = $docBody.querySelector("article")?.dataset.fragment;
        const slug = (t) => t.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s+/g, "-");
        const target = frag && [...$docBody.querySelectorAll("h1,h2,h3,h4,h5,h6,[id]")].find(h => h.id === frag || slug(h.textContent) === slug(frag));
        if (target) target.scrollIntoView({ block: "start" }); else $docBody.scrollTop = 0;
    } catch (e) { $docBody.innerHTML = ""; const p = document.createElement("p"); p.className = "missing"; p.textContent = "ошибка: " + e.message; $docBody.append(p); }
    $doc.querySelector("[data-act=close]").focus({ preventScroll: true });
}
function stepDoc(d) { const list = docNodes(), i = openDoc ? list.indexOf(openDoc) : -1; const n = list[i + d]; if (n) showDoc(n); }
async function createDoc() {
    if (!docPath) return;
    const res = await fetch("/mindmapper/doc", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-csrf-token": MM.csrf },
        body: JSON.stringify({ map: MM.path, doc: docPath.split("#")[0], title: $docTitle.textContent }) });
    if (!res.ok) { say("не создано: " + ((await res.json().catch(() => ({}))).error || res.status)); return; }
    say("статья создана: " + (await res.json()).rel); loadDoc(docPath, $docTitle.textContent);
}
function closeDoc() { const n = openDoc; openDoc = null; docPath = null; $doc.hidden = true; $docBody.innerHTML = ""; layout(); track(); if (n) { select(n); document.body.focus(); } }

// Search: "/" opens the field; matching branches are marked, their folded ancestors open, Enter walks the hits.
const $search = document.getElementById("search");
let hits = [], hit = -1;
function unfoldTo(n) { for (let p = n._parent; p; p = p._parent) p.folded = false; }
function runSearch() {
    const q = $search.value.trim().toLowerCase();
    hits = []; hit = -1;
    walk(root, n => { if (q && n.text.toLowerCase().includes(q)) hits.push(n); });
    hits.forEach(unfoldTo);
    layout();
    for (const r of els.values()) { r.el.classList.toggle("hit", hits.includes(r.n)); r.el.classList.toggle("dim", !!q && !hits.includes(r.n)); }
    say(q ? (hits.length ? `найдено: ${hits.length}` : "ничего не найдено") : "");
    if (hits.length) nextHit(1);
}
function nextHit(d) { if (!hits.length) return; hit = (hit + d + hits.length) % hits.length; select(hits[hit]); say(`${hit + 1} из ${hits.length}`); }
function openSearch() { document.body.classList.add("searching"); $search.focus(); $search.select(); }
function closeSearch() { $search.value = ""; document.body.classList.remove("searching"); runSearch(); document.body.focus(); }
$search.addEventListener("input", runSearch);
$search.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); nextHit(e.shiftKey ? -1 : 1); }
    else if (e.key === "Escape") { e.preventDefault(); closeSearch(); }
});

// Address of what is shown: #node=<texts from the centre, joined by " / ">&doc=1 — the page can be linked and
// reopened on the same branch and article. The canvas tab gets the same as its state, so the agent sees it.
const nodeKey = (n) => { const t = []; for (let x = n; x && x._parent; x = x._parent) t.unshift(x.text); return t.join(" / "); };
const byKey = (k) => { let n = root; for (const t of k.split(" / ")) { n = n.children.find(c => c.text === t); if (!n) return null; } return n; };
let trackTimer = 0, booted = false;
setTimeout(() => { booted = true; }, 1500); // the first select(root) must not wipe the state the tab kept
function track() {
    clearTimeout(trackTimer);
    trackTimer = setTimeout(() => {
        const node = selected && selected !== root ? nodeKey(selected) : "";
        const doc = openDoc ? openDoc.doc : docPath;
        const h = new URLSearchParams();
        if (node) h.set("node", node);
        if (doc && openDoc) h.set("doc", "1"); else if (doc) h.set("article", doc);
        const hash = h.toString() ? "#" + h.toString() : "";
        if (hash !== location.hash) history.replaceState(null, "", location.pathname + location.search + hash);
        if (parent !== window && booted) parent.postMessage({ hyperCanvas: 1, type: "state", state: { node: node || null, doc: doc || null } }, "*");
    }, 250);
}
function applyAddress(h) {
    const q = new URLSearchParams(h.replace(/^#/, ""));
    const n = q.get("node") ? byKey(q.get("node")) : null;
    if (n) { unfoldTo(n); layout(); select(n); }
    if (n && q.get("doc")) showDoc(n);
    else if (q.get("article")) { openDoc = null; loadDoc(q.get("article"), q.get("article")); }
}
function copyLink() {
    track(); clearTimeout(trackTimer);
    const node = selected && selected !== root ? nodeKey(selected) : "";
    const h = new URLSearchParams(); if (node) h.set("node", node); if (openDoc) h.set("doc", "1");
    const url = `${location.origin}${location.pathname}?path=${encodeURIComponent(MM.path)}${h.toString() ? "#" + h : ""}`;
    navigator.clipboard?.writeText(url).then(() => say("ссылка скопирована"), () => { prompt("Ссылка", url); });
}
// The canvas restores the tab's state into the frame on load; use it when the address itself names nothing.
addEventListener("message", (e) => {
    const m = e.data;
    if (e.source !== parent || !m || m.hyperCanvas !== 1 || m.type !== "state" || !m.state || location.hash) return;
    if (m.state.node) applyAddress(`node=${encodeURIComponent(m.state.node)}${m.state.doc && byKey(m.state.node)?.doc === m.state.doc ? "&doc=1" : ""}`);
});

// Keyboard: arrows walk the map in screen directions, Space folds (Shift — whole subtree), * opens a subtree, - closes it,
// 1–9 show that many levels, 0 fits, Enter opens the article.
function move(dir) {
    const n = selected || root;
    if (dir === "left" || dir === "right") {
        const out = (dir === "right") === (n._side !== -1);
        if (!n._parent) { const k = root.children.find(c => c._side === (dir === "right" ? 1 : -1)); if (k) select(k); return; }
        if (out) { if (n.folded) toggle(n); if (n.children[0]) select(n.children[0]); }
        else select(n._parent);
        return;
    }
    if (!n._parent) return;
    const sib = n._parent.children.filter(c => !n._parent._parent ? c._side === n._side : true);
    const i = sib.indexOf(n) + (dir === "down" ? 1 : -1);
    if (sib[i]) select(sib[i]);
}
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); if (docPath) closeDoc(); else if (document.body.classList.contains("searching")) closeSearch(); else select(null); return; }
    if (docPath) { // the popup is open: it scrolls and selects text itself; ← → step through the articles
        if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.target.closest?.("input,textarea")) { e.preventDefault(); stepDoc(e.key === "ArrowLeft" ? -1 : 1); }
        return;
    }
    const n = selected || root, k = e.key;
    if (k === "/" || ((e.metaKey || e.ctrlKey) && k === "f")) { e.preventDefault(); openSearch(); }
    else if (k === "Enter") { e.preventDefault(); showDoc(n); }
    else if (k === " ") { e.preventDefault(); toggle(n, e.shiftKey); }
    else if (k === "*") { e.preventDefault(); if (n.children.length) { n.folded = true; toggle(n, true); } }
    else if (k === "-" || k === "_") { e.preventDefault(); if (n.children.length) { walk(n, d => { if (d.children.length) d.folded = true; }); layout(); saveFolds(); } }
    else if (k >= "1" && k <= "9") { e.preventDefault(); showLevels(Number(k)); }
    else if (k.startsWith("Arrow")) { e.preventDefault(); move(k.slice(5).toLowerCase()); }
    else if (k === "0") fit();
});

// Mouse: click selects (and folds on the dot), the article icon or a double click opens the article, drag pans, wheel zooms.
let drag = null;
document.addEventListener("pointerdown", (e) => {
    if (e.target.closest("#bar") || e.target.closest("#doc")) return;
    const el = e.target.closest(".node");
    if (el) {
        // The icon is an <svg>: the event target is its <path>, so look up the nearest control, not the target's class.
        if (e.target.closest(".k")) toggle(el._n, e.shiftKey || e.altKey);
        else if (e.target.closest(".a")) { e.preventDefault(); select(el._n); showDoc(el._n); }
        else select(el._n);
        return;
    }
    select(null);
    drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
    document.body.style.cursor = "grabbing";
});
document.addEventListener("pointermove", (e) => { if (!drag) return; view.x = drag.vx + e.clientX - drag.x; view.y = drag.vy + e.clientY - drag.y; applyView(); });
document.addEventListener("pointerup", () => { drag = null; document.body.style.cursor = ""; });
document.addEventListener("dblclick", (e) => { const el = e.target.closest(".node"); if (el && !e.target.closest(".k") && !e.target.closest(".a")) showDoc(el._n); });
addEventListener("wheel", (e) => {
    if (e.target.closest?.("#doc")) return; // the article scrolls normally
    e.preventDefault();
    // Trackpad: two fingers pan, a pinch (ctrlKey) zooms. A mouse wheel (whole line steps) zooms.
    const pinch = e.ctrlKey || e.metaKey, mouse = e.deltaMode !== 0 || (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50);
    if (!pinch && !mouse) { view.x -= e.deltaX; view.y -= e.deltaY; applyView(); return; }
    const z = Math.min(3, Math.max(0.15, view.z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))));
    view.x = e.clientX - (e.clientX - view.x) * z / view.z; view.y = e.clientY - (e.clientY - view.y) * z / view.z; view.z = z; applyView();
}, { passive: false });
document.getElementById("bar").addEventListener("click", (e) => {
    const act = e.target.closest("button")?.dataset.act;
    if (act === "fit") fit();
    else if (act === "level") showLevels(Number(e.target.closest("button").dataset.level));
    else if (act === "step") { step = !step; localStorage.mmStep = step ? "1" : "0"; markStep(); say(step ? "раскрытие по одному уровню" : "раскрытие веткой целиком"); }
    else if (act === "search") document.body.classList.contains("searching") ? closeSearch() : openSearch();
    else if (act === "link") copyLink();
    else if (act === "theme") { document.documentElement.classList.toggle("dark"); localStorage.mmTheme = document.documentElement.classList.contains("dark") ? "dark" : ""; }
});
addEventListener("resize", () => fit());
$doc.addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "close") closeDoc();
    else if (act === "prev" || act === "next") stepDoc(act === "prev" ? -1 : 1);
    else if (act === "create") createDoc();
    const a = e.target.closest("a[href^='#mm-doc=']");
    if (a) { // a link to another article: open it here, on its branch when one links it
        e.preventDefault();
        const doc = decodeURIComponent(a.getAttribute("href").slice(8));
        const n = docNodes().find(x => x.doc === doc || x.doc.split("#")[0] === doc);
        if (n && n.doc === doc) showDoc(n); else { openDoc = null; layout(); loadDoc(doc, n ? n.text : doc.split("/").pop()); }
    }
});
// A click on the dimmed map around the popup closes it.
document.addEventListener("pointerdown", (e) => { if (docPath && !e.target.closest("#doc")) { e.stopImmediatePropagation(); closeDoc(); } }, true);

if (localStorage.mmTheme === "dark" || (!localStorage.mmTheme && matchMedia("(prefers-color-scheme: dark)").matches)) document.documentElement.classList.add("dark");
loadFolds(); layout(); fit(); select(root); markStep();
if (location.hash) applyAddress(location.hash);
say(version ? "" : "файла карты ещё нет");
})();
