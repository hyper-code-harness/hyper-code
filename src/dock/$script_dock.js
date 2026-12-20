// The Dock's own editing: right click for hide / move / pin / reset — no drag, the order is the default
// one. Moves happen in place (entries keep their live scripts), then the new
// layout is saved for this person. Showing a hidden entry or resetting reloads the page.
(() => {
    if (window.__hyperDockInstalled) return;
    window.__hyperDockInstalled = true;
    const dock = () => document.getElementById('dock');
    const zone = name => document.getElementById('dock-' + name);
    const ids = el => el ? [...el.querySelectorAll(':scope > .dock-item[data-dock-id]')].map(x => x.dataset.dockId) : [];
    const hidden = () => { try { return JSON.parse(dock()?.dataset.dockHidden || '[]'); } catch { return []; } };
    const labels = () => { try { return JSON.parse(dock()?.dataset.dockLabels || '{}'); } catch { return {}; } };
    async function save(extra = {}) {
        const body = { top: ids(zone('top')), bottom: ids(zone('bottom')), hidden: hidden(), ...extra };
        const res = await fetch('/dock/layout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        if (!res.ok) { window.toast?.({ level: 'error', message: 'Could not save the Dock' }); return null; }
        const saved = await res.json();
        if (dock() && saved.layout) dock().dataset.dockHidden = JSON.stringify(saved.layout.hidden || []);
        return saved;
    }
    async function reset() {
        await fetch('/dock/layout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reset: true }) });
        location.reload();
    }

    // ── context menu ────────────────────────────────────────────────────────
    let menu = null;
    const close = () => { menu?.remove(); menu = null; };
    function open(x, y, entries) {
        close();
        menu = document.createElement('div');
        menu.setAttribute('role', 'menu');
        menu.className = 'fixed z-[60] min-w-44 rounded-lg border border-ui-border bg-base-100 p-1 text-xs shadow-xl';
        for (const entry of entries) {
            if (entry === '-') { const hr = document.createElement('div'); hr.className = 'my-1 border-t border-ui-border'; menu.appendChild(hr); continue; }
            const b = document.createElement('button');
            b.type = 'button';
            b.setAttribute('role', 'menuitem');
            b.className = 'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-muted hover:bg-base-200 hover:text-base-content';
            b.innerHTML = `<i class="ph ${entry.icon}" aria-hidden="true"></i>`;
            b.append(entry.label);
            b.addEventListener('click', () => { close(); entry.run(); });
            menu.appendChild(b);
        }
        document.body.appendChild(menu);
        menu.style.left = x + 'px';
        menu.style.top = Math.min(y, innerHeight - menu.offsetHeight - 8) + 'px';
    }
    document.addEventListener('click', e => { if (menu && !menu.contains(e.target)) close(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    document.addEventListener('contextmenu', e => {
        const bar = e.target.closest?.('#dock');
        if (!bar) return;
        // The fixed buttons (menu circle, pin, panel) have no context menu: everything they offer is a click.
        if (e.target.closest('[data-dock-fixed]')) return;
        e.preventDefault();
        const item = e.target.closest('.dock-item[data-dock-id]');
        const names = labels();
        const entries = [];
        if (item) {
            const id = item.dataset.dockId;
            const inTop = item.parentElement?.id === 'dock-top';
            const kind = item.dataset.dockPinned;
            if (kind) entries.push({ icon: 'ph-push-pin-slash', label: 'Unpin ' + (names[id] || id), run: () => { item.remove(); pin(kind, id.slice(kind.length + 1), false); } });
            else entries.push({ icon: 'ph-eye-slash', label: 'Hide ' + (names[id] || id), run: () => { const h = hidden(); h.push(id); item.remove(); save({ hidden: h }); } });
            entries.push({ icon: inTop ? 'ph-arrow-line-down' : 'ph-arrow-line-up', label: inTop ? 'Move to bottom' : 'Move to top', run: () => { (inTop ? zone('bottom') : zone('top'))?.appendChild(item); save(); } });
            entries.push('-');
        }
        for (const id of hidden()) entries.push({ icon: 'ph-eye', label: 'Show ' + (names[id] || id), run: async () => { await save({ hidden: hidden().filter(x => x !== id) }); location.reload(); } });
        const here = location.pathname + location.search;
        const pinnedHere = !!document.querySelector(`#dock [data-dock-id="${CSS.escape('page:' + here)}"]`);
        const agentHere = /^\/agent\/([A-Za-z0-9_-]+)$/.exec(location.pathname)?.[1];
        if (agentHere && !document.querySelector(`#dock [data-dock-id="agent:${CSS.escape(agentHere)}"]`)) entries.push({ icon: 'ph-push-pin', label: 'Pin this chat', run: () => pin('agent', agentHere, true) });
        else if (!agentHere && !pinnedHere) entries.push({ icon: 'ph-push-pin', label: 'Pin this page', run: () => pin('page', here, true) });
        entries.push({ icon: 'ph-arrow-counter-clockwise', label: 'Reset Dock', run: reset });
        open(e.clientX + 2, e.clientY + 2, entries);
    });

    // ── refresh after a pin changes (HX-Trigger dock-refresh, or the dock.changed event) ──
    let refreshing = false;
    async function refresh() {
        if (refreshing || document.querySelector('#dock :popover-open')) return;
        refreshing = true;
        try {
            const res = await fetch('/dock', { cache: 'no-store' });
            if (!res.ok) return;
            const current = dock();
            if (!current) return;
            const tpl = document.createElement('template');
            tpl.innerHTML = (await res.text()).trim();
            const next = tpl.content.querySelector('#dock');
            if (!next) return;
            next.querySelectorAll('script').forEach(s => s.remove());
            hideTip(); // the hovered entry is about to be replaced: its tooltip would stay on screen
            current.replaceWith(next);
            window.htmx?.process?.(next);
            setup();
        } catch (_) { /* the next change retries */ } finally { refreshing = false; }
    }
    window.hyperDock = { refresh, pin };
    document.body.addEventListener('dock-refresh', refresh);
    window.hyperLive.subscribe({ name: 'dock', types: ['dock.changed'], onEvent: refresh, resync: refresh });

    async function pin(kind, target, pinned = true) {
        const res = await fetch('/dock/pin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, target, pinned }) });
        if (!res.ok) { window.toast?.({ level: 'error', message: 'Could not change the Dock' }); return; }
        refresh();
        document.body.dispatchEvent(new CustomEvent('nav-refresh'));
    }

    // ── mode: bar (icons) → menu (with labels) → dot (only the menu circle), per device; ⌘B / Ctrl+B cycles ──
    const MODES = ['bar', 'menu', 'dot'];
    const mode = () => document.documentElement.dataset.dockMode || 'bar';
    function paintMode() {
        const next = mode();
        document.querySelectorAll('[data-action="toggle-dock-panel"]').forEach(b => b.setAttribute('aria-pressed', String(next === 'menu')));
        document.querySelectorAll('[data-action="toggle-dock-pin"]').forEach(b => { b.title = next === 'dot' ? 'Pin the bar' : 'Collapse the bar into the circle'; b.setAttribute('aria-label', b.title); });
    }
    function setMode(next) {
        if (!MODES.includes(next)) next = 'bar';
        if (next === 'bar') delete document.documentElement.dataset.dockMode; else document.documentElement.dataset.dockMode = next;
        try { localStorage.setItem('hyper-dock-mode', next); } catch (_) {}
        document.body.dispatchEvent(new CustomEvent('dock-mode', { detail: { mode: next } }));
        paintMode();
        syncResizerAria();
        if (next === 'menu') loadPanel(true);
    }
    // The side panel (projects, recent chats) is fetched the first time it is shown, then lives on the agents topic.
    function loadPanel(fresh = false) {
        const panel = document.getElementById('dock-panel');
        if (!panel) return;
        // Empty: fetch it (htmx's own load trigger covers a page that opens in menu mode; this covers a switch).
        // The open chat's row is marked by the server (GET /dock/panel reads the page address htmx sends), and the
        // panel re-asks after every swap of #main (its hx-trigger), so nothing here tracks the address.
        // A panel opened again re-asks too: while it was hidden the person may have moved to another chat.
        if (fresh || !panel.firstElementChild) panel.dispatchEvent(new Event('dock-panel-load'));
    }
    document.addEventListener('click', e => {
        const b = e.target.closest?.('[data-action="toggle-dock-pin"]');
        if (!b) return;
        e.preventDefault();
        setMode(mode() === 'dot' ? 'bar' : 'dot');
        b.blur();
    });
    document.addEventListener('click', e => { if (e.target.closest?.('[data-action="toggle-dock-panel"]')) { e.preventDefault(); setMode(mode() === 'menu' ? 'bar' : 'menu'); } });
    document.addEventListener('click', e => { if (e.target.closest?.('#dock [data-action="open-global-menu"]')) { e.preventDefault(); window.__navOpen?.(); } });
    document.addEventListener('click', e => { const b = e.target.closest?.('[data-dock-mode-set]'); if (b) { e.preventDefault(); setMode(b.dataset.dockModeSet); } });
    window.hyperDockMode = { get: mode, set: setMode };
    // Bound to ⌘B / Ctrl+B in src/keys/$keymap_default.ts.
    (window.hyperCommands ??= {})['dock.cycleMode'] = {
        title: 'Cycle the Dock: bar → menu → dot', group: 'dock',
        run: () => setMode(MODES[(MODES.indexOf(mode()) + 1) % MODES.length]),
        when: () => !!dock(),
    };
    // ── side panel resize (#dock-panel-resizer): drag, double-click reset, keyboard, localStorage ──
    const PANEL_WIDTH_KEY = 'hyper-dock-panel-width';
    const PANEL_MIN = 180;
    const PANEL_MAX = 480;
    const PANEL_STEP = 16;
    const PANEL_STEP_LARGE = 48;

    const panelMax = () => Math.min(PANEL_MAX, Math.floor(window.innerWidth * 0.5));
    const panelMin = () => Math.min(PANEL_MIN, panelMax());
    const clampPanelWidth = value => Math.round(Math.max(panelMin(), Math.min(value, panelMax())));
    const parsePanelWidth = raw => {
        if (raw === null || raw === undefined || String(raw).trim() === '') return null;
        const n = Number(raw);
        return Number.isFinite(n) && n > 0 ? clampPanelWidth(n) : null;
    };
    const defaultPanelWidth = () => {
        const rootFont = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        return clampPanelWidth(16.5 * rootFont);
    };
    const currentPanelWidth = () => {
        const panel = document.getElementById('dock-panel');
        const measured = panel?.getBoundingClientRect().width;
        if (measured && measured > 0) return clampPanelWidth(measured);
        let stored = null;
        try { stored = parsePanelWidth(localStorage.getItem(PANEL_WIDTH_KEY)); } catch (_) {}
        return stored ?? defaultPanelWidth();
    };
    function syncResizerAria(width) {
        const handle = document.querySelector('[data-dock-resizer]');
        if (!handle) return;
        const min = panelMin();
        const max = panelMax();
        const now = width != null ? clampPanelWidth(width) : currentPanelWidth();
        handle.setAttribute('aria-valuemin', String(min));
        handle.setAttribute('aria-valuemax', String(max));
        handle.setAttribute('aria-valuenow', String(now));
    }
    function applyPanelWidth(width, { persist = false } = {}) {
        const root = document.documentElement;
        if (width == null) {
            root.style.removeProperty('--dock-panel-w');
            if (persist) { try { localStorage.removeItem(PANEL_WIDTH_KEY); } catch (_) {} }
            syncResizerAria(defaultPanelWidth());
            return null;
        }
        const clamped = clampPanelWidth(width);
        root.style.setProperty('--dock-panel-w', `${clamped}px`);
        if (persist) { try { localStorage.setItem(PANEL_WIDTH_KEY, String(clamped)); } catch (_) {} }
        syncResizerAria(clamped);
        return clamped;
    }
    window.hyperDockWidth = {
        get: currentPanelWidth,
        set: width => applyPanelWidth(width, { persist: true }),
        reset: () => applyPanelWidth(null, { persist: true }),
    };

    // Another browser tab changed the mode or panel width: follow it.
    window.addEventListener('storage', e => {
        if (e.key === 'hyper-dock-mode') setMode(e.newValue || 'bar');
        if (e.key === PANEL_WIDTH_KEY || e.key === null) {
            try { if (e.storageArea && e.storageArea !== window.localStorage) return; } catch (_) {}
            applyPanelWidth(e.key === null ? null : parsePanelWidth(e.newValue), { persist: false });
        }
    });

    document.addEventListener('pointerdown', event => {
        const handle = event.target.closest?.('[data-dock-resizer]');
        if (!handle || event.button !== 0 || mode() !== 'menu') return;
        const panel = document.getElementById('dock-panel');
        if (!panel) return;
        event.preventDefault();
        const pointerId = event.pointerId;
        const startX = event.clientX;
        const startWidth = panel.getBoundingClientRect().width;
        const hadOverride = !!document.documentElement.style.getPropertyValue('--dock-panel-w');
        const expectPrimaryButton = (event.buttons & 1) === 1;
        try { handle.setPointerCapture(pointerId); } catch (_) {}
        document.documentElement.classList.add('dock-resizing');
        let moved = false;
        let width = startWidth;
        let finished = false;
        const finish = commit => {
            if (finished) return;
            finished = true;
            window.removeEventListener('pointermove', move, true);
            window.removeEventListener('pointerup', onUp, true);
            window.removeEventListener('pointercancel', onCancel, true);
            window.removeEventListener('blur', onBlur);
            handle.removeEventListener('lostpointercapture', onLost);
            try { if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId); } catch (_) {}
            document.documentElement.classList.remove('dock-resizing');
            if (!moved) return;
            if (commit) applyPanelWidth(width, { persist: true });
            else applyPanelWidth(hadOverride ? startWidth : null, { persist: false });
        };
        const move = e => {
            if (e.pointerId !== pointerId) return;
            if (mode() !== 'menu') return finish(false);
            if (expectPrimaryButton && e.pointerType === 'mouse' && !(e.buttons & 1)) return finish(true);
            if (!moved && e.clientX === startX) return;
            moved = true;
            width = applyPanelWidth(startWidth + (e.clientX - startX), { persist: false });
        };
        const onUp = e => { if (e.pointerId === pointerId) finish(true); };
        const onCancel = e => { if (e.pointerId === pointerId) finish(false); };
        const onBlur = () => finish(true);
        const onLost = e => { if (e.pointerId === pointerId) finish(true); };
        window.addEventListener('pointermove', move, true);
        window.addEventListener('pointerup', onUp, true);
        window.addEventListener('pointercancel', onCancel, true);
        window.addEventListener('blur', onBlur);
        handle.addEventListener('lostpointercapture', onLost);
    });
    document.addEventListener('dblclick', event => {
        const handle = event.target.closest?.('[data-dock-resizer]');
        if (!handle || mode() !== 'menu') return;
        event.preventDefault();
        applyPanelWidth(null, { persist: true });
    });
    document.addEventListener('keydown', event => {
        const handle = event.target.closest?.('[data-dock-resizer]');
        if (!handle || mode() !== 'menu' || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            const step = event.shiftKey ? PANEL_STEP_LARGE : PANEL_STEP;
            const delta = event.key === 'ArrowRight' ? step : -step;
            applyPanelWidth(currentPanelWidth() + delta, { persist: true });
        } else if (event.key === 'Home') {
            event.preventDefault();
            applyPanelWidth(panelMin(), { persist: true });
        } else if (event.key === 'End') {
            event.preventDefault();
            applyPanelWidth(panelMax(), { persist: true });
        } else if (event.key === 'Enter') {
            event.preventDefault();
            applyPanelWidth(null, { persist: true });
        }
    });
    window.addEventListener('resize', () => syncResizerAria());
    // Fallback restore if the page loaded dock.js without layout's synchronous head script.
    if (!document.documentElement.style.getPropertyValue('--dock-panel-w')) {
        try {
            const initial = parsePanelWidth(localStorage.getItem(PANEL_WIDTH_KEY));
            if (initial != null) applyPanelWidth(initial, { persist: false });
        } catch (_) {}
    }

    // The settings gear carries a dot while the update badge inside its popover is visible.
    function paintUpdate() {
        const badge = document.getElementById('hyper-update-badge');
        const dot = document.querySelector('#dock [data-dock-settings-dot]');
        if (dot) dot.hidden = !badge || badge.hidden;
    }
    document.addEventListener('htmx:after:swap', paintUpdate);
    document.addEventListener('htmx:afterSwap', paintUpdate);

    // ── hover tooltip: one line beside the entry, shown at once (the native title waits and is clipped by nothing) ──
    // "Name — what it is" draws the name bold. The title moves to data-dock-tip while hovered so the browser
    // does not show its own tooltip too; it is put back on leave (scripts that rewrite title keep working).
    let tip = null, tipFor = null;
    function hideTip() {
        if (tipFor && tipFor.dataset.dockTip !== undefined) { if (!tipFor.hasAttribute('title')) tipFor.title = tipFor.dataset.dockTip; delete tipFor.dataset.dockTip; }
        tipFor = null; if (tip) tip.hidden = true;
    }
    function showTip(el) {
        const text = el.getAttribute('title') || '';
        if (!text) return;
        tipFor = el; el.dataset.dockTip = text; el.removeAttribute('title');
        if (!tip) { tip = document.createElement('div'); tip.className = 'dock-tip'; tip.setAttribute('role', 'tooltip'); document.body.appendChild(tip); }
        const i = text.indexOf(' — ');
        tip.replaceChildren();
        const b = document.createElement('b'); b.textContent = i > 0 ? text.slice(0, i) : text; tip.appendChild(b);
        if (i > 0) tip.appendChild(document.createTextNode(' — ' + text.slice(i + 3)));
        tip.hidden = false;
        const r = el.getBoundingClientRect();
        // Never past the right edge: the text wraps inside what is left of the window.
        tip.style.maxWidth = Math.max(120, Math.floor(window.innerWidth - r.right - 16)) + 'px';
        tip.style.left = Math.round(r.right + 8) + 'px';
        const top = Math.round(r.top + r.height / 2 - tip.offsetHeight / 2);
        tip.style.top = Math.max(4, Math.min(top, window.innerHeight - tip.offsetHeight - 4)) + 'px';
    }
    document.addEventListener('mouseover', e => {
        const el = e.target.closest?.('#dock .w-rail-item');
        if (el === tipFor) return;
        hideTip();
        if (el && !el.closest('[popover]')) showTip(el);
    });
    // The pointer left the window (no element it moved to): mouseover will not come, so hide here.
    document.addEventListener('mouseout', e => { if (!e.relatedTarget) hideTip(); });
    document.addEventListener('mousedown', hideTip, true);
    window.addEventListener('blur', hideTip);

    const setup = () => { paintMode(); syncResizerAria(); window.hyperTheme?.paint(); paintUpdate(); if (mode() === 'menu') loadPanel(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup); else setup();
})();
