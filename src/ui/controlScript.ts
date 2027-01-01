/** Performs the ui.controlScript runtime operation. */
/**
 * Return the browser control script markup.
 */
export default async function (_ctx: Context, _session: Session | null, _opts?: {}) {
    // Plain text, no backslashes or interpolation: it goes to the browser as it is.
    const RECONNECT = `  // ── Reconnect pill ──────────────────────────────────────────────────────
  // While the live stream is down (a restart, a deploy, the network) the page would sit there
  // looking alive and fail on the next click. After a short grace — a glitch under it must not
  // flicker — a pill says so; the moment the stream is back it goes. A different server process
  // on the other side means the page it holds is stale: client.js reloads it, the pill says so first.
  // Announced once per transition through one polite status region, never per tick: the spinner
  // is a native <progress> and says "busy" by itself.
  const GRACE_MS = 800;
  const PROBE_MS = 400;
  const EXPECT_KEY = 'hyper-restart-expected';
  let pill = null;
  let pillText = null;
  let announcer = null;
  let graceTimer = null;
  let probeTimer = null;
  let announceTimer = null;
  let pillShown = false;

  // /update sets this just before it restarts the server, so the pill can say why.
  const restartExpected = () => {
    try { return Date.now() - Number(sessionStorage.getItem(EXPECT_KEY) || 0) < 180000; }
    catch { return false; /* storage blocked: the pill just says Reconnecting */ }
  };
  const suppressed = () => !!document.querySelector('[data-update-loader]:not([hidden])');

  // The page's one polite region, there from the start so the first message is read. Other scripts
  // (the update page) say things through window.hyperAnnounce instead of adding regions of their own.
  const ensureAnnouncer = () => {
    if (announcer) return;
    announcer = document.createElement('div');
    announcer.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap';
    announcer.setAttribute('role', 'status');
    announcer.setAttribute('aria-live', 'polite');
    document.body.append(announcer);
  };

  const ensurePill = () => {
    if (pill) return;
    pill = document.createElement('div');
    pill.id = 'hyper-reconnect-loader';
    pill.className = 'w-reconnect';
    pill.hidden = true;
    const bar = document.createElement('progress');
    bar.className = 'w-spin';
    bar.setAttribute('aria-label', 'Reconnecting to Hyper');
    pillText = document.createElement('span');
    pillText.className = 'w-reconnect-text';
    pill.append(bar, pillText);
    document.body.append(pill);
  };

  const announce = (text) => {
    ensureAnnouncer();
    clearTimeout(announceTimer);
    announcer.textContent = text;
    announceTimer = setTimeout(() => { announcer.textContent = ''; }, 4000);
  };

  const showPill = (text) => {
    ensurePill();
    const changed = !pillShown || pillText.textContent !== text;
    pillText.textContent = text;
    pill.hidden = false;
    pillShown = true;
    if (changed) announce(text);
  };

  const hidePill = (announceBack) => {
    if (!pillShown) return;
    pillShown = false;
    pill.hidden = true;
    if (announceBack) announce('Reconnected');
  };

  const stopProbe = () => { clearInterval(probeTimer); probeTimer = null; };
  // The stream retries on its own back-off (1 s, doubling to 10 s). Ask the server directly while
  // the stream is down and, once it answers, tell the stream to stop waiting. One probe at a time.
  let probing = false;
  const startProbe = () => {
    if (probeTimer) return;
    probeTimer = setInterval(async () => {
      if (probing) return;
      probing = true;
      try {
        const res = await fetch('/ui/control.js', { cache: 'no-store', signal: AbortSignal.timeout(2000) });
        if (res.ok) window.hyperLive.reconnect();
      } catch { /* still down: try again at the next probe */ }
      probing = false;
    }, PROBE_MS);
  };

  ensureAnnouncer();
  window.hyperAnnounce = announce;
  window.hyperReconnect = {
    expectRestart: () => { try { sessionStorage.setItem(EXPECT_KEY, String(Date.now())); } catch { /* best effort */ } },
    shown: () => pillShown,
  };

  window.hyperLive?.connection?.((up, info) => {
    clearTimeout(graceTimer);
    graceTimer = null;
    if (!up) {
      startProbe();
      graceTimer = setTimeout(() => {
        graceTimer = null;
        if (window.hyperLive.connected() === false && !suppressed()) showPill(restartExpected() ? 'Updating… reconnecting' : 'Reconnecting…');
      }, GRACE_MS);
      return;
    }
    stopProbe();
    if (info.restarted) { if (pillShown) showPill('Updated. Reloading…'); return; }
    hidePill(true);
  });`;
    return [
        "(() => {",
        "  if (window.__hyperUiControlInstalled) return;",
        "  window.__hyperUiControlInstalled = true;",
        "  window.__hyperUiControlReady = true;",
        "",
        "  const postResult = async (payload) => {",
        "    try {",
        "      await fetch('/ui/eval/result', {",
        "        method: 'POST',",
        "        headers: { 'content-type': 'application/json' },",
        "        body: JSON.stringify(payload),",
        "      });",
        "    } catch {}",
        "  };",
        "",
        "  const actions = {",
        "    ping: async () => ({ pong: true, at: Date.now() }),",
        "    location: async () => ({ href: location.href, path: location.pathname, search: location.search, hash: location.hash }),",
        "    selectionText: async () => String(window.getSelection?.() ?? ''),",
        "  };",
        "",

        "",
        "  // Toasts stack in the bottom-right corner. They used to be absolutely",
        "  // positioned at top-right one on top of another, so two notifications",
        "  // in the same second hid each other. A stack also puts the newest",
        "  // nearest the corner your eye already returns to.",
        "  const toastHost = () => {",
        "    let host = document.getElementById('toasts');",
        "    if (!host) {",
        "      host = document.createElement('div');",
        "      host.id = 'toasts';",
        "      // Above the composer, not on it: bottom-4 put a toast over the chat input.",
        "      host.className = 'fixed right-4 z-[1000] flex max-w-[calc(100vw-2rem)] flex-col-reverse gap-2 items-end pointer-events-none';",
        "      host.style.bottom = 'max(7.5rem, calc(env(safe-area-inset-bottom) + 7.5rem))';",
        "      document.body.appendChild(host);",
        "    }",
        "    return host;",
        "  };",
        "",
        "  const TOAST_STYLE = {",
        "    // Everything goes away by itself; an error simply gets long enough",
        "    // to be read. A toast that waits forever becomes a pile of stale",
        "    // bad news you have to clear by hand.",
        "    error: { cls: 'border-error/30 bg-error/10 text-error', icon: 'ph-warning-circle', ms: 20000 },",
        "    warn:  { cls: 'border-warning/30 bg-warning/10 text-warning', icon: 'ph-warning', ms: 8000 },",
        "    info:  { cls: 'border-base-300 bg-base-100 text-base-content', icon: 'ph-info', ms: 4000 },",
        "  };",
        "",
        "  const notify = (ev) => {",
        "    const style = TOAST_STYLE[ev.level] || TOAST_STYLE.info;",
        "    const box = document.createElement('div');",
        "    box.className = 'pointer-events-auto flex max-w-sm items-start gap-2 rounded-xl border px-3 py-2 text-sm shadow-lg cursor-pointer transition duration-200 translate-y-2 opacity-0 ' + style.cls;",
        "    const icon = document.createElement('i');",
        "    icon.className = 'ph ' + style.icon + ' mt-0.5 shrink-0';",
        "    const body = document.createElement('div');",
        "    body.className = 'min-w-0 break-words';",
        "    if (ev.html) body.innerHTML = ev.html;",
        "    else body.textContent = ev.message ?? ev.text ?? '';",
        "    box.append(icon, body);",
        "    // The detail, if any: clamped to a few lines so a stack trace does",
        "    // not take over the screen, and expandable in place — the whole",
        "    // point of carrying it here is that nobody has to go hunting.",
        "    let detail = null;",
        "    if (ev.bodyHtml || ev.body) {",
        "      detail = document.createElement('div');",
        "      detail.className = 'toast-detail mt-1 max-h-28 overflow-hidden text-2xs leading-snug';",
        "      if (ev.bodyHtml) detail.innerHTML = ev.bodyHtml;",
        "      else {",
        "        const pre = document.createElement('pre');",
        "        pre.className = 'whitespace-pre-wrap break-words font-mono opacity-80';",
        "        pre.textContent = String(ev.body);",
        "        detail.appendChild(pre);",
        "      }",
        "      body.appendChild(detail);",
        "    }",
        "    toastHost().appendChild(box);",
        "    requestAnimationFrame(() => box.classList.remove('translate-y-2', 'opacity-0'));",
        "    const dismiss = () => {",
        "      // Never snatch a toast out from under a reader: if the pointer is",
        "      // on it, wait and try again.",
        "      if (hovering) { setTimeout(dismiss, 1500); return; }",
        "      box.classList.add('translate-y-2', 'opacity-0');",
        "      setTimeout(() => box.remove(), 200);",
        "    };",
        "    // With a detail the first click opens it fully and the next closes",
        "    // the toast: reading and dismissing are different intentions, and",
        "    // one click should not do both.",
        "    let expanded = false;",
        "    let hovering = false;",
        "    box.addEventListener('mouseenter', () => { hovering = true; });",
        "    box.addEventListener('mouseleave', () => { hovering = false; });",
        "    box.addEventListener('click', () => {",
        "      if (detail && !expanded && detail.scrollHeight > detail.clientHeight) {",
        "        expanded = true;",
        "        detail.classList.remove('max-h-28', 'overflow-hidden');",
        "        detail.classList.add('max-h-80', 'overflow-y-auto');",
        "        return;",
        "      }",
        "      dismiss();",
        "    });",
        "    // An error waits to be dismissed by hand: it is the one thing that",
        "    // must not vanish while you are looking somewhere else.",
        "    // A toast you opened yourself lingers, but not forever.",
        "    setTimeout(dismiss, ev.sticky ? 60000 : style.ms);",
        "    return dismiss;",
        "  };",
        "",
        "  // Anything on the page can raise a toast — the chat does it when you",
        "  // click a tool circle. One implementation, one corner.",
        "  window.toast = notify;",
        "  // w.respond({ toast }) sends HX-Trigger: {\"hyper-toast\": {...}}.",
        "  document.body.addEventListener('hyper-toast', (e) => notify(e.detail || {}));",
        "",
        "  // w.dialog: open/close native <dialog> without inline scripts.",
        "  document.addEventListener('click', (e) => {",
        "    const opener = e.target.closest?.('[data-dialog-open]');",
        "    if (opener) {",
        "      const dlg = document.getElementById(opener.getAttribute('data-dialog-open'));",
        "      if (dlg && !dlg.open) { e.preventDefault(); dlg.showModal(); }",
        "      return;",
        "    }",
        "    const closer = e.target.closest?.('[data-dialog-close]');",
        "    if (closer) { e.preventDefault(); closer.closest('dialog')?.close(); return; }",
        "    if (e.target.tagName === 'DIALOG' && (e.target.classList.contains('w-dialog') || e.target.classList.contains('ui-dialog'))) e.target.close();",
        "  });",
        "  // A request that never answered (timeout, network drop) must not fail silently.",
        "  // User actions only: background live regions retry on their own.",
        "  document.addEventListener('htmx:error', (e) => {",
        "    const ctx = e.detail?.ctx;",
        "    if (!ctx || ctx.sourceElement?.closest?.('[data-live-topic]')) return;",
        "    if (ctx.request?.signal?.aborted && ctx.sourceEvent?.type !== 'submit' && ctx.sourceEvent?.type !== 'click') return;",
        "    notify({ level: 'error', message: 'Request failed: ' + (ctx.request?.action || '').replace(location.origin, ''), body: String(e.detail?.error?.message || e.detail?.error || ''), sticky: true });",
        "  });",
        "  // htmx 4 swaps 4xx/5xx responses. Only HTML is meant to be shown in place",
        "  // (a cron panel with its error, a Not found page); JSON or plain-text errors",
        "  // become a toast instead of replacing the target. Runs before htmx swaps.",
        "  document.addEventListener('htmx:after:request', (e) => {",
        "    const ctx = e.detail?.ctx;",
        "    const status = ctx?.response?.status || 0;",
        "    if (status < 400) return;",
        "    const html = /text\\/html/i.test(ctx.response.headers?.get?.('content-type') || '');",
        "    // A whole Not found page belongs in #main, not inside a small region.",
        "    if (html && !(status === 404 && ctx.target?.id !== 'main')) return;",
        "    ctx.swap = 'none';",
        "    // Popup RPC renders its own error; live regions just wait for the next signal.",
        "    if (ctx.target?.id === 'app-popup-body' || ctx.sourceElement?.closest?.('[data-live-topic]')) return;",
        "    let message = (ctx.text || '').slice(0, 400);",
        "    try { const j = JSON.parse(ctx.text); message = j.message || j.error || message; } catch {}",
        "    if (html) message = 'Not found';",
        "    notify({ level: 'error', message: 'Error ' + status + ': ' + (ctx.request?.action || '').replace(location.origin, ''), body: message, sticky: true });",
        "  });",
        "  document.addEventListener('htmx:after:request', (e) => {",
        "    const form = e.detail?.ctx?.sourceElement?.closest?.('[data-dialog-form]');",
        "    if (form && e.detail.ctx.response?.status < 400) form.closest('dialog')?.close();",
        "  });",
        "",
        "  const evalRan = new Set();",
        "  const handleEval = async (ev) => {",
        "    try {",
        "      const value = await (0, eval)(ev.code);",
        "      await postResult({ id: ev.id, ok: true, value });",
        "    } catch (error) {",
        "      await postResult({ id: ev.id, ok: false, error: String(error?.message ?? error) });",
        "    }",
        "  };",
        "",
        "  const handleAction = async (ev) => {",
        "    const fn = actions[ev.name];",
        "    if (!fn) {",
        "      await postResult({ id: ev.id, ok: false, error: 'unknown action: ' + ev.name });",
        "      return;",
        "    }",
        "    try {",
        "      const value = await fn(ev.args ?? null, ev);",
        "      await postResult({ id: ev.id, ok: true, value });",
        "    } catch (error) {",
        "      await postResult({ id: ev.id, ok: false, error: String(error?.message ?? error) });",
        "    }",
        "  };",
        "",
        "  const applyEvent = (ev) => {",
        "    if (!ev || typeof ev !== 'object') return;",
        "    if (ev.type === 'ui.navigate' && typeof ev.path === 'string') {",
        "      window.location.assign(ev.path);",
        "      return;",
        "    }",
        "    if (ev.type === 'ui.notify') {",
        "      // Agent-scoped toasts belong to the tab showing that agent; the",
        "      // rail's unread badge is where other agents' activity shows.",
        "      const mine = document.body.dataset.agentId;",
        "      if (ev.agentId && mine && ev.agentId !== mine) return;",
        "      notify(ev);",
        "      return;",
        "    }",


        "    if (ev.type === 'ui.eval' && typeof ev.code === 'string' && typeof ev.id === 'string') {",
        "      void handleEval(ev);",
        "      return;",
        "    }",
        "    if (ev.type === 'ui.action' && typeof ev.name === 'string' && typeof ev.id === 'string') {",
        "      void handleAction(ev);",
        "    }",
        "    // screen.eval: the server pushes code down the stream; this tab runs",
        "    // it and answers at POST /screen/result. Each id runs once (the server",
        "    // re-sends into a connect gap); a tab without window.page keeps quiet;",
        "    // a hidden tab yields so the visible one answers first.",
        "    if (ev.type === 'eval' && typeof ev.id === 'number' && typeof ev.code === 'string') {",
        "      void (async () => {",
        "        if (evalRan.has(ev.id)) return;",
        "        evalRan.add(ev.id);",
        "        if (!window.page) return;",
        "        if (document.hidden) await new Promise(r => setTimeout(r, 400));",
        "        let body;",
        "        try {",
        "          const value = await new Function('return (async () => { ' + ev.code + ' })()')();",
        "          body = { id: ev.id, value: value === undefined ? null : value };",
        "        } catch (err) {",
        "          body = { id: ev.id, error: String(err) };",
        "        }",
        "        fetch('/screen/result', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });",
        "      })();",
        "      return;",
        "    }",
        "    // Chat freshness: a new event for the agent this tab shows fires",
        "    // 'hyper-tick' — the #msg-tail htmx trigger — so the transcript",
        "    // updates instantly instead of waiting for the 10s fallback poll.",
        "    if (ev.type === 'agent.event_appended' && ev.agentId === document.body.dataset.agentId) {",
        "      document.body.dispatchEvent(new Event('hyper-tick'));",
        "    }",
        "  };",
        "",
        "  window.__hyperUiApplyEvent = applyEvent;",
        "",
        ...RECONNECT.split("\n"),
        "",
        "  // One-shot instructions from the server (navigate, toast, run code, chat tick)",
        "  // arrive through procs/events/client.js. They are commands, not state: one",
        "  // missed while the stream was down is not replayed — ui.eval/screen.eval",
        "  // callers own their timeout. See docs/live-updates.md.",
        "  // A bare page without the event stream (an embedded test page) still gets toasts and dialogs.",
        "  window.hyperLive?.command({ name: 'ui-control', types: ['ui.navigate', 'ui.notify', 'ui.eval', 'ui.action', 'eval', 'agent.event_appended'], onEvent: applyEvent });",
        "})();",
    ].join('\n');
}
