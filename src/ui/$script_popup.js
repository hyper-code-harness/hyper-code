// One permanent popup host for the whole application. Page/agent HTMX swaps
// replace content, never the host, so tools, create-agent and secure prompts do
// not lose their target while navigating.
(() => {
    if (window.__hyperPopupInstalled) return;
    window.__hyperPopupInstalled = true;

    let returnFocus = null;
    // An anchored popup (kind "anchored") opens beside a point of the page instead of in the middle of it, and is
    // not modal: what it was opened on stays visible. A canvas tab's page asks for one with hyper.popup.
    let anchor = null;
    // The popup changes hands whenever an anchored one opens, closes or gives way to a modal: each of those starts
    // a new generation. A request for the popup carries the generation it was made in (ctx.popupGeneration); an
    // answer that comes back after the popup changed hands is dropped instead of reopening it, closing the new
    // one or writing into it. Popups that are only ever modal never change the generation.
    let generation = 0;
    const anchored = dialog => !!dialog?.open && dialog.dataset.popupKind === 'anchored';
    const place = dialog => {
        if (!anchor || !dialog) return;
        dialog.style.left = `${Math.max(8, Math.min(anchor.x, innerWidth - dialog.offsetWidth - 8))}px`;
        dialog.style.top = `${Math.max(8, Math.min(anchor.y + 8, innerHeight - dialog.offsetHeight - 8))}px`;
    };
    // An anchored popup that grows (more lines typed, an error line shown) is put back inside the window.
    const grown = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { const dialog = document.getElementById('app-popup'); if (anchored(dialog)) place(dialog); }) : null;
    const stale = ctx => { const made = ctx?.popupGeneration; return made !== undefined && made !== generation; };
    const intoPopup = ctx => { let target = ctx?.target; if (typeof target === 'string') target = document.querySelector(target); return target?.id === 'app-popup-body'; };
    document.addEventListener('htmx:before:swap', event => {
        const ctx = event.detail?.ctx;
        if (!intoPopup(ctx)) return;
        if (stale(ctx)) { event.preventDefault(); return; }
        // The background check for a secret prompt found none: that must not empty an anchored popup someone is typing in.
        if (ctx.secureCheck && !String(ctx.text ?? '').trim() && anchored(document.getElementById('app-popup'))) event.preventDefault();
    }, true);

    const present = (dialog, kind = '') => {
        const shell = dialog?.firstElementChild;
        const body = document.getElementById('app-popup-body');
        const file = kind === 'file-preview';
        if (dialog) {
            dialog.style.width = file ? 'min(90rem, calc(100vw - 2rem))' : '';
            dialog.style.height = file ? '97vh' : '';
            dialog.style.maxHeight = file ? '97vh' : '';
        }
        if (shell) {
            shell.style.height = file ? '100%' : '';
            shell.style.maxHeight = file ? '100%' : '';
        }
        if (body) body.className = file
            ? 'app-popup-body min-h-0 flex-1 overflow-hidden bg-base-200 p-0'
            : 'app-popup-body min-h-0 flex-1 overflow-auto bg-base-200/60 p-5 text-xs text-muted';
        place(dialog);
    };

    window.hyperPopup = {
        /** The current generation: pass it as `popupGeneration` in the context of a request made for an anchored popup. */
        generation: () => generation,
        /** True when a request context was made for a popup that has since been closed or replaced. */
        stale,
        // `at` ({ x, y } in page coordinates) with kind "anchored" opens the popup beside that point.
        open(title = '', kind = '', at = null) {
            const dialog = document.getElementById('app-popup');
            const heading = document.getElementById('app-popup-title');
            const active = document.activeElement;
            if (!dialog?.contains(active) && active && active !== document.body) returnFocus = active;
            const point = at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: at.x, y: at.y } : null;
            if (anchored(dialog) && !point && (kind === '' || kind === 'rpc' || kind === 'anchored')) {
                // What an anchored popup loads next (its content, its form's answer) stays where it is.
                kind = 'anchored';
            } else if (kind === 'anchored' && point) {
                // A page in a frame asks for these: it never takes the place of a modal that is open (a secret prompt, a form).
                if (dialog?.open && !anchored(dialog)) return false;
                anchor = point;
                generation++;
                if (dialog?.open) dialog.close();
            } else {
                // An ordinary popup: modal, in the middle. One that was anchored lets go of its point first.
                if (kind === 'anchored') kind = '';
                if (anchored(dialog)) { dialog.close(); delete dialog.dataset.popupKind; dialog.style.left = ''; dialog.style.top = ''; generation++; }
                anchor = null;
            }
            if (heading) heading.textContent = title;
            if (dialog && kind) dialog.dataset.popupKind = kind;
            if (dialog && !dialog.open) { if (kind === 'anchored') dialog.show(); else dialog.showModal(); }
            if (dialog && grown) { grown.disconnect(); if (kind === 'anchored') grown.observe(dialog); }
            present(dialog, kind);
            return true;
        },
        // `keepFocus` leaves the focus where the person just put it (a click outside an anchored popup).
        close(keepFocus = false) {
            const dialog = document.getElementById('app-popup');
            if (dialog?.dataset.popupKind === 'anchored') generation++;
            if (dialog?.open) dialog.close();
            if (dialog) { delete dialog.dataset.popupKind; dialog.style.left = ''; dialog.style.top = ''; }
            anchor = null;
            grown?.disconnect();
            const focusTarget = returnFocus?.isConnected ? returnFocus : document.getElementById('input');
            present(dialog, '');
            returnFocus = null;
            if (!keepFocus) focusTarget?.focus();
        },
        content(html, title = '', kind = '') {
            const body = document.getElementById('app-popup-body');
            if (body) body.innerHTML = html;
            this.open(title, kind);
        },

        // Returns false when the popup was not opened (an anchored one asked for while a modal is open).
        loading(title = '', kind = '', at = null) {
            if (this.open(title, kind, at) === false) return false;
            const body = document.getElementById('app-popup-body');
            if (body) body.innerHTML = '<div class="text-sm text-faint">loading…</div>';
            return true;
        },
    };

    // Server fragments can ask to open the permanent host without shipping
    // scripts or creating/removing overlays.
    document.addEventListener('htmx:after:swap', event => {
        // HX-Retarget leaves ctx.target as a selector string; resolve it so a server can retarget into the popup.
        let body = event.detail?.ctx?.target;
        if (typeof body === 'string') body = document.querySelector(body);
        if (body?.id !== 'app-popup-body') return;
        const content = body.querySelector('[data-popup-content], [data-secure-input]');
        if (content) {
            window.hyperPopup.open(content.dataset.popupTitle || 'Details', content.dataset.popupKind || '');
            // Optional rich header: <template data-popup-head> inside the content replaces the plain title text
            // (server HTML, already escaped; e.g. a face + name + task title). Plain data-popup-title stays the fallback.
            const head = content.querySelector('template[data-popup-head]');
            const heading = document.getElementById('app-popup-title');
            if (head && heading) heading.replaceChildren(head.content.cloneNode(true));
            content.querySelector('[autofocus], input, textarea, select')?.focus();
            return;
        }
        const dialog = document.getElementById('app-popup');
        if (!body.innerHTML.trim() && dialog?.dataset.popupKind) window.hyperPopup.close();
    });


    // Secure-input events belong to the popup subsystem. control.js only owns
    // generic runtime UI actions and must not duplicate this lifecycle.
    // The prompt lives on the server (secureInput.current), so after a gap the tab simply asks again:
    // a prompt opened while the tab was away still shows up.
    const refreshSecureInput = () => document.body.dispatchEvent(new Event('secure-input-refresh'));
    window.hyperLive.subscribe({ name: 'secure-input', types: ['secure-input.prompt', 'secure-input.prompt.closed'], onEvent: refreshSecureInput, resync: refreshSecureInput });

    // Escape is cancellation for a secure prompt, not merely visual closure.
    document.getElementById('app-popup')?.addEventListener('cancel', event => {
        const dialog = event.currentTarget;
        if (dialog?.dataset.popupKind !== 'secure-input') return;
        event.preventDefault();
        document.querySelector('#app-popup-body [data-secure-cancel]')?.click();
    });


    // An anchored popup is not modal, so the browser does not close it for us: Escape closes it and gives the
    // focus back; a press anywhere else — on the page, or inside a frame (the window then loses focus to it) —
    // closes it and leaves the focus where the person put it.
    document.addEventListener('keydown', event => {
        const dialog = document.getElementById('app-popup');
        if (event.key !== 'Escape' || event.isComposing || !anchored(dialog)) return;
        event.preventDefault(); event.stopPropagation();
        window.hyperPopup.close();
    }, true);
    document.addEventListener('pointerdown', event => {
        const dialog = document.getElementById('app-popup');
        if (anchored(dialog) && !dialog.contains(event.target)) window.hyperPopup.close(true);
    }, true);
    // Checked at the blur itself and never later: a delayed second look would close a popup that the frame asked
    // for right after taking the focus (a right-click, or Enter after Esc gave the focus back to the frame) — the
    // timer and the frame's request race, and in a background tab timers run a second late. A press inside a
    // frame that already has the focus is reported by the frame itself (canvas.js, message "press").
    window.addEventListener('blur', () => {
        const dialog = document.getElementById('app-popup');
        if (anchored(dialog) && document.activeElement instanceof HTMLIFrameElement) window.hyperPopup.close(true);
    });
    window.addEventListener('resize', () => place(document.getElementById('app-popup')));

    document.getElementById('app-popup-close')?.addEventListener('click', () => {
        const dialog = document.getElementById('app-popup');
        if (dialog?.dataset.popupKind === 'secure-input') {
            document.querySelector('#app-popup-body [data-secure-cancel]')?.click();
            return;
        }
        window.hyperPopup.close();
    });

})();
