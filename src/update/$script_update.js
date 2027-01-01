// The update page's loader: applies the update without leaving the page, says what is happening, and recovers by
// itself once the restarted server answers. Without this script the form still posts and shows the server's reply.
//   Updating Hyper…  ->  Restarting server…  ->  Reconnecting…  ->  Updated
// "Updated" is only said when the restarted server runs the commit that was staged; a rollback is an error.
// The page may be reloaded under us (client.js reloads a tab when the server process changes), so the work in
// flight lives in sessionStorage and the next load picks it up.
(() => {
  const loader = document.querySelector('[data-update-loader]');
  if (!loader || loader.dataset.bound) return;
  loader.dataset.bound = '1';
  const form = document.querySelector('[data-update-form]');
  const phase = loader.querySelector('[data-update-phase]');
  const bar = loader.querySelector('progress');
  const error = document.querySelector('[data-update-error]');
  const button = form?.querySelector('button');
  const KEY = 'hyper-update-pending';
  const POLL_MS = 1000;
  const GIVE_UP_MS = 120000;
  const REFRESH_MS = 900;
  let inFlight = false;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const load = () => {
    try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); }
    catch { return null; /* unreadable or blocked storage: nothing to resume */ }
  };
  const save = (value) => {
    try { if (value) sessionStorage.setItem(KEY, JSON.stringify(value)); else sessionStorage.removeItem(KEY); }
    catch { /* best effort: without storage a reload just loses the banner */ }
  };

  // One announcement per phase, never per poll, through the page's single polite region (ui/controlScript).
  const say = (text) => { phase.textContent = text; window.hyperAnnounce?.(text); };
  const fail = (text) => {
    save(null);
    loader.hidden = true;
    error.textContent = text;
    error.hidden = false;
    if (button) button.disabled = false;
    inFlight = false;
  };
  const busy = () => {
    error.hidden = true;
    loader.hidden = false;
    bar.hidden = false;
    if (button) button.disabled = true;
  };
  const done = () => {
    bar.hidden = true;
    say('Updated');
  };

  // Waits for the restarted server: a different boot than `pending.boot`, answering 200 with its commit.
  async function follow(pending) {
    say('Restarting server…');
    const t0 = Date.now();
    while (Date.now() - t0 < GIVE_UP_MS) {
      await sleep(POLL_MS);
      let state = null;
      try {
        const res = await fetch('/update/state', { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(2500) });
        if (res.ok) {
          const body = await res.json();
          state = { boot: Number(res.headers.get('x-procs-start') || 0) || body.boot, head: body.head };
        }
      } catch { /* the server is down or still booting, or answered a login page: keep waiting */ }
      if (!state || !state.boot || state.boot === pending.boot) continue;
      say('Reconnecting…');
      if (window.hyperLive) for (let i = 0; i < 30 && window.hyperLive.connected() === false; i++) await sleep(100);
      return state.head === pending.target ? 'updated' : 'rolled-back';
    }
    return 'timeout';
  }

  async function run(pending, resumed) {
    busy();
    const outcome = await follow(pending);
    if (outcome === 'updated') {
      save({ ...pending, done: true });
      done();
      if (!resumed) { await sleep(REFRESH_MS); location.reload(); }
      else save(null);
    } else if (outcome === 'rolled-back') {
      fail('The update did not apply: Hyper came back on the previous version. Reload the page for details.');
    } else {
      fail('Hyper did not come back within two minutes. Reload the page to check.');
    }
  }

  const pending = load();
  if (pending?.done) {
    // The page was reloaded after a successful update: say so once.
    save(null);
    loader.hidden = false;
    bar.hidden = true;
    say('Updated');
  } else if (pending?.boot && Date.now() - (pending.at || 0) < 180000) {
    inFlight = true;
    run(pending, true);
  }

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (inFlight) return;
    inFlight = true;
    const next = { boot: Number(form.dataset.boot || 0), target: form.dataset.target || '', at: Date.now() };
    busy();
    say('Updating Hyper…');
    window.hyperReconnect?.expectRestart();
    save(next);
    try {
      const res = await fetch(form.action, { method: 'POST', body: new FormData(form), credentials: 'same-origin' });
      if (res.status !== 202) { fail((await res.text()).trim() || 'The update was refused (' + res.status + ').'); return; }
    } catch { /* the server may already be going down: the poll below decides */ }
    run(next, false);
  });
})();
