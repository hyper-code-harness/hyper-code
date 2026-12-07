// The issue form (issues.editor) and the pickers of the issue view: assignee search, label chips, dropped and
// pasted files, Cmd+Enter to save, and moving the canvas tab once the server says the issue is saved.
// Delegated on document once, so a live refresh or a new form needs nothing re-bound.
(() => {
    if (window.__issuesForm) return;
    window.__issuesForm = true;
    // An agent's face anywhere in an issue view jumps to its chat; Cmd/Ctrl or the middle button opens a browser tab.
    // Capture phase: the face often sits inside a card link or a draggable row, which must not react. In a picker
    // (assignee search, @ suggestions) the face only picks.
    const openChat = (event, face) => {
        event.preventDefault();
        event.stopPropagation();
        const url = '/agent/' + encodeURIComponent(face.dataset.agentChat);
        if (event.metaKey || event.ctrlKey || event.button === 1) window.open(url, '_blank', 'noopener');
        else location.assign(url);
    };
    const faceOf = event => {
        const face = event.target.closest?.('[data-agent-chat]');
        return face && !face.closest('.is-opt, .is-ppick-list, [data-option]') ? face : null;
    };
    // On the Issues screen (GET /issues, not a canvas tab) the views' /rpc links stay on the screen: the address of a
    // list, board or issue view becomes /issues?view=…&<params>.
    const toScreen = href => {
        let u;
        try { u = new URL(href, location.href); } catch { return null; }
        const m = u.origin === location.origin && /^\/rpc\/issues\.(gridView|boardView|issueView)$/.exec(u.pathname);
        if (!m) return null;
        let p = {};
        try { const raw = decodeURIComponent(u.search.slice(1)); p = raw ? JSON.parse(raw) : {}; } catch { return null; }
        if (m[1] === 'issueView') p = { open: p.key };
        const out = new URLSearchParams();
        if (m[1] === 'boardView') out.set('view', 'board');
        for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== '') out.set(k, String(v));
        const qs = out.toString();
        return '/issues' + (qs ? '?' + qs : '');
    };
    const onScreen = el => !!el?.closest?.('.is-screen') && !el.closest('[data-canvas-body]');
    document.addEventListener('click', event => {
        if (event.defaultPrevented || event.button !== 0 || event.shiftKey || event.altKey) return;
        const a = event.target.closest?.('a[href]');
        if (!a || !onScreen(a) || a.target === '_blank') return;
        const to = toScreen(a.getAttribute('href'));
        if (!to) return;
        event.preventDefault();
        if (event.metaKey || event.ctrlKey) window.open(to, '_blank', 'noopener'); else location.assign(to);
    });
    document.addEventListener('click', event => { const f = event.button === 0 && faceOf(event); if (f) openChat(event, f); }, true);
    document.addEventListener('auxclick', event => { const f = event.button === 1 && faceOf(event); if (f) openChat(event, f); }, true);
    document.addEventListener('keydown', event => { const f = (event.key === 'Enter' || event.key === ' ') && faceOf(event); if (f) openChat(event, f); }, true);
    const list = picker => picker.querySelector('.is-ppick-list');
    const options = picker => [...list(picker).querySelectorAll('[data-option]')].filter(o => !o.hidden);
    const show = (picker, on) => { list(picker).hidden = !on; if (!on) options(picker).forEach(o => o.classList.remove('is-active')); };
    const chosen = picker => new Set([...picker.querySelectorAll('[data-ref]')].map(c => c.dataset.ref));
    // A picked person leaves the list; what is already a chip is never offered.
    const prune = picker => { const have = chosen(picker); list(picker).querySelectorAll('[data-pick]').forEach(o => { o.hidden = have.has(o.dataset.pick); }); };
    const pick = (picker, option) => {
        if (option.dataset.pick) {
            const input = picker.querySelector('.is-ppick-q');
            input.before(option.querySelector('template').content.cloneNode(true));
            input.value = '';
            input.placeholder = 'Add…';
            prune(picker);
            input.focus();
        } else option.click();   // the issue view: the row posts the assignment itself
        show(picker, false);
    };
    document.addEventListener('htmx:after:swap', e => {
        const picker = e.target.closest?.('[data-ppick]');
        if (!picker) return;   // htmx 4 fires on the element that asked (the input), not on the swapped list
        prune(picker);
        if (picker.contains(document.activeElement)) show(picker, true);
    });
    document.addEventListener('focusin', e => {
        const picker = e.target.closest?.('[data-ppick]');
        if (picker && e.target.matches('.is-ppick-q') && list(picker).children.length) show(picker, true);
    });
    document.addEventListener('pointerdown', e => {
        document.querySelectorAll('[data-ppick]').forEach(p => { if (!p.contains(e.target)) show(p, false); });
    });
    document.addEventListener('mousedown', e => { if (e.target.closest?.('[data-ppick] [data-option]')) e.preventDefault(); });

    const addLabel = (box, text) => {
        const value = text.trim().replace(/,$/, '').trim();
        if (!value || [...box.querySelectorAll('input[name="labels"]')].some(i => i.value === value)) return;
        const chip = box.querySelector('template[data-label-chip]').content.cloneNode(true);
        chip.querySelector('[data-text]').textContent = value;
        chip.querySelector('input').value = value;
        box.querySelector('.is-lpick-q').before(chip);
    };
    // The issue view: the description is text until clicked, then a textarea; leaving it posts the change
    // (hx-trigger="change") and the live refresh draws the text again.
    const editDesc = view => {
        const input = view.nextElementSibling;
        if (!input?.matches('.is-desc-input')) return;
        view.hidden = true; input.hidden = false; input.focus();
    };
    document.addEventListener('click', e => {
        const view = e.target.closest?.('.is-desc[data-desc]');
        if (view && !e.target.closest('a')) editDesc(view);
    });
    document.addEventListener('focusout', e => {
        const input = e.target;
        if (!input.matches?.('.is-desc-input')) return;
        input.hidden = true;
        const view = input.previousElementSibling;
        if (view?.matches('.is-desc[data-desc]')) view.hidden = false;
    });
    document.addEventListener('keydown', e => {
        const t = e.target;
        const form = t.closest?.('form[data-editor]');
        if (t.matches?.('.is-search[data-search-url]') && e.key === 'Enter') {
            e.preventDefault();
            const a = document.createElement('a');
            a.href = t.dataset.searchUrl.replace('__Q__', encodeURIComponent(JSON.stringify(t.value.trim()).slice(1, -1)));
            a.dataset.canvasOpen = 'replace'; a.hidden = true;
            t.after(a); a.click(); a.remove();
            return;
        }
        if (form && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.requestSubmit(); return; }
        const comment = t.closest?.('.is-comment-form');
        if (comment && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); comment.requestSubmit(); return; }
        if (t.matches?.('.is-desc-input') && (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey)))) { e.preventDefault(); t.blur(); return; }
        if (t.matches?.('.is-desc[data-desc]') && e.key === 'Enter') { e.preventDefault(); editDesc(t); return; }
        const picker = t.closest?.('[data-ppick]');
        if (picker && t.matches('.is-ppick-q')) {
            const opts = options(picker), cur = opts.findIndex(o => o.classList.contains('is-active'));
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                show(picker, true);
                opts.forEach(o => o.classList.remove('is-active'));
                const next = opts[(cur + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length];
                next?.classList.add('is-active');
                next?.scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'Enter') {
                e.preventDefault();
                const o = opts[cur] ?? (t.value.trim() ? opts[0] : null);
                if (o) pick(picker, o);
            } else if (e.key === 'Escape' && !list(picker).hidden) { e.preventDefault(); e.stopPropagation(); show(picker, false); }
            else if (e.key === 'Backspace' && !t.value) t.previousElementSibling?.matches('[data-ref]') && t.previousElementSibling.remove();
            return;
        }
        const box = t.closest?.('[data-lpick]');
        if (box && t.matches('.is-lpick-q')) {
            if ((e.key === 'Enter' || e.key === ',') && t.value.trim()) { e.preventDefault(); addLabel(box, t.value); t.value = ''; }
            else if (e.key === 'Enter') e.preventDefault();
            else if (e.key === 'Backspace' && !t.value) t.previousElementSibling?.matches('.is-label') && t.previousElementSibling.remove();
        }
    }, true);
    // A label picked from the suggestions arrives as one input event with the whole value.
    document.addEventListener('input', e => {
        const t = e.target;
        if (t.matches?.('[data-lpick] .is-lpick-q') && e.inputType === 'insertReplacementText' || t.matches?.('[data-lpick] .is-lpick-q') && !e.inputType) {
            addLabel(t.closest('[data-lpick]'), t.value); t.value = '';
        }
    });
    document.addEventListener('click', e => {
        const o = e.target.closest?.('[data-ppick] [data-option]');
        if (o) { e.preventDefault(); pick(o.closest('[data-ppick]'), o); return; }
        const x = e.target.closest?.('[data-unpick]');
        if (x) { e.preventDefault(); const picker = x.closest('[data-ppick]'); x.closest('[data-ref], .is-label')?.remove(); if (picker) prune(picker); return; }
        const rm = e.target.closest?.('.is-file .is-x');
        if (rm) { e.preventDefault(); const f = rm.closest('.is-file'); const box = f.querySelector('input[name="removeFiles"]'); box.checked = !box.checked; f.classList.toggle('is-removed', box.checked); }
    });

    // Files: the drop zone's input holds them; dropping or pasting adds to what is already chosen.
    const addFiles = (zone, files) => {
        const input = zone.querySelector('input[type=file]');
        const dt = new DataTransfer();
        for (const f of input.files) dt.items.add(f);
        for (const f of files) dt.items.add(f);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const named = zone => { const out = zone.querySelector('.is-drop-list'); if (out) out.textContent = [...zone.querySelector('input[type=file]').files].map(f => f.name).join(', '); };
    document.addEventListener('change', e => { const zone = e.target.closest?.('.is-drop'); if (zone && e.target.type === 'file') named(zone); });
    document.addEventListener('dragover', e => { const zone = e.target.closest?.('.is-drop'); if (!zone || !e.dataTransfer?.types.includes('Files')) return; e.preventDefault(); zone.classList.add('is-over'); });
    document.addEventListener('dragleave', e => { e.target.closest?.('.is-drop')?.classList.remove('is-over'); });
    document.addEventListener('drop', e => {
        const zone = e.target.closest?.('.is-drop');
        if (!zone || !e.dataTransfer?.files.length) return;
        e.preventDefault();
        zone.classList.remove('is-over');
        addFiles(zone, e.dataTransfer.files);
    });
    // The issue view: files dropped anywhere on the main column, or pasted into it, upload at once (the attach form
    // posts on change). Only drags that carry files light it up.
    const issueInput = main => main.querySelector('.is-attach input[type=file]');
    const upload = (main, files) => {
        const input = issueInput(main);
        if (!input) return;
        const dt = new DataTransfer();
        for (const f of files) dt.items.add(f);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    document.addEventListener('dragover', e => {
        const main = e.target.closest?.('.is-main[data-drop]');
        if (!main || e.target.closest('.is-drop') || !e.dataTransfer?.types.includes('Files')) return;
        e.preventDefault();
        main.classList.add('is-over');
    });
    document.addEventListener('dragleave', e => {
        const main = e.target.closest?.('.is-main[data-drop]');
        if (main && !main.contains(e.relatedTarget)) main.classList.remove('is-over');
    });
    document.addEventListener('drop', e => {
        const main = e.target.closest?.('.is-main[data-drop]');
        if (!main || e.target.closest('.is-drop') || !e.dataTransfer?.files.length) return;
        e.preventDefault();
        main.classList.remove('is-over');
        upload(main, e.dataTransfer.files);
    });
    document.addEventListener('paste', e => {
        const files = [...(e.clipboardData?.files ?? [])];
        if (!files.length) return;
        const form = e.target.closest?.('form[data-editor]');
        if (form) { e.preventDefault(); addFiles(form.querySelector('.is-drop'), files); return; }
        const main = e.target.closest?.('.is-main[data-drop]');
        if (main) { e.preventDefault(); upload(main, files); }
    });

    // The comment box: `@` opens a popup of people and agents, `#` one of issues (GET data-mention?kind=&q=…);
    // picking one replaces `@query` with `@id`, `#query` with `#KEY-12`. Arrow keys move, Enter/Tab pick, Escape closes.
    const mentionAt = ta => { const m = /(^|\s)([@#])([\w.-]*)$/.exec(ta.value.slice(0, ta.selectionStart)); return m ? { kind: m[2] === '#' ? 'issues' : 'people', q: m[3], start: ta.selectionStart - m[3].length - 1 } : null; };
    const mlist = form => form.querySelector('.is-mention-list');
    const mopts = form => [...mlist(form).querySelectorAll('[data-insert]')];
    const mclose = form => { const l = mlist(form); if (l) { l.hidden = true; l.innerHTML = ''; } };
    let mtimer;
    document.addEventListener('input', e => {
        const ta = e.target, form = ta.closest?.('.is-comment-form[data-mention]');
        if (!form || ta.name !== 'body') return;
        const at = mentionAt(ta);
        clearTimeout(mtimer);
        if (!at) return mclose(form);
        mtimer = setTimeout(() => {
            const url = form.dataset.mention + '&kind=' + at.kind + '&q=' + encodeURIComponent(at.q);
            Promise.resolve(window.htmx.ajax('GET', url, { target: mlist(form), swap: 'innerHTML' })).then(() => {
                const l = mlist(form);
                if (!mentionAt(ta)) return mclose(form);
                l.hidden = !l.children.length;
                mopts(form)[0]?.classList.add('is-active');
            });
        }, 120);
    });
    const minsert = (form, o) => {
        const ta = form.querySelector('textarea[name=body]'), at = mentionAt(ta);
        if (!at) return mclose(form);
        const text = o.dataset.insert + ' ';
        ta.setRangeText(text, at.start, ta.selectionStart, 'end');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        mclose(form);
        ta.focus();
    };
    document.addEventListener('keydown', e => {
        const form = e.target.closest?.('.is-comment-form[data-mention]');
        const l = form && mlist(form);
        if (!l || l.hidden) return;
        const opts = mopts(form), cur = opts.findIndex(o => o.classList.contains('is-active'));
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault(); e.stopPropagation();
            opts.forEach(o => o.classList.remove('is-active'));
            const next = opts[(cur + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length];
            next?.classList.add('is-active'); next?.scrollIntoView({ block: 'nearest' });
        } else if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey) || e.key === 'Tab') {
            const o = opts[cur] ?? opts[0];
            if (o) { e.preventDefault(); e.stopPropagation(); minsert(form, o); }
        } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); mclose(form); }
    }, true);
    document.addEventListener('mousedown', e => {
        const o = e.target.closest?.('.is-mention-list [data-insert]');
        if (o) { e.preventDefault(); minsert(o.closest('.is-comment-form'), o); return; }
        document.querySelectorAll('.is-mention-list:not([hidden])').forEach(l => { if (!l.closest('.is-comment-form').contains(e.target)) mclose(l.closest('.is-comment-form')); });
    });

    // Saved: the server answers with `issues-saved` { href, more }. "Create more" clears the form for the next one;
    // otherwise the canvas tab moves to the issue (a link click, so canvas.js does it) or, as a page, the window.
    document.addEventListener('issues-saved', e => {
        const form = e.target.closest?.('form[data-editor]') ?? e.target;
        const d = e.detail ?? {};
        if (d.more && form?.matches?.('form[data-editor]')) {
            form.querySelector('[name="title"]').value = '';
            form.querySelector('[name="body"]').value = '';
            const zone = form.querySelector('.is-drop');
            if (zone) { zone.querySelector('input[type=file]').value = ''; named(zone); }
            form.querySelector('[name="title"]').focus();
            return;
        }
        if (!d.href) return;
        if (form?.closest?.('[data-canvas-body]')) {
            const a = document.createElement('a');
            a.href = d.href;
            a.setAttribute('data-canvas-open', 'replace');
            a.hidden = true;
            form.append(a);
            a.click();
            a.remove();
        } else location.href = (onScreen(form) && toScreen(d.href)) || d.href;
    });
})();
