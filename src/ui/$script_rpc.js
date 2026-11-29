// Compact popup RPC:
//   <button hx-popup="agent.toolDetails" hx-popup-params='{"agentId":"ef","idx":7}'>
//   <form hx-popup="secureInput.submit">…named controls…</form>
// htmx owns POST and swap; this script only supplies the RPC envelope. It is a
// plain listener, not an htmx extension: it hooks no htmx internals.
(() => {
    const install = () => {
        if (!window.htmx || window.__hyperRpcInstalled) return false;
        window.__hyperRpcInstalled = true;
        window.hyperRpcCsrfHeaders = () => {
            const token = document.querySelector('meta[name="csrf-token"]')?.content || '';
            return token ? { 'X-CSRF-Token': token } : {};
        };

        document.addEventListener('click', event => {
            const elt = event.target.closest?.('[hx-popup]');
            if (!elt) return;
            // A submit button is inside the form carrying hx-popup.
            // Browser submit dispatch proved unreliable after HTMX swaps,
            // so handle the click here — but SEND BEFORE showing loading,
            // otherwise replacing #app-popup-body detaches the form and
            // FormData becomes empty.
            if (elt.tagName === 'FORM') {
                // A <button> inside a form defaults to submit even when
                // type is omitted. Honour HTML semantics; restricting
                // this to explicit [type=submit] made secondary OAuth
                // forms stick on loading after their callback URL.
                const button = event.target.closest('button,input[type="submit"]');
                if (!button || button.getAttribute('type') === 'button') return;
                event.preventDefault();
                send(elt, button);
                return;
            }
            event.preventDefault();
            send(elt);
        });
        document.addEventListener('submit', event => {
            const form = event.target.closest?.('form[hx-popup]');
            if (!form) return;
            event.preventDefault();
            send(form, event.submitter);
        });
        // ⌘/Ctrl+Enter in a text area of such a form sends it with its first submit button, as Enter does in a field.
        document.addEventListener('keydown', event => {
            if (event.key !== 'Enter' || event.isComposing) return;
            const form = event.target.closest?.('form[hx-popup]');
            if (!form || event.target.tagName !== 'TEXTAREA') return;
            // A chat-like form (data-popup-enter, w.composer) sends on plain Enter too; Shift+Enter is a new line.
            const plain = form.hasAttribute('data-popup-enter') && !event.shiftKey && !event.altKey;
            if (!(event.metaKey || event.ctrlKey) && !plain) return;
            // A key held down sends once.
            if (event.repeat) { event.preventDefault(); return; }
            event.preventDefault();
            send(form, form.querySelector('button[name]:not([type="button"]), button:not([type="button"])'));
        });
        // HTMX does not swap 4xx/5xx responses. Popup RPC used to stay
        // on "loading…" even though the server had already returned a
        // useful error. Render only the error string via textContent —
        // never raw provider/user HTML.
        document.addEventListener('htmx:response:error', event => {
            const ctx = event.detail?.ctx;
            const target = ctx?.target;
            if (target?.id !== 'app-popup-body') return;
            if (window.hyperPopup?.stale?.(ctx)) return;
            let message = `Request failed (${ctx?.response?.status || 'unknown'})`;
            try { message = JSON.parse(ctx.text)?.error || message; } catch {}
            const box = document.createElement('div');
            box.className = 'rounded-lg border border-error/30 bg-error/10 p-3 text-xs text-error';
            box.textContent = message;
            // A form that stays (data-popup-stay) keeps what the person typed and says the error in its own line.
            const stay = target.querySelector('form[data-popup-stay] [data-popup-error]');
            if (stay) { stay.textContent = message; stay.hidden = false; return; }
            target.replaceChildren(box);
            document.getElementById('app-popup-title').textContent = 'Could not complete';
        });
        document.body.addEventListener('secure-input-refresh', () => {
            const host = document.getElementById('secure-input-host');
            if (host) send(host);
        });
        const host = document.getElementById('secure-input-host');
        // A pending secure prompt survives a full page reload; check
        // once on boot, but do not open an empty loading dialog.
        if (host && host.dataset.pending === '1') send(host);
        // `submitter` is the button that sent the form: its name and value go with the fields, as in a plain form
        // post (FormData(form) alone leaves the pressed button out, so a form could not tell Save from Remove).
        function send(elt, submitter) {
            // A form that stays on screen while it is sent (data-popup-stay) is sent once at a time, and only when
            // it is valid — whichever way it was sent, the button or the key.
            const stays = elt.tagName === 'FORM' && elt.hasAttribute('data-popup-stay');
            if (stays && (elt.hasAttribute('data-popup-busy') || (!submitter?.formNoValidate && !elt.noValidate && !elt.reportValidity()))) return;
            let params = {};
            try { params = JSON.parse(elt.getAttribute('hx-popup-params') || '{}'); } catch { return; }
            if (elt.tagName === 'FORM') for (const [key, value] of new FormData(elt)) {
                if (params[key] === undefined) params[key] = value;
                else if (Array.isArray(params[key])) params[key].push(value);
                else params[key] = [params[key], value];
            }
            const named = elt.tagName === 'FORM' && submitter?.form === elt ? submitter.getAttribute('name') : '';
            if (named && params[named] === undefined) params[named] = submitter.value;
            const method = elt.getAttribute('hx-popup');
            const title = elt.getAttribute('title') || elt.getAttribute('aria-label') || method;
            const secureSubmit = method === 'secureInput.submit';
            // Asking whether a secret prompt is pending is a background check: most of the time the answer
            // is empty, so it must not flash an empty loading dialog. The popup opens only when the answer
            // carries a [data-secure-input] form (htmx:after:swap in popup.js).
            // A form marked data-popup-stay is not replaced by "loading…" either: on an error it is still there
            // with its text, and an empty answer closes the popup as usual.
            const quiet = secureSubmit || elt.id === 'secure-input-host' || elt.hasAttribute('data-popup-stay');
            // Snapshot everything htmx needs BEFORE loading() removes the source
            // form from the DOM. htmx source may be the detached element, but
            // values are already complete and target is explicit.
            const values = { method, params: JSON.stringify(params) };
            const dialog = document.getElementById('app-popup');
            const check = elt.id === 'secure-input-host';
            // A trigger outside an anchored popup opens a popup of its own, modal: the anchored one goes first.
            if (!check && dialog?.open && dialog.dataset.popupKind === 'anchored' && !dialog.contains(elt)) window.hyperPopup.close(true);
            if (!quiet) window.hyperPopup?.loading(title, 'rpc');
            // A request belongs to the popup as it is now: an answer that comes back after the popup changed hands
            // (an anchored one opened, closed or gave way) is dropped (popup.js). The background check for a secret
            // prompt belongs to no popup; it is only kept from emptying an anchored one.
            const own = check ? { secureCheck: true } : { popupGeneration: window.hyperPopup?.generation?.() };
            const fields = stays ? [...elt.querySelectorAll('textarea, input:not([type="hidden"]), button')] : [];
            if (stays) { elt.setAttribute('data-popup-busy', ''); elt.setAttribute('aria-busy', 'true'); for (const f of fields) { if (f.tagName === 'BUTTON') f.disabled = true; else f.readOnly = true; } }
            const done = () => { if (!stays) return; elt.removeAttribute('data-popup-busy'); elt.removeAttribute('aria-busy'); for (const f of fields) { if (f.tagName === 'BUTTON') f.disabled = false; else f.readOnly = false; } };
            Promise.resolve(htmx.ajax('POST', '/rpc', { target: '#app-popup-body', swap: 'innerHTML', values, headers: window.hyperRpcCsrfHeaders(), ...own })).then(done, done);
        }
    };
    if (!install()) document.addEventListener('DOMContentLoaded', install, { once: true });
})();
