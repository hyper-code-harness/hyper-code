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
  // A page of this Hyper opens like a rail link: only #main is swapped and the address is pushed, so the rail,
  // the canvas and the chat stay as they are. Anything else (another site, a file download, sign-in) loads normally.
  const partial = href => {
    if (!/^\\/(?!\\/)/.test(href) || !window.htmx?.ajax || !document.getElementById('main')) return false;
    return !/^\\/(?:auth|files\\/raw|rpc|procs)(?:\\/|$|\\?)/.test(href);
  };
  let navSeq = 0;
  let navAbort = null;
  let pendingNav = null;
  const clearPending = () => {
    document.querySelectorAll('[data-nav-pending]').forEach(el => {
      el.removeAttribute('data-nav-pending');
      el.removeAttribute('aria-busy');
    });
  };
  const markDockCurrent = (href, trigger) => {
    const panel = document.getElementById('dock-panel');
    if (!panel) return;
    const target = trigger && panel.contains(trigger)
      ? trigger
      : Array.from(panel.querySelectorAll('a[data-nav-row][href]')).find(a => a.getAttribute('href') === href) || null;
    panel.querySelectorAll('a[data-nav-row][aria-current]').forEach(el => {
      if (el !== target) el.removeAttribute('aria-current');
    });
    if (target) target.setAttribute('aria-current', 'page');
  };
  const go = (href, trigger) => {
    if (!partial(href)) { location.href = href; return; }
    if (window.__navIsOpen?.()) window.__navClose?.();
    navAbort?.abort();
    const ac = new AbortController();
    navAbort = ac;
    clearPending();
    const seq = ++navSeq;
    if (trigger) {
      trigger.setAttribute('data-nav-pending', 'true');
      trigger.setAttribute('aria-busy', 'true');
    }
    markDockCurrent(href, trigger);
    pendingNav = { seq, ac };
    // push through htmx, not a bare pushState: htmx restores Back/Forward only for entries it marked
    // ({ htmx: true }); a bare pushState entry changed the address on Back but left the old page in #main.
    Promise.resolve(window.htmx.ajax('GET', href, { target: '#main', swap: 'innerHTML', push: 'true' }))
      .catch(() => { if (seq === navSeq) location.href = href; })
      .finally(() => {
        if (pendingNav?.seq === seq) pendingNav = null;
        if (navAbort === ac) navAbort = null;
        if (seq === navSeq) clearPending();
      });
  };
  window.__navGo = go;
  document.addEventListener('htmx:config:request', event => {
    const ctx = event.detail?.ctx;
    if (!pendingNav || ctx?.target?.id !== 'main') return;
    const nav = pendingNav;
    pendingNav = null;
    ctx.navSeq = nav.seq;
    const abortReq = () => { try { ctx.request?.abort?.(); } catch {} };
    if (nav.ac.signal.aborted || nav.seq !== navSeq) {
      abortReq();
      event.preventDefault();
      return;
    }
    nav.ac.signal.addEventListener('abort', abortReq, { once: true });
  });
  const guardStaleNav = event => {
    const ctx = event.detail?.ctx;
    if (ctx?.navSeq && ctx.navSeq !== navSeq) event.preventDefault();
  };
  document.addEventListener('htmx:before:response', guardStaleNav);
  document.addEventListener('htmx:after:request', guardStaleNav);
  document.addEventListener('htmx:before:swap', guardStaleNav);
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
  document.addEventListener('click', event => {
    const link = event.target.closest?.('#nav-results a[data-nav-row][href], #dock-panel a[data-nav-row][href], #dock a.w-rail-item[href]');
    if (link && !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
        && link.getAttribute('target') !== '_blank' && !link.hasAttribute('data-nav-new-tab') && !link.hasAttribute('hx-post')
        && !event.target.closest('button') && partial(link.getAttribute('href'))) {
      event.preventDefault();
      go(link.getAttribute('href'), link);
      return;
    }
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
    if (event.detail?.ctx?.target?.id !== 'nav-results') return;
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
