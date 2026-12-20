// The global menu (⌘/). Server/HTMX-owned, fetched on every open (not on page load): GET /nav/items draws the current tab's widget grid while the
// box is empty and grouped search results once the person types (see nav.home / nav.searchAll). The frame,
// the box, tab switching and keys live here; widgets and search sources come from `$widget_` / `$search_`.
/** Renders the global navigation dialog: search box, tab strip and widget grid (from GET /nav/items), and its keyboard handling. */
export default function (ctx: Context, _session: Session | null, _opts?: {}): string {
    const w = ctx.fns.w;
    // The box sends the open tab and the edit flag with every query (hidden fields read by GET /nav/items).
    const head = w.search({
        url: "/nav/items", target: "#nav-results", id: "nav-q", variant: "bar", keys: "esc",
        placeholder: "Search chats, projects, plugins, people…",
        trigger: "nav-refresh from:body, input changed delay:250ms", include: "#nav-tab, #nav-edit",
    }) + '<input type="hidden" id="nav-tab" name="tab" value=""><input type="hidden" id="nav-edit" name="edit" value="">';
    return w.palette({
        id: "nav-overlay", label: "Global menu", head, bodyId: "nav-results",
        body: w.spinner({ kind: "skeleton", lines: 6 }),
        attrs: { onclick: "if(event.target===this)window.__navClose()" },
        // Keys of commands come from the keymap (/keys/keys.js fills them in); bare arrows and Enter are the box itself.
        hints: [
            { keys: "↑↓", commands: ["menu.next", "menu.prev"], scope: "menu", label: "move" },
            { keys: "←→", commands: ["menu.left", "menu.right"], scope: "menu", label: "column" },
            { commands: ["menu.prevWidget", "menu.nextWidget"], scope: "menu", label: "widget" },
            { keys: "↵", label: "open" }, { chord: "Mod-Enter", label: "beside" },
            { commands: ["menu.tab"], scope: "menu", label: "tab" },
            { commands: ["nav.open"], label: "open", end: true },
        ],
    }) + `
<script>
(function () {
  let sel = 0;
  const overlay = () => document.getElementById('nav-overlay');
  const query = () => document.getElementById('nav-q');
  const rows = () => Array.from(document.querySelectorAll('#nav-results [data-nav-row]')).filter(row => !row.closest('details:not([open])') && !row.closest('[hidden]'));
  // Projects widget (master–detail): the project under the selection shows its chats; the choice is remembered.
  const projectsBox = () => document.querySelector('#nav-results [data-nav-projects]');
  const showProject = id => {
    const box = projectsBox();
    if (!box) return '';
    if (!box.querySelector('[data-nav-project-panel="' + CSS.escape(id) + '"]')) id = box.querySelector('[data-nav-project-panel]')?.getAttribute('data-nav-project-panel') || '';
    box.querySelectorAll('[data-nav-project-panel]').forEach(p => { p.hidden = p.getAttribute('data-nav-project-panel') !== id; });
    // aria-current is present only on the shown project (w.listRow styles any aria-current as the open one).
    box.querySelectorAll('[data-nav-project-pick]').forEach(b => b.toggleAttribute('aria-current', b.getAttribute('data-nav-project-pick') === id));
    try { localStorage.setItem('hyper.nav.project', id); } catch {}
    return id;
  };
  const pickProject = (id, focusPanel) => {
    const box = projectsBox();
    if (!box) return;
    id = showProject(id);
    if (focusPanel) {
      const first = box.querySelector('[data-nav-project-panel="' + CSS.escape(id) + '"] [data-nav-row]');
      const index = rows().indexOf(first);
      if (index >= 0) sel = index;
    }
    mark();
  };
  const restoreProject = () => { let id = ''; try { id = localStorage.getItem('hyper.nav.project') || ''; } catch {} pickProject(id, false); };
  const mark = () => rows().forEach((row, index) => {
    const active = index === sel;
    // The keyboard choice is a state (selected: palest blue), not a hover (grey) — docs/ui-design-system.md §3.
    if (active) row.setAttribute('aria-selected', 'true'); else row.removeAttribute('aria-selected');
    if (active) window.__navSelId = row.getAttribute('data-nav-id') || '';
    if (active) row.scrollIntoView({ block: 'nearest' });
  });
  const move = delta => {
    const list = rows();
    if (!list.length) return;
    sel = (sel + delta + list.length) % list.length;
    // Moving over a project in the Projects widget shows its chats at once.
    const pick = list[sel].getAttribute('data-nav-project-pick');
    if (pick !== null) showProject(pick);
    mark();
  };
  // ⌘← / ⌘→ jump to the previous / next widget tile (or search group), landing on its first row.
  const jump = delta => {
    const list = rows();
    if (!list.length) return;
    const box = row => row.closest('[data-nav-widget],[data-nav-group]');
    const boxes = [...new Set(list.map(box))];
    const at = boxes.indexOf(box(list[sel]));
    const next = boxes[(at + delta + boxes.length) % boxes.length];
    sel = list.findIndex(row => box(row) === next);
    mark();
  };
  // ← / → (Ctrl+H / Ctrl+L): between the two columns of the Projects widget; elsewhere to the previous / next widget.
  const column = delta => {
    const row = rows()[sel];
    const box = projectsBox();
    if (box && row && box.contains(row)) {
      if (delta > 0 && row.hasAttribute('data-nav-project-pick')) { pickProject(row.getAttribute('data-nav-project-pick'), true); return; }
      if (delta < 0 && row.closest('[data-nav-project-panel]')) {
        const id = row.closest('[data-nav-project-panel]').getAttribute('data-nav-project-panel');
        const index = rows().indexOf(box.querySelector('[data-nav-project-pick="' + CSS.escape(id) + '"]'));
        if (index >= 0) { sel = index; mark(); }
        return;
      }
    }
    jump(delta);
  };
  // Any eligible same-origin Hyper page opens in place by swapping #main and pushing history, keeping #dock,
  // #dock-panel and the shell intact. External links, raw/binary/auth/API routes and explicit opt-outs load normally.
  const baseHref = () => (typeof location !== 'undefined' && location?.href) || window.location?.href || 'http://hyper.local/';
  const EXCLUDED_PATH = /^\\/(?:auth\\/(?!users(?:\\/|$))|auth$|api(?:\\/|$)|attachments(?:\\/|$)|files\\/(?:raw|embed)(?:\\/|$)|rpc(?:\\/|$)|procs\\/(?!modules\\/skill(?:\\/|$))|procs$|canvas(?:\\/|$)|code\\/tests(?:\\/|$)|(?:events|raw|download)(?:\\/|$)|agent\\/[^/]+\\/events(?:\\.html)?(?:\\/|$))|^\\/(?!files\\/).*\\/(?:raw|download)(?:\\/|$)/i;
  const resolvePartial = raw => {
    if (typeof raw !== 'string') return null;
    const href = raw.trim();
    if (!href || href.startsWith('#') || /^\\/\\//.test(href) || !window.htmx?.ajax || !document.getElementById('main')) return null;
    let base, url;
    try {
      base = new URL(baseHref());
      url = new URL(href, base);
    } catch { return null; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.origin !== base.origin) return null;
    if (url.pathname === base.pathname && url.search === base.search && url.hash) return null;
    if (url.searchParams.get('raw') === '1' || url.searchParams.get('download') === '1' || url.searchParams.get('embed') === '1') return null;
    if (EXCLUDED_PATH.test(url.pathname)) return null;
    return url;
  };
  const partial = href => !!resolvePartial(href);
  const shouldIntercept = (event, link) => {
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
    const targetAttr = (link.getAttribute('target') || '').trim().toLowerCase();
    if (targetAttr && targetAttr !== '_self') return false;
    if (link.hasAttribute('download') || link.hasAttribute('data-nav-new-tab') || link.hasAttribute('data-no-partial')) return false;
    if (link.closest?.('[data-no-partial], [data-canvas-body]')) return false;
    if (link.closest?.('[hx-boost]')?.getAttribute('hx-boost') === 'false') return false;
    if (link.hasAttribute('hx-post') || link.hasAttribute('hx-put') || link.hasAttribute('hx-patch') || link.hasAttribute('hx-delete') || link.hasAttribute('hx-popup')) return false;
    const hxTrigger = link.getAttribute('hx-trigger') || '';
    if (link.hasAttribute('hx-get') && (!hxTrigger || /\\bclick\\b/.test(hxTrigger))) return false;
    if (event.target?.closest?.('button, input, select, textarea')) return false;
    return !!resolvePartial(link.getAttribute('href'));
  };
  const go = href => {
    const target = resolvePartial(href);
    if (!target) { location.href = href; return; }
    if (window.__navIsOpen?.()) window.__navClose?.();
    // push through htmx, not a bare pushState: htmx restores Back/Forward only for entries it marked
    // ({ htmx: true }); a bare pushState entry changed the address on Back but left the old page in #main.
    const reqPath = target.pathname + target.search;
    const cur = new URL(baseHref());
    const same = target.pathname === cur.pathname && target.search === cur.search && target.hash === cur.hash;
    const push = same ? 'false' : (target.hash ? reqPath + target.hash : 'true');
    Promise.resolve(window.htmx.ajax('GET', reqPath, { target: '#main', swap: 'innerHTML', push }))
      .catch(() => { location.href = href; });
  };
  window.__navGo = go;
  const openSelected = beside => {
    const row = rows()[sel];
    const project = row?.getAttribute('data-nav-project-pick');
    if (project !== null && project !== undefined) { pickProject(project, true); return; }
    if (row?.hasAttribute('hx-post')) { row.click(); return; }
    const href = row?.getAttribute('href');
    if (!href) return;
    if (beside || row.getAttribute('target') === '_blank' || row.hasAttribute('data-nav-new-tab')) window.open(href, '_blank', 'noopener');
    else go(href);
  };
  const tabs = () => Array.from(document.querySelectorAll('#nav-results [data-nav-tab]'));
  const showTab = id => {
    window.__navSelId = '';
    const field = document.getElementById('nav-tab');
    if (!field || !id) return;
    field.value = id;
    try { localStorage.setItem('hyper.nav.tab', id); } catch {}
    document.body.dispatchEvent(new CustomEvent('nav-refresh'));
  };
  try { const saved = localStorage.getItem('hyper.nav.tab'); if (saved) document.getElementById('nav-tab').value = saved; } catch {}
  // nav-tab arrives as an HX-Trigger from POST /nav/layout (a new or moved tab) — show that tab.
  document.body.addEventListener('nav-tab', event => {
    const id = event.detail?.id;
    if (id) showTab(id);
  });
  // Universal shell navigation (window bubble phase, after element and document handlers such as canvas.js,
  // rpc.js and htmx): any eligible same-origin HTML link across #main, #dock, #dock-panel, #nav-results and
  // popovers swaps #main in place instead of triggering a full browser document reload.
  window.addEventListener('click', event => {
    const link = event.target?.closest?.('a[href]');
    if (!shouldIntercept(event, link)) return;
    event.preventDefault();
    link.closest('[popover]')?.hidePopover?.();
    if (link.closest('#app-popup')) window.hyperPopup?.close?.(true);
    go(link.getAttribute('href'));
  });
  document.addEventListener('click', event => {
    const toggle = event.target.closest?.('#nav-results [data-nav-edit-toggle]');
    if (toggle) {
      event.preventDefault();
      const field = document.getElementById('nav-edit');
      field.value = field.value === '1' ? '' : '1';
      document.body.dispatchEvent(new CustomEvent('nav-refresh'));
      return;
    }
    const pick = event.target.closest?.('#nav-results [data-nav-project-pick]');
    if (pick) { event.preventDefault(); sel = rows().indexOf(pick); pickProject(pick.getAttribute('data-nav-project-pick'), false); return; }
    const button = event.target.closest?.('#nav-results [data-nav-tab]');
    if (!button) return;
    event.preventDefault();
    showTab(button.getAttribute('data-nav-tab'));
  });
  // Safety net for partial #main GET navigation: if a route returned non-HTML, a download attachment, a
  // standalone full HTML document (e.g. /code/tests or an auth redirect), or redirected outside the app shell,
  // abort the partial swap and fall back cleanly to normal browser navigation.
  document.addEventListener('htmx:after:request', event => {
    const ctx = event.detail?.ctx;
    const status = ctx?.response?.status || 0;
    if (ctx?.target?.id !== 'main' || ctx.select || ctx.request?.method !== 'GET'
        || ctx.request?.headers?.['HX-History-Restore-Request'] || status < 200 || status >= 400 || status === 204) return;
    const headers = ctx.response.headers;
    if (ctx.hx?.redirect || ctx.hx?.location || ctx.hx?.refresh
        || headers?.get?.('HX-Redirect') || headers?.get?.('HX-Location') || headers?.get?.('HX-Refresh')) return;
    const finalUrl = ctx.response.raw?.url || ctx.request.action || '';
    const contentType = headers?.get?.('content-type') || '';
    const disposition = headers?.get?.('content-disposition') || '';
    const looksFullDoc = /^\\s*(?:<!doctype\\s+html|<html[\\s>])/i.test(ctx.text || '');
    if (!partial(finalUrl) || /attachment/i.test(disposition) || !/text\\/html/i.test(contentType) || looksFullDoc) {
      event.preventDefault();
      if (finalUrl) location.assign(finalUrl);
    }
  });
  window.__navIsOpen = () => !!overlay() && !overlay().hidden;
  window.__navOpen = function () {
    sel = 0;
    window.__navSelId = '';
    overlay().hidden = false;
    mark();
    // The body is fetched on open, never on page load: every open shows the current state (the last body
    // stays on screen until the fresh one swaps in, keeping the selection by data-nav-id).
    document.body.dispatchEvent(new CustomEvent('nav-refresh'));
    setTimeout(() => { query().focus(); query().select(); }, 30);
  };
  window.__navClose = function () {
    const field = document.getElementById('nav-edit');
    if (field) field.value = '';   // the next open fetches without edit controls
    overlay().hidden = true;
    setTimeout(() => document.getElementById('input')?.focus(), 0);
  };
  document.addEventListener('htmx:after:swap', event => {
    const ctx = event.detail?.ctx;
    const target = ctx?.target;
    if (target?.id === 'main' && !ctx?.request?.headers?.['HX-History-Restore-Request']) {
      if (location.hash) {
        let id = location.hash.slice(1);
        try { id = decodeURIComponent(id); } catch {}
        const anchor = id && document.getElementById(id);
        if (anchor) anchor.scrollIntoView();
        else target.scrollTop = 0;
      } else {
        target.scrollTop = 0;
      }
      return;
    }
    if (target?.id !== 'nav-results') return;
    restoreProject();
    // Keep the selection on the same row (by data-nav-id) when the body is redrawn, e.g. by a refresh.
    const keep = window.__navSelId;
    const index = keep ? rows().findIndex(row => row.getAttribute('data-nav-id') === keep) : -1;
    sel = index >= 0 ? index : 0;
    mark();
  });
  // Its commands and the \`menu\` key scope: the keys are in src/keys/$keymap_default.ts (scopes.menu) and win
  // over the global ones while the menu is open. Bare arrows, Enter and Escape stay here — they are how the
  // box behaves as a control, not rebindable commands.
  const isOpen = () => window.__navIsOpen();
  (window.hyperKeyScopes ??= {}).menu = isOpen;
  const commands = (window.hyperCommands ??= {});
  const command = (id, title, run) => { commands[id] = { title, group: 'menu', run, when: isOpen }; };
  command('menu.next', 'Menu: next row', () => move(1));
  command('menu.prev', 'Menu: previous row', () => move(-1));
  command('menu.nextWidget', 'Menu: next widget', () => jump(1));
  command('menu.prevWidget', 'Menu: previous widget', () => jump(-1));
  command('menu.right', 'Menu: column to the right', () => column(1));
  command('menu.left', 'Menu: column to the left', () => column(-1));
  command('menu.open', 'Menu: open the selected row', () => openSelected(false));
  command('menu.openBeside', 'Menu: open the selected row in a new tab', () => openSelected(true));
  command('menu.close', 'Close the menu', () => window.__navClose());
  command('menu.tab', 'Menu: show tab N', (_event, n) => { const tab = tabs()[Number(n) - 1]; if (tab) showTab(tab.getAttribute('data-nav-tab')); });
  window.addEventListener('keydown', event => {
    if (!window.__navIsOpen() || event.isComposing) return;
    const bare = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
    if (event.key === 'Escape') { event.preventDefault(); window.__navClose(); return; }
    if (event.key === 'ArrowDown' && bare) { event.preventDefault(); move(1); return; }
    if (event.key === 'ArrowUp' && bare) { event.preventDefault(); move(-1); return; }
    // Bare ← / → move between columns only while the query is empty, so they still edit typed text.
    if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && bare && !query()?.value) { event.preventDefault(); column(event.key === 'ArrowRight' ? 1 : -1); return; }
    if (event.key === 'Enter' && !event.altKey && !event.shiftKey) {
      if (event.target.closest?.('#nav-results form')) return;
      event.preventDefault(); openSelected(event.metaKey || event.ctrlKey);
    }
  }, true);
})();
</script>`;
}
