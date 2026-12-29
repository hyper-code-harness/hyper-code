// Canvas beside the chat: open/close, drag the chat width, follow other tabs of the same chat.
// The agent page root ([data-page="agent"]) carries data-canvas-open and --chat-w; CSS in ui.layout
// does the rest, so toggling never re-renders the chat (drafts, scroll, streaming stay put).
(() => {
    if (window.__hyperCanvasInstalled) return;
    window.__hyperCanvasInstalled = true;
    const MIN_CHAT = 320, MIN_CANVAS = 360;
    const page = () => document.querySelector('[data-page="agent"][data-canvas-agent]');
    const agentOf = root => root?.getAttribute('data-canvas-agent') || '';
    // A page kept on one tab (/canvas/:id/mobile?item=, a phone): it draws that tab and never switches the shared
    // active one, so its requests name the tab.
    const fixedItem = root => Number(root?.getAttribute('data-canvas-fixed-item')) || 0;
    const panelUrl = root => `/canvas/${encodeURIComponent(agentOf(root))}/panel${fixedItem(root) ? `?item=${fixedItem(root)}` : ''}`;
    // The key is bound in src/canvas/$keymap_default.ts (Mod-\); the label comes from the keymap.
    const chatKeyLabel = () => window.hyperKeys?.label('canvas.toggleChat') || '';

    // Keep the conversation pinned to the bottom across a reflow, if it was there.
    const keepBottom = fn => {
        const messages = document.getElementById('messages');
        const atBottom = messages && messages.scrollHeight - messages.scrollTop - messages.clientHeight < 40;
        fn();
        if (atBottom) requestAnimationFrame(() => { messages.scrollTop = messages.scrollHeight; });
    };
    // ── folded chat: a circle, bubbles and a field that opens on focus (styles in canvas.css) ──────────
    // data-chat-open on the page root while the message box has focus, text or files — an empty box left alone
    // folds back into the circle, a draft never does. Closed bubbles are remembered for the browser tab
    // (sessionStorage); the circle counts the answers that came since the box was last open.
    const closedKey = root => `hyper-bubbles-closed:${agentOf(root)}`;
    const closedIds = root => { try { return JSON.parse(sessionStorage.getItem(closedKey(root)) || '[]'); } catch { return []; } };
    const answerIdx = el => Number(el.id.slice(2));
    let seen = { agent: null, idx: -1 };
    // The agent whose folded chat the person put away with the key (canvas.hideChat): a circle even with a draft
    // in the box, until they go to the box again.
    let hidden = null;
    const closeBubble = (root, bubble) => {
        if (bubble.id) { try { sessionStorage.setItem(closedKey(root), JSON.stringify([...new Set([...closedIds(root), bubble.id])].slice(-50))); } catch {} }
        if (bubble.getAttribute('data-role') === 'agent' && bubble.id.startsWith('m-')) seen.idx = Math.max(seen.idx, answerIdx(bubble));
        bubble.setAttribute('data-bubble-closed', '');
    };
    const syncFold = () => {
        const root = page(), chat = document.getElementById('chat-panel');
        if (!root || !chat) return;
        const form = chat.querySelector('#form'), input = chat.querySelector('#input');
        const folded = root.hasAttribute('data-chat-collapsed');
        // The key that goes to the message box (chat.focus in the keymap) is written beside the circle.
        const box = form?.querySelector('.w-composer-box'), key = window.hyperKeys?.label('chat.focus') || '';
        if (box) { if (key) box.setAttribute('data-key', key); else box.removeAttribute('data-key'); }
        if (hidden !== agentOf(root) || chat.contains(document.activeElement)) hidden = null;
        const open = folded && !hidden && (chat.contains(document.activeElement) || !!input?.value.trim() || !!chat.querySelector('[data-attachments] > *'));
        root.toggleAttribute('data-chat-open', open);
        if (!folded) { form?.removeAttribute('data-unread'); seen = { agent: null, idx: -1 }; return; }
        const closed = new Set(closedIds(root));
        chat.querySelectorAll('#messages > .w-msg[id]').forEach(m => m.toggleAttribute('data-bubble-closed', closed.has(m.id)));
        const answers = [...chat.querySelectorAll('#messages > .w-msg[data-role="agent"][id^="m-"]')].map(answerIdx);
        const last = answers.length ? Math.max(...answers) : -1;
        if (seen.agent !== agentOf(root)) seen = { agent: agentOf(root), idx: last };
        if (open) seen.idx = Math.max(seen.idx, last);
        const unread = answers.filter(idx => idx > seen.idx).length;
        if (form) { if (unread) form.setAttribute('data-unread', String(unread)); else form.removeAttribute('data-unread'); }
    };
    document.addEventListener('focusin', syncFold);
    document.addEventListener('focusout', () => setTimeout(syncFold, 0));
    document.addEventListener('input', event => { if (event.target.closest?.('#chat-panel')) syncFold(); });
    // A press on a button of the folded chat must not take the focus away from the box: the field would fold
    // under the pointer and the click would be lost (Safari does not focus a clicked button at all).
    document.addEventListener('mousedown', event => {
        if (page()?.hasAttribute('data-chat-collapsed') && event.target.closest?.('#chat-panel :is(button, [role="button"])')) event.preventDefault();
    });
    // A bubble: its top right corner closes it (the answer stays in the chat); a click anywhere else unfolds the chat.
    document.addEventListener('click', event => {
        const root = page();
        const bubble = root?.hasAttribute('data-chat-collapsed') ? event.target.closest?.('#chat-panel #messages > .w-msg') : null;
        if (!bubble) return;
        const box = bubble.getBoundingClientRect();
        if (event.clientX > box.right - 28 && event.clientY < box.top + 28) {
            event.preventDefault();
            closeBubble(root, bubble);
            syncFold();
            return;
        }
        if (event.target.closest('a, button, input, summary, [popover]') || String(getSelection())) return;
        window.hyperCommands?.['canvas.toggleChat']?.run();
    });

    const paintButtons = root => {
        const open = root.hasAttribute('data-canvas-open');
        const collapsed = root.hasAttribute('data-chat-collapsed');
        root.querySelectorAll('[data-canvas-chat-toggle]').forEach(b => {
            b.setAttribute('aria-pressed', String(collapsed));
            const keys = chatKeyLabel();
            b.title = (collapsed ? 'Expand chat' : 'Collapse chat') + (keys ? ' — ' + keys : '');
            const icon = b.querySelector('.ph');
            if (icon) { icon.classList.toggle('ph-arrows-in-simple', collapsed); icon.classList.toggle('ph-arrows-out-simple', !collapsed); }
            b.setAttribute('aria-label', b.title);
        });
        root.querySelectorAll('[data-canvas-toggle="toggle"]').forEach(b => {
            b.setAttribute('aria-pressed', String(open));
            b.title = open ? 'Close canvas' : 'Open canvas';
            b.setAttribute('aria-label', b.title);
        });
    };
    const apply = (root, state) => {
        if (!root) return;
        keepBottom(() => {
            if (typeof state.open === 'boolean') root.toggleAttribute('data-canvas-open', state.open);
            if (typeof state.chatCollapsed === 'boolean') root.toggleAttribute('data-chat-collapsed', state.chatCollapsed && root.hasAttribute('data-canvas-open'));
            if (!root.hasAttribute('data-canvas-open')) root.removeAttribute('data-chat-collapsed');
            if (state.chatWidth) root.style.setProperty('--chat-w', `${state.chatWidth}px`);
        });
        paintButtons(root);
        syncFold();
    };
    const save = (root, body) => fetch(`/canvas/${encodeURIComponent(agentOf(root))}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }).then(r => r.ok ? r.json() : null).then(state => state && apply(root, state)).catch(() => {});
    const setOpen = (root, open) => { apply(root, { open }); save(root, { open }); };

    // ── command canvas.toggleChat: fold the chat into a strip over the canvas and back ──────────────
    const commands = (window.hyperCommands ??= {});
    // The work is the header button's htmx post (the server flips the row, canvas.changed redraws every page of
    // the chat); the command and the key only press it.
    commands['canvas.toggleChat'] = {
        title: 'Collapse/expand chat column', group: 'canvas/window', when: () => !!page(),
        run: () => {
            const button = [...(page()?.querySelectorAll('[data-canvas-chat-toggle]') ?? [])].find(b => b.offsetParent !== null)
                ?? page()?.querySelector('[data-canvas-chat-toggle]');
            if (!button || button.disabled) return false;
            button.click();
            return true;
        },
    };

    // The focus key pressed again inside the folded chat's box (scope foldedChat in $keymap_default.ts): everything
    // goes away — the bubbles are closed, the field folds into the circle. A draft stays in the box for next time.
    const inFoldedBox = () => !!page()?.hasAttribute('data-chat-collapsed') && document.activeElement?.id === 'input' && !!document.activeElement.closest('#chat-panel');
    (window.hyperKeyScopes ??= {}).foldedChat = inFoldedBox;
    commands['canvas.hideChat'] = {
        title: 'Put the folded chat away: close its bubbles, back to the circle', group: 'canvas/window', when: inFoldedBox,
        run: () => {
            const root = page(), chat = document.getElementById('chat-panel');
            chat.querySelectorAll('#messages > .w-msg').forEach(m => { if (getComputedStyle(m).display !== 'none') closeBubble(root, m); });
            hidden = agentOf(root);
            document.activeElement.blur();
            syncFold();
            return true;
        },
    };

    // Tabs changed (opened, switched, closed, retitled, state — here, in another page, or by the agent):
    // fetch the panel again. Only the latest request may swap, and when the active body is unchanged the
    // live one is kept (the framed file keeps its scroll and unsaved edits) and only the strip changes.
    // A crowded strip scrolls (its scrollbar is hidden): the open tab is always brought into view, so opening a
    // tab from the All tabs list or from the agent never leaves it out of sight.
    const showActiveTab = root => {
        const tab = root?.querySelector('[data-canvas-header] .w-tab[data-active]'), strip = tab?.closest('.w-tabs');
        if (!tab || !strip || strip.scrollWidth <= strip.clientWidth) return;
        const s = strip.getBoundingClientRect(), t = tab.getBoundingClientRect();
        if (t.left < s.left) strip.scrollLeft -= s.left - t.left;
        else if (t.right > s.right) strip.scrollLeft += t.right - s.right;
    };
    let refreshing = 0;
    // `given` is a panel the server already sent (the answer of a tab action), so no second request is made.
    const refreshPanel = async (root, force = false, given = null) => {
        const ticket = ++refreshing;
        let html = given;
        if (html == null) {
            const r = await fetch(panelUrl(root), { headers: { accept: 'text/html' } }).catch(() => null);
            if (!r?.ok || ticket !== refreshing) return;
            html = await r.text();
        }
        if (ticket !== refreshing) return;
        const panel = root.querySelector(':scope > [data-canvas-panel]');
        if (!panel) return;
        const tpl = document.createElement('template');
        tpl.innerHTML = html;
        const next = tpl.content.querySelector('[data-canvas-panel]');
        if (!next || (!force && next.getAttribute('data-canvas-rev') === panel.getAttribute('data-canvas-rev'))) return;
        const oldBody = panel.querySelector('[data-canvas-body]');
        const newBody = next.querySelector('[data-canvas-body]');
        if (force || !oldBody || !newBody || oldBody.getAttribute('data-canvas-body-rev') !== newBody.getAttribute('data-canvas-body-rev')) {
            panel.replaceWith(next);
            runBodyScripts(next);
            window.htmx?.process?.(next);
            showActiveTab(root);
            // A view tab may bring a live region (a `@live` view): the event stream must watch its topic.
            document.dispatchEvent(new CustomEvent('hyper:regions'));
            return;
        }
        // Same body: change only what is around it. Moving an iframe in the DOM reloads it, so the live
        // body never moves — the framed file keeps scroll and edits, an html page keeps running.
        panel.setAttribute('data-canvas-rev', next.getAttribute('data-canvas-rev') || '');
        const oldHeader = panel.querySelector(':scope > header'), newHeader = next.querySelector(':scope > header');
        if (oldHeader && newHeader) { oldHeader.replaceWith(newHeader); window.htmx?.process?.(newHeader); showActiveTab(root); }
        // A live-state page (html tab) gets the new state posted in instead of a reload.
        const nextState = newBody.getAttribute('data-canvas-state');
        if (nextState !== null && nextState !== oldBody.getAttribute('data-canvas-state')) {
            oldBody.setAttribute('data-canvas-state', nextState);
            pushState(oldBody, nextState);
        }
    };
    // ── html tabs: the sandboxed page talks to us only by postMessage ──────────────────────────────
    // Its origin is opaque, so we trust a message by its source window: it must be the frame of a tab
    // in this panel. State patches go out one at a time per tab, in order. While any are in flight,
    // states arriving from canvas.changed are only our own acknowledgements (or racing with them), so
    // they are not pushed in; when the queue drains, the server's answer is the truth and goes in if it
    // differs from what the page holds. So the page never sees its own write echoed or rolled back.
    const canon = value => JSON.stringify(value, (_k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
    const frames = new WeakMap();   // frame element -> { held: canonical state the page has, pending, chain }
    const frameInfo = frame => { let f = frames.get(frame); if (!f) frames.set(frame, f = { held: null, pending: 0, chain: Promise.resolve() }); return f; };
    const deliver = (frame, state) => {
        const info = frameInfo(frame);
        if (info.held === canon(state)) return;
        info.held = canon(state);
        frame.closest('[data-canvas-body]')?.setAttribute('data-canvas-state', JSON.stringify(state));
        frame.contentWindow?.postMessage({ hyperCanvas: 1, type: 'state', state }, '*');
    };
    const pushState = (body, text) => {
        const frame = body.querySelector('iframe[data-canvas-frame]');
        if (!frame?.contentWindow || frameInfo(frame).pending) return;
        let state = {};
        try { state = JSON.parse(text) || {}; } catch {}
        deliver(frame, state);
    };
    // ── theme: a sandboxed frame (html tab, srcdoc app) cannot read the page's theme, so it is told ─────
    // on load and on every switch. Its own document starts from the system preference (canvas.htmlFrame).
    const themeFrames = () => [...document.querySelectorAll('[data-canvas-body] iframe[data-canvas-frame], [data-canvas-body] iframe[srcdoc]')];
    const sendTheme = frame => {
        const theme = document.documentElement.dataset.theme;
        if (theme === 'dark' || theme === 'light') frame.contentWindow?.postMessage({ hyperCanvas: 1, type: 'theme', theme }, '*');
    };
    // A framed page holds its messages until it hears from us (canvas.htmlFrame bridge): said on every load of
    // a frame, and once now for the frames that were loaded before this script ran.
    const greet = frame => { frame.contentWindow?.postMessage({ hyperCanvas: 1, type: 'ready' }, '*'); sendTheme(frame); };
    document.addEventListener('load', event => {
        if (event.target instanceof HTMLIFrameElement && themeFrames().includes(event.target)) greet(event.target);
    }, true);
    themeFrames().forEach(greet);
    new MutationObserver(() => themeFrames().forEach(sendTheme)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    // ── url tabs: with the canvas-frames extension the framed site reports where it is now ─────────
    // (extensions/canvas-frames/frame.js). The address bar follows it and the tab remembers the address
    // in its state, so a reload opens the same page. Trusted by source window: a url tab's frame here.
    window.addEventListener('message', event => {
        const msg = event.data;
        if (!msg || msg.hyperFrames !== 1 || msg.type !== 'location') return;
        const root = page();
        const frame = root && [...root.querySelectorAll('[data-canvas-body][data-canvas-kind="url"] iframe[data-canvas-url-frame]')].find(f => f.contentWindow === event.source);
        if (!frame) return;
        let url;
        try { url = new URL(String(msg.url)); } catch { return; }
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
        const body = frame.closest('[data-canvas-body]');
        const itemId = body?.getAttribute('data-canvas-item');
        const form = body?.querySelector('[data-canvas-navigate]');
        if (!itemId || !form) return;
        const input = form.querySelector('input[name="url"]');
        if (input && document.activeElement !== input) input.value = url.href;
        form.querySelectorAll('a[target="_blank"]').forEach(a => { a.href = url.href; });
        const seen = url.href + '\n' + String(msg.title || '');
        if (frame.getAttribute('data-canvas-url-at') === seen) return;
        frame.setAttribute('data-canvas-url-at', seen);
        fetch(`/canvas/${encodeURIComponent(agentOf(root))}/item/${encodeURIComponent(itemId)}`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ state: { url: url.href, title: String(msg.title || '').slice(0, 200) || null, from: form.getAttribute('data-canvas-url-from') } }),
        }).catch(() => {});
    });

    window.addEventListener('message', event => {
        const msg = event.data;
        if (!msg || msg.hyperCanvas !== 1) return;
        // A key pressed inside a framed tab (htmlFrame bridge): the page's own commands still work there.
        if (msg.type === 'key') {
            const root = page();
            const own = root && [...root.querySelectorAll('[data-canvas-body] iframe')].some(f => f.contentWindow === event.source);
            if (own) window.hyperKeys?.handle(msg);
            return;
        }
        const root = page();
        const frame = root && [...root.querySelectorAll('[data-canvas-body] iframe')].find(f => f.contentWindow === event.source);
        if (!frame) return;
        const body = frame.closest('[data-canvas-body]');
        const itemId = frame.getAttribute('data-canvas-frame') || body?.getAttribute('data-canvas-item');
        if (!itemId) return;
        // A page framed by a view (rpc.frame) moves its tab to the same view with other params: a new address,
        // with history. In a tab of an older kind the params are its state, as before.
        if (msg.type === 'navigate' && msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params)) {
            const fn = frame.closest('[data-rpc-view]')?.getAttribute('data-rpc-view');
            if (body?.getAttribute('data-canvas-kind') === 'view' && fn) {
                tabAction(root, { navigate: { itemId: Number(itemId), ...(msg.replace === true ? { replace: true } : {}), url: `/rpc/${fn}?${encodeURIComponent(JSON.stringify(msg.params))}` } });
                return;
            }
            msg.type = 'state'; msg.state = msg.params;
        }
        if (!frame.hasAttribute('data-canvas-frame')) return;
        // The page asks for its popup (hyper.popup). Which function draws it is declared by the tab's kind and
        // resolved on the server; the page gives only params and a point in its own coordinates, and the shell
        // popup opens beside that point. Only while that frame holds the focus — a real gesture inside it —
        // so a page in the background cannot pop anything up.
        if (msg.type === 'popup') {
            if (!body?.hasAttribute('data-canvas-popup') || !document.hasFocus() || document.activeElement !== frame || !window.htmx || !window.hyperPopup) return;
            let params = '{}';
            try { params = JSON.stringify(msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params) ? msg.params : {}); } catch { return; }
            if (params.length > 4096) return;
            // One popup request of a frame is in flight at a time; while it is, only the latest further one is kept
            // and made when the first comes back. Drawing a popup is real work on the server.
            const info = frameInfo(frame);
            const ask = (params, x, y) => {
                if (!frame.isConnected) return;
                if (info.popupBusy) { info.popupNext = [params, x, y]; return; }
                const rect = frame.getBoundingClientRect();
                const axis = (value, size) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(size, value)) : size / 2;
                if (window.hyperPopup.loading('', 'anchored', { x: rect.left + axis(x, rect.width), y: rect.top + axis(y, rect.height) }) === false) return;
                info.popupBusy = true;
                let freed = false;
                const free = () => { if (freed) return; freed = true; info.popupBusy = false; const next = info.popupNext; info.popupNext = null; if (next && document.hasFocus() && document.activeElement === frame) ask(...next); };
                setTimeout(free, 15000);
                Promise.resolve(window.htmx.ajax('POST', `/canvas/${encodeURIComponent(agentOf(root))}/item/${encodeURIComponent(itemId)}/popup`, { target: '#app-popup-body', swap: 'innerHTML', values: { params }, headers: window.hyperRpcCsrfHeaders?.() || {}, popupGeneration: window.hyperPopup.generation?.() })).then(free, free);
            };
            ask(params, msg.x, msg.y);
            return;
        }
        // A press inside the frame is a press outside the popup that was opened beside it: the shell page never
        // sees pointer events of a frame, so the frame says so.
        if (msg.type === 'press') {
            // The person moved on: a popup that was still waiting its turn is not wanted any more.
            frameInfo(frame).popupNext = null;
            const dialog = document.getElementById('app-popup');
            if (dialog?.open && dialog.dataset.popupKind === 'anchored') window.hyperPopup?.close(true);
            return;
        }
        const url = `/canvas/${encodeURIComponent(agentOf(root))}/item/${encodeURIComponent(itemId)}`;
        const post = body => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
            .then(async r => { if (!r.ok) console.warn(`canvas tab ${itemId}:`, await r.text()); return r.ok ? r.json() : null; }).catch(() => null);
        if (msg.type === 'state' && msg.state && typeof msg.state === 'object' && !Array.isArray(msg.state)) {
            const info = frameInfo(frame);
            let held = {};
            try { held = JSON.parse(info.held || 'null') || JSON.parse(frame.closest('[data-canvas-body]')?.getAttribute('data-canvas-state') || '{}') || {}; } catch {}
            info.held = canon(Object.fromEntries(Object.entries({ ...held, ...msg.state }).filter(([, v]) => v !== null)));
            info.pending++;
            info.chain = info.chain.then(() => post({ state: msg.state })).then(answer => {
                if (--info.pending) return;
                // Drained: what the server holds wins — a failed write or another page's change shows up here.
                if (answer?.state) deliver(frame, answer.state);
                else fetch(panelUrl(root)).then(r => r.ok ? r.text() : '').then(html => {
                    const m = html.match(/data-canvas-state="([^"]*)"/);
                    if (!m || info.pending) return;
                    const t = document.createElement('textarea'); t.innerHTML = m[1];
                    try { deliver(frame, JSON.parse(t.value)); } catch {}
                }).catch(() => {});
            });
        } else if (msg.type === 'ping') {
            post({ ping: { text: String(msg.text ?? ''), data: msg.data } });
        } else if (msg.type === 'reload') {
            // The page asks to be loaded again (its server data changed). Only after its state writes have
            // landed, so the new document starts from what the page just saved.
            frameInfo(frame).chain.then(() => { if (frame.isConnected) frame.src = frame.getAttribute('src'); });
        } else if (msg.type === 'error') {
            console.warn(`canvas tab ${itemId}:`, msg.message);
        }
    });
    const shownRev = root => root.querySelector(':scope > [data-canvas-panel]')?.getAttribute('data-canvas-rev') || '';
    // A tab action (select, close, navigate, back/forward) is ONE request: the answer carries the new panel,
    // its view fragment already drawn on the server. While it is in flight the canvas.changed event of the
    // same change is not followed (it would fetch the panel a second time).
    let acting = 0;
    // An event skipped that way may also be somebody else's change (the agent opened a tab while the click was
    // on its way): its rev is kept, and when the last action is drawn a rev that is still not the shown one
    // brings the panel — otherwise the tab would stay on the old picture until the next change.
    let skippedRev = '';
    const settled = root => {
        if (--acting) return;
        busy(root, false);
        const rev = skippedRev;
        skippedRev = '';
        if (rev && page() === root && rev !== shownRev(root)) refreshPanel(root);
    };
    // The body shows it is loading (canvas.css: faded content, a running bar) until the answer is drawn.
    const busy = (root, on) => root.querySelector('[data-canvas-body]')?.toggleAttribute('aria-busy', on);
    const tabAction = (root, body) => {
        acting++;
        busy(root, true);
        return fetch(`/canvas/${encodeURIComponent(agentOf(root))}`, {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-canvas-panel': '1' }, body: JSON.stringify(fixedItem(root) ? { ...body, item: fixedItem(root) } : body),
        }).then(r => r.ok ? r.json() : null).then(state => {
            if (!state) return;
            apply(root, state);
            // The busy mark stays until the new body is in the page: an answer without the panel (an older
            // server) fetches it first, so the old body never shows again between the click and the new one.
            if (typeof state.panel === 'string') return refreshPanel(root, false, state.panel);
            if (state.rev && state.rev !== shownRev(root)) return refreshPanel(root);
        }).catch(() => {}).finally(() => settled(root));
    };

    // Drag a tab to another place in the strip (w.tabs draggable). The drop posts { move: { itemId, before } }:
    // canvas.move puts it there and pins it when it lands among the pinned tabs, unpins it when it leaves them.
    // A line on the tab under the pointer shows where it will land (left half: in front of it, right half: after).
    let dragged = null;
    const tabOf = el => el?.closest?.('[data-canvas-header] .w-tab');
    const idOf = tab => Number(tab?.querySelector('[data-canvas-tab]')?.getAttribute('data-canvas-tab'));
    const clearDrop = root => root.querySelectorAll('.w-tab[data-drop]').forEach(t => t.removeAttribute('data-drop'));
    document.addEventListener('dragstart', event => {
        const root = page(); const tab = tabOf(event.target);
        if (!root || !tab || !root.contains(tab) || !tab.closest('.w-tabs[data-draggable]')) return;
        dragged = tab;
        tab.setAttribute('data-dragging', '');
        event.dataTransfer.effectAllowed = 'move';
        // A plain-text payload makes the drag start in every browser; the address is what a drop elsewhere gets.
        event.dataTransfer.setData('text/plain', tab.querySelector('[data-canvas-tab]')?.getAttribute('title') || '');
    });
    document.addEventListener('dragover', event => {
        if (!dragged) return;
        const tab = tabOf(event.target);
        const root = page();
        if (!root) return;
        clearDrop(root);
        if (!tab || tab === dragged || tab.parentElement !== dragged.parentElement) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const box = tab.getBoundingClientRect();
        tab.setAttribute('data-drop', event.clientX < box.left + box.width / 2 ? 'before' : 'after');
    });
    document.addEventListener('drop', event => {
        if (!dragged) return;
        const root = page(); const tab = tabOf(event.target);
        if (!root || !tab || tab === dragged) return;
        event.preventDefault();
        const side = tab.getAttribute('data-drop');
        clearDrop(root);
        const itemId = idOf(dragged);
        // After the tab under the pointer = in front of its next neighbour, or the end of the strip.
        let before = side === 'after' ? tab.nextElementSibling : tab;
        if (before === dragged) before = dragged.nextElementSibling;
        const beforeId = before?.classList?.contains('w-tab') ? idOf(before) : null;
        // Dropped right after the last pinned tab: the side it was dragged from decides (stays as it was).
        const move = { itemId, before: beforeId };
        if (side === 'after' && tab.hasAttribute('data-pinned') && !before?.hasAttribute?.('data-pinned')) move.pinned = true;
        // Show the new order at once; the panel in the answer confirms it.
        tab.parentElement.insertBefore(dragged, side === 'after' ? tab.nextSibling : tab);
        tabAction(root, { move });
    });
    document.addEventListener('dragend', () => {
        if (!dragged) return;
        dragged.removeAttribute('data-dragging');
        const root = page(); if (root) clearDrop(root);
        dragged = null;
    });

    document.addEventListener('click', event => {
        const root = page();
        if (!root) return;
        // The whole tab selects it, except its close button.
        const tab = event.target.closest?.('[data-canvas-tab]');
        if (tab && root.contains(tab) && !event.target.closest('[data-canvas-close-item]')) {
            event.preventDefault();
            if (tab.hasAttribute('aria-current')) return;
            // Show the choice at once; the panel with its body follows in the one answer.
            // Highlight at once (w.tabs: data-active on the tab, aria-current on its button); the panel answer confirms.
            root.querySelectorAll('[data-canvas-tab][aria-current]').forEach(t => { t.removeAttribute('aria-current'); t.closest('.w-tab')?.removeAttribute('data-active'); });
            tab.setAttribute('aria-current', 'page'); tab.closest('.w-tab')?.setAttribute('data-active', '');
            tabAction(root, { activeItemId: Number(tab.getAttribute('data-canvas-tab')) });
            return;
        }
        const closeItem = event.target.closest?.('[data-canvas-close-item]');
        if (closeItem && root.contains(closeItem)) {
            event.preventDefault();
            tabAction(root, { closeItemId: Number(closeItem.getAttribute('data-canvas-close-item')) });
            return;
        }
        const reload = event.target.closest?.('[data-canvas-reload]');
        if (reload && root.contains(reload)) {
            event.preventDefault();
            refreshPanel(root, true);
            return;
        }
        // ◀ ▶ of a view tab: step through the addresses this tab has shown (canvas.navigate history).
        const step = event.target.closest?.('[data-canvas-step]');
        if (step && root.contains(step)) {
            event.preventDefault();
            const form = step.closest('[data-canvas-navigate]');
            if (form) tabAction(root, { navigate: { itemId: Number(form.getAttribute('data-canvas-navigate')), history: step.getAttribute('data-canvas-step') } });
            return;
        }
        // A row of the All tabs list: switch to that open tab.
        const goto = event.target.closest?.('[data-canvas-goto]');
        if (goto && root.contains(goto)) {
            event.preventDefault();
            goto.closest('[popover]')?.hidePopover?.();
            if (!goto.hasAttribute('aria-current')) tabAction(root, { activeItemId: Number(goto.getAttribute('data-canvas-goto')) });
            return;
        }
        const reopen = event.target.closest?.('[data-canvas-reopen]');
        if (reopen && root.contains(reopen)) {
            event.preventDefault();
            reopen.closest('[popover]')?.hidePopover?.();
            tabAction(root, { reopenItemId: Number(reopen.getAttribute('data-canvas-reopen')) });
            return;
        }
        const toggle = event.target.closest?.('[data-canvas-toggle]');
        if (toggle && root.contains(toggle)) {
            event.preventDefault();
            const mode = toggle.getAttribute('data-canvas-toggle');
            setOpen(root, mode === 'open' ? true : mode === 'close' ? false : !root.hasAttribute('data-canvas-open'));
            return;
        }
    }, true);

    const clampWidth = (root, width) => {
        const chat = document.getElementById('chat-panel');
        const total = root.getBoundingClientRect().width;
        return Math.round(Math.max(MIN_CHAT, Math.min(width, total - MIN_CANVAS, 1600)) || chat?.getBoundingClientRect().width || 440);
    };
    document.addEventListener('pointerdown', event => {
        const handle = event.target.closest?.('[data-canvas-resizer]');
        const root = page();
        if (!handle || !root) return;
        event.preventDefault();
        const chat = document.getElementById('chat-panel');
        const right = chat.getBoundingClientRect().right;
        try { handle.setPointerCapture(event.pointerId); } catch {}
        root.classList.add('canvas-resizing');
        let width = 0;
        // Listen on window, not the handle: the handle can be replaced by a re-render mid-drag, and an
        // iframe under the cursor swallows events — either way pointerup was lost and the edge stuck to
        // the cursor. A move with no button pressed also ends the drag.
        const move = e => {
            if (!(e.buttons & 1)) return up();
            width = clampWidth(root, right - e.clientX);
            root.style.setProperty('--chat-w', `${width}px`);
        };
        const up = () => {
            window.removeEventListener('pointermove', move, true);
            window.removeEventListener('pointerup', up, true);
            window.removeEventListener('pointercancel', up, true);
            window.removeEventListener('blur', up);
            handle.removeEventListener('lostpointercapture', up);
            root.classList.remove('canvas-resizing');
            if (width) save(root, { chatWidth: width });
            width = 0;
        };
        window.addEventListener('pointermove', move, true);
        window.addEventListener('pointerup', up, true);
        window.addEventListener('pointercancel', up, true);
        window.addEventListener('blur', up);
        handle.addEventListener('lostpointercapture', up);
    });
    document.addEventListener('keydown', event => {
        const handle = event.target.closest?.('[data-canvas-resizer]');
        const root = page();
        if (!handle || !root || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
        event.preventDefault();
        const current = document.getElementById('chat-panel').getBoundingClientRect().width;
        const width = clampWidth(root, current + (event.key === 'ArrowLeft' ? 32 : -32));
        root.style.setProperty('--chat-w', `${width}px`);
        save(root, { chatWidth: width });
    });

    // Another tab (or the agent) changed this chat's canvas: follow it. After a gap in the event stream
    // (tab hidden on HTTP/1.1, network drop, frozen tab) re-read the canvas instead — the events sent
    // meanwhile are gone. See docs/live-updates.md.
    const catchUp = () => {
        const root = page();
        if (!root) return;
        fetch(`/canvas/${encodeURIComponent(agentOf(root))}/state`, { cache: 'no-store' })
            .then(r => r.ok ? r.json() : null)
            .then(state => {
                if (!state || page() !== root) return;
                apply(root, state);
                if (fixedItem(root) || (state.rev && state.rev !== shownRev(root))) refreshPanel(root);
            }).catch(() => {});
    };
    window.hyperLive.subscribe({
        name: 'canvas',
        types: ['canvas.changed'],
        onEvent: ev => {
            const root = page();
            if (!root || agentOf(root) !== ev.agentId) return;
            apply(root, ev);
            // The event follows every committed change; our own tab actions bring their panel themselves.
            if (acting) { skippedRev = ev.rev || skippedRev; return; }
            // The event's rev is the shared tab's: a page kept on one tab compares the panel it fetches instead.
            if (fixedItem(root) || (ev.rev && ev.rev !== shownRev(root))) refreshPanel(root);
        },
        resync: catchUp,
    });
    // ── Links: where a click opens (docs/canvas-links.md) ──────────────────────────────────────────
    // One target table for the chat and the tabs: a /rpc/<fn>?<json> address is a view tab, a Files address
    // (/files/absolute|embed|remote/…) a file tab, an http(s) site a url tab; any other Hyper page has no
    // canvas kind and goes to a new browser tab, so the chat is never navigated away.
    const filesTarget = href => {
        const url = new URL(href, location.href);
        if (url.origin !== location.origin) return null;
        const tab = url.searchParams.get('tab') || '';
        let m;
        try {
            if ((m = /^\/files\/(?:absolute|embed)(\/.*)?$/.exec(url.pathname))) return { path: (m[1] || '/').split('/').map(decodeURIComponent).join('/') || '/', tab };
            if ((m = /^\/files\/remote\/(?:embed\/)?([^/]+)(\/.*)?$/.exec(url.pathname))) return { host: decodeURIComponent(m[1]), path: (m[2] || '/').split('/').map(decodeURIComponent).join('/') || '/', tab };
        } catch { return null; }
        return null;
    };
    const canvasTarget = href => {
        let u;
        try { u = new URL(href, location.href); } catch { return null; }
        if (u.origin === location.origin) {
            if (u.pathname.startsWith('/rpc/')) return { kind: 'view', args: { url: u.pathname + u.search } };
            const file = filesTarget(u.href);
            return file ? { kind: 'file', args: file } : null;
        }
        return /^https?:$/.test(u.protocol) ? { kind: 'url', args: { url: u.href } } : null;
    };
    // How the person asked: the link's own data-canvas-open ("here" | "replace" | "tab" | "browser") wins,
    // target=_blank means the browser, Cmd/Ctrl or the middle button a new canvas tab, a plain click "here".
    const howOpen = (event, a) => {
        const forced = a.getAttribute('data-canvas-open');
        if (forced === 'here' || forced === 'replace' || forced === 'tab' || forced === 'browser') return forced;
        if (a.target === '_blank') return 'browser';
        return event.button === 1 || event.metaKey || event.ctrlKey ? 'tab' : 'here';
    };
    const openBrowser = href => window.open(new URL(href, location.href).href, '_blank', 'noopener');
    // A new canvas tab (or the open one with the same address). A site that forbids framing, in a browser
    // without the frames extension, would only show a notice: the server answers { browser } and it opens there.
    const showTab = (root, show, href) => {
        // A page kept on one tab has no strip to put another one in.
        if (fixedItem(root)) { openBrowser(href); return Promise.resolve(); }
        const ask = show.kind === 'url' && !document.documentElement.hasAttribute('data-hyper-frames') ? { ...show, fallback: 'browser' } : show;
        acting++;
        busy(root, true);
        return fetch(`/canvas/${encodeURIComponent(agentOf(root))}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-canvas-panel': '1' }, body: JSON.stringify({ show: ask }) })
            .then(r => r.ok ? r.json() : Promise.reject(r))
            .then(state => {
                if (state.browser) { openBrowser(state.browser); return; }
                apply(root, state);
                if (typeof state.panel === 'string') return refreshPanel(root, false, state.panel);
                if (state.rev && state.rev !== shownRev(root)) return refreshPanel(root);
            })
            .catch(() => openBrowser(href))
            .finally(() => settled(root));
    };
    const plainHref = a => {
        const href = a.getAttribute('href') || '';
        return !href || href.startsWith('#') || /^(javascript|mailto|tel|data|blob):/i.test(href) || a.hasAttribute('download') ? null : href;
    };

    // A Hyper page the canvas has no kind for (/settings, another chat). This chat's own address (a link to one of
    // its messages, /agent/<id>#m-12) is not one: the browser handles it without leaving the page.
    const otherHyperPage = (href, root) => {
        let u;
        try { u = new URL(href, location.href); } catch { return false; }
        return u.origin === location.origin && u.pathname !== location.pathname && u.pathname !== `/agent/${encodeURIComponent(agentOf(root))}`;
    };

    // In the chat (an agent's answer is .w-markdown, the text of an input card .prose): a plain click opens the link
    // as a canvas tab (or switches to the tab already showing it), and a Hyper page with no canvas kind in a new
    // browser tab: a link never replaces the chat. A modifier or middle click keeps the browser's own behaviour.
    document.addEventListener('click', event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const a = event.target.closest?.('#chat-panel :is(.w-markdown, .prose) a[href]');
        const root = page();
        if (!a || !root || a.target === '_blank' || a.getAttribute('data-canvas-open') === 'browser') return;
        const href = plainHref(a);
        const show = href && canvasTarget(href);
        if (!show && !(href && otherHyperPage(href, root))) return;
        event.preventDefault();
        if (show) showTab(root, show, href);
        else openBrowser(href);
    });

    // Inside a tab (a view's fragment, the Files viewer): a plain click moves this tab and adds a history step;
    // data-canvas-open="replace" moves it without one; Cmd/Ctrl/middle click opens a new canvas tab; an outside
    // site opens a new canvas tab even on a plain click (it is not this tab's kind of address); target=_blank
    // and data-canvas-open="browser" go to a new browser tab. Shift/Alt clicks stay the browser's.
    const onTabLink = event => {
        if (event.defaultPrevented || event.shiftKey || event.altKey || (event.button !== 0 && event.button !== 1)) return;
        const a = event.target.closest?.('[data-canvas-body] a[href]');
        const root = page();
        if (!a || !root || !root.contains(a)) return;
        const href = plainHref(a);
        if (!href) return;
        const how = howOpen(event, a);
        if (how === 'browser' && a.target === '_blank') return;
        event.preventDefault();
        const target = canvasTarget(href);
        if (how === 'browser' || !target) { openBrowser(href); return; }
        const body = a.closest('[data-canvas-body]');
        const itemId = Number(body?.getAttribute('data-canvas-item'));
        const kind = body?.getAttribute('data-canvas-kind');
        // A view tab takes /rpc and Files addresses in place; a tab of the older file kind only other files.
        const inPlace = itemId && (kind === 'view' ? target.kind !== 'url' : kind === 'file' && target.kind === 'file');
        if ((how === 'here' || how === 'replace') && inPlace) {
            const replace = how === 'replace' ? { replace: true } : {};
            tabAction(root, { navigate: { itemId, ...replace, ...(target.kind === 'file' ? { file: target.args } : { url: target.args.url }) } });
            return;
        }
        showTab(root, target, href);
    };
    document.addEventListener('click', onTabLink);
    document.addEventListener('auxclick', event => { if (event.button === 1) onTabLink(event); });
    // A view may bind keys to its links: `<a data-canvas-key="ArrowRight">` is clicked when that key is pressed
    // outside a text field (a slide show steps with ← →). Only the visible tab body is searched.
    document.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const t = event.target;
        if (t?.closest?.('input,textarea,select,[contenteditable=""],[contenteditable="true"]')) return;
        const root = page();
        const a = [...(root?.querySelectorAll(`[data-canvas-body] a[data-canvas-key~="${CSS.escape(event.key)}"]`) ?? [])]
            .find(el => el.offsetParent !== null);
        if (!a) return;
        event.preventDefault();
        a.click();
    });
    // The editor of an Edit view, or a @view page with its own script, comes as <script> in the body. A refreshed panel is parsed from a template,
    // where scripts are inert, so they are recreated to run (a first page load runs them itself).
    const runBodyScripts = el => {
        el?.querySelectorAll?.('[data-canvas-files] script, [data-canvas-view] script').forEach(old => {
            const s = document.createElement('script');
            for (const { name, value } of old.attributes) s.setAttribute(name, value);
            s.textContent = old.textContent;
            if (s.src) s.async = false;
            old.replaceWith(s);
        });
    };

    document.addEventListener('focusin', event => {
        if (event.target.matches?.('[data-canvas-navigate] input[name="url"]')) event.target.select();
    });
    // ── Forms: a search box or a filter bar inside a tab (docs/canvas-links.md, "Forms inside a tab") ──────
    // A plain GET form whose action is a view address (/rpc/<fn>) would take the whole page there, and the chat
    // and the canvas with it. It moves the tab instead, as a link to that address does. The address is the
    // action's own params (JSON or a=1&b=2, read as GET /rpc reads them) with the form's fields over them: a
    // filled field sets its param, a blank one removes it, the pressed button's name=value is a field, a name
    // used twice keeps its last value. Every value is a string. data-canvas-open on the form works as on a link.
    // Not ours: a submit somebody already took (htmx, hx-popup), POST and dialog forms, a form sent to another
    // window (target / formtarget other than _self), an action that is not a view address, the tab's address bar.
    const HTMX_FORM = ['get', 'post', 'put', 'patch', 'delete', 'action', 'boost'].flatMap(name => [`hx-${name}`, `data-hx-${name}`]).concat('hx-popup');
    const viewFormAddress = (form, submitter) => {
        // The pressed button may override the form (formaction, formmethod, formtarget), as for the browser.
        // Attributes, not form.method / form.action: a field named "method" or "action" shadows the property.
        const attr = name => ((submitter?.hasAttribute(`form${name}`) ? submitter.getAttribute(`form${name}`) : form.getAttribute(name)) || '').trim();
        const method = attr('method').toLowerCase();
        if (method === 'post' || method === 'dialog') return null;
        const target = attr('target').toLowerCase();
        if (target && target !== '_self') return null;
        let action;
        try { action = new URL(attr('action'), location.href); } catch { return null; }
        if (action.origin !== location.origin || !/^\/rpc\/[^/]+$/.test(action.pathname)) return null;
        let params = {};
        const raw = action.search.slice(1);
        if (raw) {
            const text = (() => { try { return decodeURIComponent(raw); } catch { return raw; } })();
            try { params = text.trimStart().startsWith('{') ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(raw)); } catch { params = {}; }
            if (!params || typeof params !== 'object' || Array.isArray(params)) params = {};
        }
        for (const [name, value] of new FormData(form, submitter || undefined)) {
            if (typeof value !== 'string') continue;
            if (value.trim() === '') delete params[name]; else params[name] = value;
        }
        return action.pathname + (Object.keys(params).length ? '?' + encodeURIComponent(JSON.stringify(params)) : '');
    };
    document.addEventListener('submit', event => {
        if (event.defaultPrevented) return;
        const form = event.target.closest?.('form');
        const body = form?.closest('[data-canvas-body]');
        const root = page();
        if (!form || !body || !root || !root.contains(form) || form.hasAttribute('data-canvas-navigate')) return;
        if (HTMX_FORM.some(name => form.hasAttribute(name))) return;
        const url = viewFormAddress(form, event.submitter);
        if (!url) return;
        event.preventDefault();
        const how = form.getAttribute('data-canvas-open');
        if (how === 'browser') { openBrowser(url); return; }
        const itemId = Number(body.getAttribute('data-canvas-item'));
        if (how !== 'tab' && itemId && body.getAttribute('data-canvas-kind') === 'view') {
            tabAction(root, { navigate: { itemId, url, ...(how === 'replace' ? { replace: true } : {}) } });
            return;
        }
        showTab(root, { kind: 'view', args: { url } }, url);
    });
    // A url tab's address bar: Enter opens the typed address in the same tab (canvas.navigate).
    document.addEventListener('submit', event => {
        const form = event.target.closest?.('[data-canvas-navigate]');
        const root = page();
        if (!form || !root || !root.contains(form)) return;
        event.preventDefault();
        const url = String(new FormData(form).get('url') || '').trim();
        if (!url) return;
        tabAction(root, { navigate: { itemId: Number(form.getAttribute('data-canvas-navigate')), url } });
    });

    // The All tabs list: its filter hides the rows (and the sections) that do not match; opening the list clears
    // the filter and puts the caret in it; Enter opens the first row left.
    const filterTabs = list => {
        const q = (list.querySelector('input[name="canvasTabFilter"]')?.value || '').trim().toLowerCase();
        list.querySelectorAll('.w-section').forEach(section => {
            let shown = 0;
            section.querySelectorAll('.w-row').forEach(row => {
                const hit = !q || (row.getAttribute('title') || row.textContent || '').toLowerCase().includes(q);
                (row.closest('.w-row-wrap') || row).hidden = !hit;
                if (hit) shown++;
            });
            section.hidden = !shown;
        });
    };
    document.addEventListener('input', event => {
        const list = event.target.closest?.('[data-canvas-all-tabs]');
        if (list && event.target.name === 'canvasTabFilter') filterTabs(list);
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.target.name !== 'canvasTabFilter') return;
        const list = event.target.closest('[data-canvas-all-tabs]');
        const first = [...(list?.querySelectorAll('.w-row') ?? [])].find(row => !(row.closest('.w-row-wrap') || row).hidden && !row.closest('.w-section')?.hidden);
        if (first) { event.preventDefault(); first.click(); }
    });
    document.addEventListener('toggle', event => {
        const list = event.target;
        if (!(list instanceof Element) || !list.matches('[data-canvas-all-tabs]') || event.newState !== 'open') return;
        const input = list.querySelector('input[name="canvasTabFilter"]');
        if (input) { input.value = ''; filterTabs(list); input.focus(); }
        list.querySelector('.w-row[aria-current]')?.scrollIntoView({ block: 'nearest' });
    }, true);

    const init = () => { const root = page(); if (root) { paintButtons(root); showActiveTab(root); } syncFold(); };
    document.addEventListener('htmx:after:swap', init);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
