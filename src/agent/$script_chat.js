// One disposable controller per #chat-panel. HTMX owns markup; this controller
// owns only local interaction (scroll anchoring, composer keys and lazy tools).
(() => {
    if (window.__hyperChatControllerInstalled) return;
    window.__hyperChatControllerInstalled = true;

    const STICKY_BOTTOM_PX = 48;
    const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const SELECTION_NOISE = 'button, [role="button"], .sr-only, i.ph, svg, input, select, textarea, form, [data-no-copy], .w-menu';
    const supportsPopover = () => Object.hasOwn(HTMLElement.prototype, 'popover') && typeof HTMLElement.prototype.showPopover === 'function';
    const formatQuote = (text, messageId) => {
        const cleaned = String(text ?? '').replace(/\r\n?/g, '\n').trim();
        if (!cleaned) return '';
        const lines = cleaned.split('\n').map(line => (line.length > 0 ? '> ' + line : '>'));
        const ref = typeof messageId === 'string' && /^m-\d+$/.test(messageId) ? messageId : '';
        if (ref) lines.push(`> — [#${ref}](#${ref})`);
        return lines.join('\n') + '\n\n';
    };
    let current = null;

    class ChatController {
        constructor(panel) {
            this.panel = panel;
            this.messages = panel.querySelector('#messages');
            this.form = panel.querySelector('#form');
            this.input = panel.querySelector('#input');
            this.agentId = this.messages?.dataset.agentId || panel.dataset.agentId || '';
            this.fileInput = panel.querySelector('#files');
            this.attachButton = panel.querySelector('[data-attach-button]');
            this.attachmentTray = panel.querySelector('[data-attachments]');
            this.inheritedCount = Number(this.messages?.dataset.inheritedCount || 0);
            this.abort = new AbortController();
            this.shouldStick = true;
            this.historyAnchor = null;
            this.historyAnchorTop = null;
            this.loadingOlder = false;
            this.ownSwaps = new WeakSet();
            this.submitting = false;
            this.lastAssistant = this.latestAssistant();
            this.selectionPill = null;
            this.selectionSnapshot = null;
            this.selectingInMessages = false;
            this.selectionRaf = 0;
            this.openingSide = false;
        }

        // The composer grows with what is typed (up to 40vh, then scrolls). CSS field-sizing does it where
        // supported; elsewhere set the height from the content.
        fit() {
            if (!this.input || CSS.supports?.('field-sizing', 'content')) return;
            this.input.style.height = 'auto';
            this.input.style.height = this.input.scrollHeight + 'px';
        }

        mount() {
            if (!this.messages || !this.form || !this.input) return false;
            const { signal } = this.abort;
            this.messages.addEventListener('scroll', () => {
                // Once the reader leaves the live edge, background swaps must
                // never reclaim the scroll position. Only an explicit send can
                // opt back into automatic positioning.
                if (!this.isNearBottom()) this.shouldStick = false;
                if (this.messages.scrollTop < 80) this.loadOlder();
                this.hideSelectionPill();
            }, { passive: true, signal });
            this.messages.addEventListener('mousedown', event => {
                if (event.button === 0 && event.target instanceof Element && !event.target.closest('button, a, input, select, textarea, summary, [role="button"], [data-no-copy]')) {
                    this.selectingInMessages = true;
                    this.hideSelectionPill();
                }
            }, { signal });
            document.addEventListener('mousedown', event => {
                if (this.selectionPill && event.target instanceof Node && !this.selectionPill.contains(event.target) && !this.messages.contains(event.target)) {
                    this.hideSelectionPill();
                }
            }, { signal });
            const finishMessageSelection = () => {
                if (!this.selectingInMessages) return;
                this.selectingInMessages = false;
                this.scheduleSelectionSync();
            };
            document.addEventListener('mouseup', finishMessageSelection, { signal });
            document.addEventListener('dragstart', finishMessageSelection, { signal });
            document.addEventListener('dragend', finishMessageSelection, { signal });
            window.addEventListener('blur', finishMessageSelection, { signal });
            document.addEventListener('keyup', event => {
                if (event.shiftKey || event.key?.startsWith('Arrow')) this.scheduleSelectionSync();
            }, { signal });
            document.addEventListener('selectionchange', () => {
                if (!this.selectingInMessages) this.scheduleSelectionSync();
            }, { signal });
            document.addEventListener('keydown', event => {
                if (event.key === 'Escape' && this.isSelectionPillOpen()) {
                    event.preventDefault();
                    event.stopPropagation();
                    this.hideSelectionPill();
                }
            }, { signal, capture: true });
            window.addEventListener('resize', () => this.hideSelectionPill(), { passive: true, signal });
            // @mentions: typing @ suggests people; "/" at the very start of the message suggests skills.
            // The list owns arrows/Enter/Tab/Esc while open.
            this.input.addEventListener('input', () => { this.mentionUpdate(); this.fit(); }, { signal });
            this.input.addEventListener('blur', () => setTimeout(() => this.mentionClose(), 150), { signal });
            this.input.addEventListener('keydown', (event) => {
                if (event.isComposing || event.key === 'Process') return;
                if (this.mentionKey(event)) return;
                if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    if (!this.input.value.trim() && !this.fileInput?.files?.length) return;
                    this.form.requestSubmit();
                }
            }, { signal });
            // Copying a piece of the chat copies what was said, not the controls
            // around it: message buttons (Delete message, Delete from here…),
            // their screen-reader labels, icons and tool chips stay out.
            this.messages.addEventListener('copy', event => this.copyClean(event), { signal });
            this.attachButton?.addEventListener('click', () => this.fileInput?.click(), { signal });
            this.fileInput?.addEventListener('change', () => this.renderAttachments(), { signal });
            this.input.addEventListener('paste', event => {
                const files = window.hyperFiles.fromPaste(event);
                if (!files.length) return;
                event.preventDefault();
                const text = event.clipboardData?.getData('text/plain') || '';
                if (text) this.insertText(text);
                this.addFiles(files);
            }, { signal });
            this.form.addEventListener('dragover', event => { event.preventDefault(); this.form.setAttribute('data-drop', ''); }, { signal });
            this.form.addEventListener('dragleave', event => { if (!this.form.contains(event.relatedTarget)) this.form.removeAttribute('data-drop'); }, { signal });
            this.form.addEventListener('drop', event => { event.preventDefault(); this.form.removeAttribute('data-drop'); this.addFiles([...(event.dataTransfer?.files || [])]); }, { signal });
            // One send at a time. Capture phase on the document runs before htmx's own submit listener on the form:
            // htmx collects the form data at once, so the idempotency key must be set here, and a second Enter while
            // the first request is in flight must be stopped before htmx sees it (htmx would queue it, not drop it).
            document.addEventListener('submit', event => {
                if (event.target !== this.form) return;
                const stopIt = () => { event.preventDefault(); event.stopImmediatePropagation(); };
                if (!this.input.value.trim() && !this.fileInput?.files?.length) return stopIt();
                if (this.submitting) return stopIt();
                this.submitting = true;
                // Safety net: a request that never reports back must not lock the box for good.
                clearTimeout(this.submitTimer);
                this.submitTimer = setTimeout(() => { this.submitting = false; }, 30000);
                const requestId = this.form.elements.requestId;
                if (requestId && !requestId.value) requestId.value = crypto.randomUUID();
                this.shouldStick = true;
            }, { signal, capture: true });
            this.form.addEventListener('htmx:after:request', event => {
                const ctx = event.detail?.ctx;
                if (ctx?.sourceElement !== this.form) return;
                this.submitting = false; clearTimeout(this.submitTimer);
                if (!(ctx?.response?.status < 400)) return;
                const requestId = this.form.elements.requestId;
                if (requestId) requestId.value = '';
                // Sent: empty the field and the picked files (w.composer has no inline handler for it).
                this.input.value = '';
                if (this.fileInput) this.fileInput.value = '';
                this.input.focus();
                this.shouldStick = true;
                this.scrollBottom();
                this.renderAttachments();
                this.fit();
                requestAnimationFrame(() => { if (this.alive() && this.shouldStick) this.scrollBottom(); });
            }, { signal });
            this.hintKeys();
            this.addInheritedNote();
            document.body.dataset.agentId = this.agentId;
            requestAnimationFrame(() => {
                if (!this.alive()) return;
                const prefill = this.messages.dataset.sidePrefill;
                if (prefill && !this.input.value.trim()) {
                    this.input.value = prefill;
                    this.input.setSelectionRange?.(prefill.length, prefill.length);
                    this.input.dispatchEvent(new Event('input', { bubbles: true }));
                    this.fit();
                }
                if (this.jumpToHash()) return;
                this.scrollBottom();
                this.shouldStick = this.isNearBottom();
                // Entering a chat puts the caret in the message box — a folded chat too: its circle opens into the
                // field at once (canvas.js), so the person types without a click or a key.
                this.input.focus();
            });
            return true;
        }


        async mentionPeople() {
            if (!this.peoplePromise) this.peoplePromise = fetch('/mentions/people', { cache: 'no-store' }).then(r => r.ok ? r.json() : []).catch(() => []);
            return this.peoplePromise;
        }

        // The @word being typed right before the caret, or null.
        mentionQuery() {
            const caret = this.input.selectionStart;
            if (caret !== this.input.selectionEnd) return null;
            const m = /(^|[^\w@.\/-])@([a-z0-9.-]{0,64})$/i.exec(this.input.value.slice(0, caret));
            return m ? { start: caret - m[2].length - 1, query: m[2].toLowerCase() } : null;
        }

        // Skills the person can start in this chat (GET /skills/commands), read once per page.
        async skillCommands() {
            if (!this.skillsPromise) this.skillsPromise = fetch('/skills/commands?agent=' + encodeURIComponent(this.agentId), { cache: 'no-store' }).then(r => r.ok ? r.json() : []).catch(() => []);
            return this.skillsPromise;
        }

        // "/name" being typed as the whole message so far, or null. A path like /usr/bin is not one.
        slashQuery() {
            const caret = this.input.selectionStart;
            if (caret !== this.input.selectionEnd) return null;
            const m = /^\/([a-z0-9:-]{0,80})$/i.exec(this.input.value.slice(0, caret));
            return m ? { start: 0, query: m[1].toLowerCase() } : null;
        }

        async slashUpdate(slash) {
            const builtins = [
                { name: 'side', hint: '<question>', description: 'Ask a side question in a hidden canvas tab' },
                { name: 'btw', hint: '<question>', description: 'Alias for /side — ask without polluting this chat' },
            ];
            const skills = [...builtins, ...(await this.skillCommands())];
            if (this.slashQuery()?.query !== slash.query) return;
            const q = slash.query;
            // A description matches only from three letters on: one letter is in every description.
            const rank = s => s.name.startsWith(q) ? 0 : s.name.includes(q) ? 1 : q.length >= 3 && (s.description || '').toLowerCase().includes(q) ? 2 : 3;
            const list = skills.map(s => ({ s, r: q ? rank(s) : 0 })).filter(x => x.r < 3).sort((a, b) => a.r - b.r || a.s.name.localeCompare(b.s.name)).slice(0, 8)
                .map(({ s }) => ({ id: s.name, name: '/' + s.name + (s.hint ? ' ' + s.hint : ''), detail: s.description || s.pack, insert: '/' + s.name + ' ', skill: true }));
            if (!list.length) return this.mentionClose();
            this.mention = { start: 0, list, sel: Math.min(this.mention?.sel ?? 0, list.length - 1), label: 'Start a skill' };
            this.mentionRender();
        }

        async mentionUpdate() {
            const slash = this.slashQuery();
            if (slash) return this.slashUpdate(slash);
            const at = this.mentionQuery();
            if (!at) return this.mentionClose();
            const people = await this.mentionPeople();
            if (this.mentionQuery()?.start !== at.start) return;
            const q = at.query;
            const words = p => [p.id, p.name, p.email || ''].join(' ').toLowerCase();
            const list = people
                .filter(p => !q || words(p).split(/[\s@.-]+/).some(w => w.startsWith(q)) || p.id.startsWith(q))
                .slice(0, 8);
            if (!list.length) return this.mentionClose();
            this.mention = { start: at.start, list, sel: Math.min(this.mention?.sel ?? 0, list.length - 1) };
            this.mentionRender();
        }

        mentionRender() {
            let box = this.mentionBox;
            if (!box) {
                box = this.mentionBox = document.createElement('div');
                box.setAttribute('role', 'listbox');
                box.dataset.mentionList = '';
                box.className = 'absolute bottom-full left-0 z-30 mb-2 w-72 max-w-full overflow-hidden rounded-xl border border-ui-border bg-base-100 p-1 text-base-content shadow-xl';
                box.addEventListener('mousedown', event => {
                    const row = event.target.closest('[data-mention-id]');
                    if (!row) return;
                    event.preventDefault();
                    this.mentionPick(row.dataset.mentionId);
                });
                (this.input.parentElement || this.form).append(box);
            }
            box.setAttribute('aria-label', this.mention.label || 'Mention someone');
            const esc = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
            box.innerHTML = this.mention.list.map((p, i) => {
                if (p.skill) return `<div role="option" aria-selected="${i === this.mention.sel}" data-mention-id="${esc(p.id)}" class="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 ${i === this.mention.sel ? 'bg-base-200' : 'hover:bg-base-200/60'}"><i class="ph ph-book-open-text shrink-0 text-muted" aria-hidden="true"></i><span class="min-w-0 flex-1"><span class="block truncate text-xs font-medium">${esc(p.name)}</span><span class="block truncate text-3xs text-faint">${esc(p.detail)}</span></span></div>`;
                const face = p.picture
                    ? `<img src="${esc(p.picture)}" alt="" class="size-6 shrink-0 rounded-full object-cover" referrerpolicy="no-referrer">`
                    : `<span class="flex size-6 shrink-0 items-center justify-center rounded-full bg-base-300 text-3xs font-semibold">${esc((p.name || p.id).slice(0, 1).toUpperCase())}</span>`;
                return `<div role="option" aria-selected="${i === this.mention.sel}" data-mention-id="${esc(p.id)}" class="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 ${i === this.mention.sel ? 'bg-base-200' : 'hover:bg-base-200/60'}">${face}<span class="min-w-0 flex-1"><span class="block truncate text-xs font-medium">${esc(p.name)}</span><span class="block truncate text-3xs text-faint">@${esc(p.id)}${p.email ? ' · ' + esc(p.email) : ''}</span></span></div>`;
            }).join('');
            box.hidden = false;
        }

        mentionKey(event) {
            if (!this.mention || !this.mentionBox || this.mentionBox.hidden) return false;
            const n = this.mention.list.length;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                this.mention.sel = (this.mention.sel + (event.key === 'ArrowDown' ? 1 : -1) + n) % n;
                this.mentionRender();
                return true;
            }
            if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
                event.preventDefault();
                this.mentionPick(this.mention.list[this.mention.sel].id);
                return true;
            }
            if (event.key === 'Escape') {
                event.preventDefault();
                this.mentionClose();
                return true;
            }
            return false;
        }

        mentionPick(id) {
            if (!this.mention) return;
            const start = this.mention.start, end = this.input.selectionStart;
            const picked = this.mention.list.find(p => p.id === id);
            this.input.setRangeText(picked?.insert || '@' + id + ' ', start, end, 'end');
            this.mentionClose();
            this.input.focus();
            this.input.dispatchEvent(new Event('input', { bubbles: true }));
        }

        mentionClose() {
            this.mention = null;
            if (this.mentionBox) this.mentionBox.hidden = true;
        }

        insertText(text) {
            const start = this.input.selectionStart, end = this.input.selectionEnd;
            this.input.setRangeText(text, start, end, 'end');
            this.input.dispatchEvent(new Event('input', { bubbles: true }));
        }

        // chat.toTask (⌘Enter): what is in the message box — the text and the picked files — becomes a task at the
        // end of the plan's to-do list instead of a message to the agent. Sent to the list's own upload address.
        async toTask() {
            const text = this.input.value.trim();
            const files = [...(this.fileInput?.files || [])];
            if ((!text && !files.length) || this.tasking) return;
            this.tasking = true;
            const form = new FormData();
            form.set('text', text);
            for (const file of files) form.append('files', file);
            let res = null;
            try { res = await fetch('/agent/' + encodeURIComponent(this.agentId) + '/plan/attach', { method: 'POST', headers: window.hyperRpcCsrfHeaders?.() || {}, body: form }); } catch {}
            this.tasking = false;
            if (!res?.ok) {
                // Nothing is lost: the text and the files stay in the box.
                let message = 'Could not add to the plan';
                try { message = (await res.json()).error || message; } catch {}
                window.toast?.({ level: 'error', message });
                return;
            }
            window.toast?.({ level: 'info', message: 'Added to the plan' });
            if (!this.alive()) return;
            // Taken: empty the box as a send does — unless the person has already typed something else there.
            if (this.input.value.trim() === text) {
                this.input.value = '';
                // The draft keeper and the box's own height follow the field's input event.
                this.input.dispatchEvent(new Event('input', { bubbles: true }));
            }
            if (this.fileInput && files.length) { this.fileInput.value = ''; this.renderAttachments(); }
            this.input.focus();
        }

        // The Send button says what the other key does (the keymap may have moved it).
        hintKeys() {
            const key = window.hyperKeys?.label('chat.toTask');
            const send = this.form?.querySelector('button.w-send[type="submit"]');
            if (key && send) send.title = `Send · Enter — ${key} adds it to the plan instead`;
        }

        addFiles(files) {
            if (!this.fileInput || !files.length) return;
            const dt = new DataTransfer();
            for (const file of [...(this.fileInput.files || []), ...files].slice(0, 10)) dt.items.add(file);
            this.fileInput.files = dt.files;
            this.renderAttachments();
        }

        removeFile(index) {
            const dt = new DataTransfer();
            [...(this.fileInput?.files || [])].forEach((file, i) => { if (i !== index) dt.items.add(file); });
            this.fileInput.files = dt.files;
            this.renderAttachments();
        }

        renderAttachments() {
            if (!this.attachmentTray || !this.fileInput) return;
            const files = [...(this.fileInput.files || [])];
            this.attachmentTray.replaceChildren();
            // The chip itself is shared with the to-do list (w/files.js).
            files.forEach((file, index) => this.attachmentTray.append(window.hyperFiles.chip(file, () => this.removeFile(index))));
        }
        alive() { return current === this && this.panel.isConnected && !this.abort.signal.aborted; }
        isNearBottom() { return this.messages.scrollHeight - this.messages.scrollTop - this.messages.clientHeight <= STICKY_BOTTOM_PX; }
        scrollBottom() { this.messages.scrollTop = this.messages.scrollHeight; }

        latestAssistant() {
            const items = this.messages.querySelectorAll('.w-msg[data-role="agent"]');
            return items[items.length - 1] || null;
        }

        scrollAssistantTop(element) {
            const messagesTop = this.messages.getBoundingClientRect().top;
            const elementTop = element.getBoundingClientRect().top;
            this.messages.scrollTop += elementTop - messagesTop - 12;
        }
        addInheritedNote() {
            if (this.inheritedCount <= 0 || this.messages.querySelector('[data-inherited]')) return;
            const note = document.createElement('div');
            note.className = 'bg-base-200 text-subtle italic rounded-lg px-4 py-3';
            note.dataset.inherited = '1';
            note.textContent = `inherited context: ${this.inheritedCount} msgs`;
            this.messages.prepend(note);
        }

        // /agent/<id>#m-<idx> (a mention link) opens the chat at that message: older pages are loaded
        // until it is in the DOM, then it is scrolled to the middle and flashed.
        jumpToHash() {
            const m = /^#m-(\d+)$/.exec(location.hash);
            if (!m) { this.jumpTarget = null; return false; }
            const el = this.messages.querySelector('#m-' + m[1]);
            if (el) {
                this.jumpTarget = null;
                this.shouldStick = false;
                el.scrollIntoView({ block: 'center' });
                el.classList.add('ring-2', 'ring-primary/60', 'rounded-2xl');
                setTimeout(() => el.classList.remove('ring-2', 'ring-primary/60', 'rounded-2xl'), 2500);
                history.replaceState(history.state, '', location.pathname + location.search);
                return true;
            }
            const head = this.messages.querySelector('#msg-head');
            if (!head) {
                // The whole history is loaded and the message is not in it (deleted, folded, a stale link):
                // land at the end of the chat instead of leaving it scrolled to the first page.
                const wasJumping = this.jumpTarget != null;
                this.jumpTarget = null;
                history.replaceState(history.state, '', location.pathname + location.search);
                if (wasJumping) { this.shouldStick = true; this.scrollBottom(); }
                return false;
            }
            this.jumpTarget = m[1];
            this.shouldStick = false;
            this.loadingOlder = true;
            htmx.trigger(head, 'load-older');
            return true;
        }

        loadOlder() {
            const head = this.messages.querySelector('#msg-head');
            if (!head || this.loadingOlder) return;
            this.loadingOlder = true;
            this.historyAnchor = head.nextElementSibling;
            this.historyAnchorTop = this.historyAnchor?.getBoundingClientRect().top ?? null;
            htmx.trigger(head, 'load-older');
        }

        beforeSwap(event) {
            const target = event.detail?.ctx?.target;
            const source = event.detail?.ctx?.sourceElement;
            // Ignore late HTMX responses from a chat that has already been
            // replaced by navigation to another agent.
            if (!(target && (target === this.messages || this.panel.contains(target)))
                && !(source && this.panel.contains(source))) return;
            if (target) this.ownSwaps.add(target);
            // Do not infer consent to autoscroll from geometry here: a live
            // fragment can update while the reader happens to be near the end.
            if (target?.id === 'msg-head' && this.messages.contains(target)) {
                this.historyAnchor = target.nextElementSibling;
                this.historyAnchorTop = this.historyAnchor?.getBoundingClientRect().top ?? null;
                this.loadingOlder = true;
            }
        }

        afterSwap(event) {
            if (!this.alive()) return;
            const target = event.detail?.ctx?.target;
            const source = event.detail?.ctx?.sourceElement;
            const belongsHere = (target && (this.ownSwaps.has(target) || target === this.messages || this.panel.contains(target)))
                || (source && this.panel.contains(source));
            if (!belongsHere) return;
            const latestAssistant = this.latestAssistant();
            const hasNewAssistant = latestAssistant && latestAssistant !== this.lastAssistant;
            if (hasNewAssistant && this.shouldStick) {
                this.lastAssistant = latestAssistant;
                this.scrollAssistantTop(latestAssistant);
                this.shouldStick = false;
            } else {
                if (hasNewAssistant) this.lastAssistant = latestAssistant;
                if ((target === this.messages || target?.id === 'msg-tail') && this.shouldStick) this.scrollBottom();
            }
            if (target?.id === 'msg-head') {
                if (this.historyAnchor?.isConnected && this.historyAnchorTop != null) {
                    const drift = this.historyAnchor.getBoundingClientRect().top - this.historyAnchorTop;
                    if (Math.abs(drift) > 0.5) this.messages.scrollTop += drift;
                }
                this.historyAnchor = null;
                this.historyAnchorTop = null;
                this.loadingOlder = false;
                if (this.jumpTarget) this.jumpToHash();
            }
        }

        extractSelectionText(range) {
            if (range.startContainer === range.endContainer && range.startContainer.nodeType === Node.TEXT_NODE) {
                return range.toString().replace(/\n{3,}/g, '\n\n').trim();
            }
            const holder = document.createElement('div');
            holder.append(range.cloneContents());
            holder.querySelectorAll(SELECTION_NOISE).forEach(el => el.remove());
            if (!holder.textContent?.trim()) return '';
            holder.style.cssText = 'position:fixed;left:-99999px;top:0;white-space:pre-wrap';
            document.body.append(holder);
            const text = holder.innerText.replace(/\n{3,}/g, '\n\n').trim();
            holder.remove();
            return text;
        }

        getSelectedMessage() {
            const sel = window.getSelection?.();
            if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
            const range = sel.getRangeAt(0);
            const nodeEl = n => (n instanceof Element ? n : n?.parentElement || null);
            const startEl = nodeEl(range.startContainer);
            const endEl = nodeEl(range.endContainer);
            const commonEl = nodeEl(range.commonAncestorContainer);
            if (!startEl || !endEl || !commonEl || !this.messages.contains(commonEl)) return null;
            const startMsg = startEl.closest('.w-msg');
            const endMsg = endEl.closest('.w-msg');
            const inMsg = !!(startMsg || endMsg || [...this.messages.querySelectorAll('.w-msg')].some(el => {
                try { return range.intersectsNode(el); } catch { return false; }
            }));
            if (!inMsg) return null;
            const chrome = '[data-no-copy], button, [role="button"], .w-menu';
            const startChrome = startEl.closest(chrome);
            if (startChrome && startChrome === endEl.closest(chrome)) return null;
            const text = this.extractSelectionText(range);
            if (!text) return null;
            const singleMsg = startMsg && endMsg && startMsg === endMsg
                ? startMsg
                : (startMsg && !endMsg ? startMsg : (!startMsg && endMsg ? endMsg : null));
            const messageId = singleMsg && /^m-\d+$/.test(singleMsg.id) ? singleMsg.id : '';
            return { text, messageId, range };
        }

        ensureSelectionPill() {
            if (this.selectionPill?.isConnected) return this.selectionPill;
            const pill = document.createElement('div');
            pill.className = 'w-selection-pill';
            pill.setAttribute('popover', 'manual');
            pill.setAttribute('role', 'group');
            pill.setAttribute('aria-label', 'Selection actions');
            pill.setAttribute('data-selection-pill', '');
            pill.setAttribute('data-no-copy', '');
            const quoteKey = window.hyperKeys?.label('chat.quoteSelection') || (MAC ? '⌘L' : 'Ctrl+L');
            const sideKey = window.hyperKeys?.label('chat.sideQuestion') || (MAC ? '⌘E' : 'Ctrl+E');
            const quoteShortcut = MAC ? 'Meta+L' : 'Control+L';
            const sideShortcut = MAC ? 'Meta+E' : 'Control+E';
            const esc = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
            pill.innerHTML =
                `<button type="button" class="w-selection-pill-btn" data-selection-action="quote" aria-keyshortcuts="${esc(quoteShortcut)}">`
                + `<i class="ph ph-quotes w-icon" data-size="14" aria-hidden="true"></i>`
                + `<span>Quote</span>`
                + `<kbd class="w-selection-pill-kbd">${esc(quoteKey)}</kbd>`
                + `</button>`
                + `<span class="w-selection-pill-sep" aria-hidden="true"></span>`
                + `<button type="button" class="w-selection-pill-btn" data-selection-action="side" aria-keyshortcuts="${esc(sideShortcut)}">`
                + `<i class="ph ph-chats-circle w-icon" data-size="14" aria-hidden="true"></i>`
                + `<span>Side Question</span>`
                + `<kbd class="w-selection-pill-kbd">${esc(sideKey)}</kbd>`
                + `</button>`;
            // Keep the message selection intact on pointer press so click always receives the active selection.
            pill.addEventListener('mousedown', event => event.preventDefault());
            pill.addEventListener('click', event => {
                const btn = event.target instanceof Element ? event.target.closest('[data-selection-action]') : null;
                if (!btn) return;
                event.preventDefault();
                if (btn.dataset.selectionAction === 'quote') this.quoteSelection();
                else if (btn.dataset.selectionAction === 'side') void this.sideQuestion();
            });
            document.body.append(pill);
            this.selectionPill = pill;
            return pill;
        }

        isSelectionPillOpen() {
            const pill = this.selectionPill;
            if (!pill?.isConnected) return false;
            return supportsPopover() ? pill.matches(':popover-open') : pill.hasAttribute('data-open');
        }

        hideSelectionPill() {
            this.selectionSnapshot = null;
            const pill = this.selectionPill;
            if (!pill?.isConnected) return;
            if (supportsPopover()) {
                if (pill.matches(':popover-open')) pill.hidePopover();
            } else {
                pill.removeAttribute('data-open');
            }
        }

        scheduleSelectionSync() {
            cancelAnimationFrame(this.selectionRaf);
            this.selectionRaf = requestAnimationFrame(() => {
                if (this.alive()) this.syncSelectionPill();
            });
        }

        syncSelectionPill() {
            const found = this.getSelectedMessage();
            if (!found) { this.hideSelectionPill(); return; }
            let rect = found.range.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) {
                const first = found.range.getClientRects()[0];
                if (!first) { this.hideSelectionPill(); return; }
                rect = first;
            }
            const hostRect = this.messages.getBoundingClientRect();
            if (rect.bottom < hostRect.top || rect.top > hostRect.bottom) {
                this.hideSelectionPill();
                return;
            }
            this.selectionSnapshot = { text: found.text, messageId: found.messageId };
            const pill = this.ensureSelectionPill();
            pill.style.left = '0px';
            pill.style.top = '0px';
            if (supportsPopover()) {
                if (!pill.matches(':popover-open')) pill.showPopover();
            } else {
                pill.setAttribute('data-open', '');
            }
            const margin = 8;
            const gap = 8;
            const pillW = pill.offsetWidth || 240;
            const pillH = pill.offsetHeight || 34;
            let top = rect.top - pillH - gap;
            let placement = 'above';
            if (top < margin) {
                top = rect.bottom + gap;
                placement = 'below';
            }
            top = Math.max(margin, Math.min(top, window.innerHeight - pillH - margin));
            const left = Math.max(margin, Math.min(rect.left + rect.width / 2 - pillW / 2, window.innerWidth - pillW - margin));
            pill.setAttribute('data-placement', placement);
            pill.style.left = Math.round(left) + 'px';
            pill.style.top = Math.round(top) + 'px';
        }

        quoteSelection() {
            const active = this.getSelectedMessage() || this.selectionSnapshot;
            if (!active?.text) return false;
            const quote = formatQuote(active.text, active.messageId);
            if (!quote) return false;
            const currentVal = this.input.value;
            let nextVal;
            if (!currentVal.trim()) {
                nextVal = quote;
            } else if (currentVal.endsWith('\n\n')) {
                nextVal = currentVal + quote;
            } else if (currentVal.endsWith('\n')) {
                nextVal = currentVal + '\n' + quote;
            } else {
                nextVal = currentVal + '\n\n' + quote;
            }
            window.getSelection?.()?.removeAllRanges();
            this.hideSelectionPill();
            this.input.value = nextVal;
            this.input.focus();
            const end = nextVal.length;
            this.input.setSelectionRange?.(end, end);
            this.input.dispatchEvent(new Event('input', { bubbles: true }));
            this.fit();
            return true;
        }

        async sideQuestion() {
            const active = this.getSelectedMessage() || this.selectionSnapshot;
            if (!active?.text || this.openingSide || !this.agentId) return false;
            this.openingSide = true;
            const { text, messageId } = active;
            window.getSelection?.()?.removeAllRanges();
            this.hideSelectionPill();
            let res = null;
            try {
                res = await fetch('/agent/' + encodeURIComponent(this.agentId) + '/side', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', ...(window.hyperRpcCsrfHeaders?.() || {}) },
                    body: JSON.stringify({ quote: text, ...(messageId ? { messageId } : {}) }),
                });
            } catch {}
            this.openingSide = false;
            if (!res?.ok) {
                let message = 'Could not open side question';
                try { message = (await res.json()).error || message; } catch {}
                window.toast?.({ level: 'error', message });
                return false;
            }
            let data = null;
            try { data = await res.json(); } catch {}
            if (data?.canvasAgentId && data.canvasAgentId !== this.agentId) {
                try { window.parent?.hyperCanvas?.refresh?.(); } catch {}
            } else {
                window.hyperCanvas?.refresh?.();
            }
            return true;
        }

        copyClean(event) {
            const selection = window.getSelection();
            if (!selection || selection.isCollapsed || !event.clipboardData) return;
            const holder = document.createElement('div');
            for (let i = 0; i < selection.rangeCount; i++) holder.append(selection.getRangeAt(i).cloneContents());
            if (!holder.querySelector(SELECTION_NOISE)) return; // nothing to strip: let the browser copy as usual
            holder.querySelectorAll(SELECTION_NOISE).forEach(el => el.remove());
            // innerText needs layout to keep line breaks between blocks.
            holder.style.cssText = 'position:fixed;left:-99999px;top:0;white-space:pre-wrap';
            document.body.append(holder);
            const text = holder.innerText.replace(/\n{3,}/g, '\n\n').trim();
            const html = holder.innerHTML;
            holder.remove();
            event.preventDefault();
            event.clipboardData.setData('text/plain', text);
            event.clipboardData.setData('text/html', html);
        }

        destroy() {
            cancelAnimationFrame(this.selectionRaf);
            this.selectingInMessages = false;
            this.hideSelectionPill();
            this.selectionPill?.remove();
            this.selectionPill = null;
            this.mentionBox?.remove();
            this.abort.abort();
        }
    }

    function mount() {
        const panel = document.getElementById('chat-panel');
        if (!panel) return;
        if (current?.panel === panel) return;
        current?.destroy();
        const next = new ChatController(panel);
        current = next;
        if (!next.mount()) { next.destroy(); current = null; }
    }

    document.addEventListener('htmx:before:cleanup', event => {
        const target = event.target;
        if (current && (target === current.panel || target?.contains?.(current.panel))) {
            current.destroy();
            current = null;
        }
    });
    document.addEventListener('htmx:before:swap', event => current?.beforeSwap(event));
    document.addEventListener('htmx:after:swap', event => {
        current?.afterSwap(event);
        mount();
        // The Send button comes back from the server without its hint when a run ends.
        current?.hintKeys();
    });
    // The message box's own key: only while the caret is in it with something to add, and the @mention list is closed.
    (window.hyperCommands ??= {})['chat.toTask'] = {
        title: 'Add what is in the message box to the plan',
        group: 'chat',
        run: () => void current?.toTask(),
        when: () => !!current && document.activeElement === current.input && !current.mention
            && (!!current.input.value.trim() || !!current.fileInput?.files?.length),
    };
    (window.hyperKeyScopes ??= {}).selection = () => !!current?.isSelectionPillOpen();
    window.hyperCommands['chat.dismissSelection'] = {
        title: 'Dismiss selection actions',
        group: 'chat',
        run: () => current?.hideSelectionPill(),
        when: () => !!current?.isSelectionPillOpen(),
    };
    window.hyperCommands['chat.quoteSelection'] = {
        title: 'Quote selected message text in the composer',
        group: 'chat',
        run: () => current?.quoteSelection(),
        when: () => !!current?.getSelectedMessage(),
    };
    window.hyperCommands['chat.sideQuestion'] = {
        title: 'Open a side question from selected message text',
        group: 'chat',
        run: () => void current?.sideQuestion(),
        when: () => !!current?.getSelectedMessage(),
    };
    mount();

})();
