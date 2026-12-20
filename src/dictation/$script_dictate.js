// Dictation in the chat box (src/dictation). Hold Enter longer than HOLD_MS, or hold the mic button: the microphone
// records, speech is cut at pauses and every piece is transcribed by the voice server (POST /dictation/stt →
// dictation.transcribe → voice-server/serve.ts; nothing is stored) and appended at the cursor. Releasing stops; the
// text stays in the field and the next Enter sends it. Esc cancels (scope "dictation" in $keymap_default.ts).
// A short Enter is the ordinary send and never touches the microphone.
(() => {
    if (window.__hyperDictateInstalled) return;
    window.__hyperDictateInstalled = true;

    const HOLD_MS = 400; // a firm ordinary Enter lasts up to ~300 ms
    const PROMPT = 'Hyper, agent, git commit, Claude, Postgres, procs, eval, canvas, whisper';
    // Whisper's well-known hallucinations on silence: the whole text must match, a sentence that only contains such
    // a word (e.g. "открой редактор") is kept.
    const JUNK = [
        /^(продолжение следует|спасибо за просмотр|подписывайтесь на канал|thank you for watching|thanks for watching)[.!…]*$/i,
        /^(редактор|корректор) субтитров.*$/i,
        /^субтитры (сделал|создавал|подготовил).*$/i,
        /^[\s.,!?…-]*$/,
        /^[\[(*].*[\])*]$/,
    ];
    const STT_MS = 15000; // one phrase: a hung voice server must not keep the form locked
    const PAUSE_MS = 700, MAX_MS = 25000, MIN_MS = 800, PREROLL_MS = 1500;

    const PRESS_PREROLL_MS = 1500; // audio from just before the press, taken when the microphone is already open
    let cap = null, opening = null, closeTimer = 0; // cap: the open microphone { stream, ctx, src, node, rate, ring }
    let session = null; // the one dictation in progress (recording or still transcribing)

    const isChatInput = el => el && el.id === 'input' && el.closest('form[data-form="chat"]');
    // A microphone that still looks open can be dead: the AudioContext suspended or closed (sleep, another tab, a
    // device switch) or the track muted (another app took the device). Such a cap gives no frames — reopen it.
    const live = () => !!cap && cap.ctx.state === 'running' && cap.stream.getAudioTracks().some(t => t.readyState === 'live' && !t.muted);

    // One capture pipeline for the open microphone. It runs from the moment the mic opens: audio goes to the
    // recording session, or into a short ring when none records, so a session starts with what came just before.
    async function openMic() {
        clearTimeout(closeTimer);
        if (live()) return cap;
        if (cap) closeMic();
        if (opening) return opening;
        opening = (async () => {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
            const ctx = new AudioContext();
            await ctx.resume();
            const src = ctx.createMediaStreamSource(stream);
            const node = ctx.createScriptProcessor(2048, 1, 1);
            const c = { stream, ctx, src, node, rate: ctx.sampleRate, ring: [] };
            node.onaudioprocess = e => feed(c, new Float32Array(e.inputBuffer.getChannelData(0)));
            src.connect(node); node.connect(ctx.destination);
            cap = c;
            return c;
        })().finally(() => { opening = null; });
        return opening;
    }
    function closeMic() {
        clearTimeout(closeTimer);
        const c = cap; cap = null;
        if (!c) return;
        try { c.src.disconnect(); c.node.disconnect(); c.ctx.close(); } catch {}
        c.stream.getTracks().forEach(t => t.stop());
    }
    // Keep the microphone a short while after use so the next hold starts at once, then let it go.
    function releaseLater() {
        clearTimeout(closeTimer);
        if (session && session.recording && !session.stopped) return; // a late warm-up must not close a recording mic
        closeTimer = setTimeout(closeMic, 30_000);
    }
    function feed(c, buf) {
        if (c !== cap) return;
        const s = session;
        if (s && s.recording && !s.stopped && !s.cancelled) { listen(s, buf); return; }
        c.ring.push(buf);
        const keep = Math.ceil(PRESS_PREROLL_MS / (buf.length / c.rate * 1000));
        if (c.ring.length > keep) c.ring.splice(0, c.ring.length - keep);
    }

    function hint(form, text) {
        let tip = form.querySelector('[data-dictate-hint]');
        if (!text) { tip?.remove(); return; }
        if (!tip) {
            tip = document.createElement('div');
            tip.dataset.dictateHint = '';
            tip.style.cssText = 'position:absolute;right:12px;top:-16px;font-size:10px;line-height:12px;color:#9ca3af;pointer-events:none;white-space:nowrap';
            if (getComputedStyle(form).position === 'static') form.style.position = 'relative';
            form.append(tip);
        }
        tip.textContent = text;
    }
    function flash(form, text) { hint(form, text); setTimeout(() => { if (!session || session.form !== form) hint(form, ''); }, 4000); }

    function setState(s, state) {
        const form = s.form;
        form.toggleAttribute('data-dictating', state === 'rec');
        form.toggleAttribute('data-transcribing', state === 'busy');
        const mic = form.querySelector('[data-dictate-mic]');
        if (mic) {
            mic.style.background = state === 'rec' ? '#ef4444' : '';
            mic.style.color = state === 'rec' ? '#fff' : '';
            mic.style.opacity = state === 'busy' ? '.5' : '';
            mic.setAttribute('aria-pressed', String(state === 'rec'));
        }
        hint(form, state === 'rec' ? 'release to stop · Esc to cancel' : state === 'busy' ? 'transcribing…' : '');
        // The hint above the box is clipped where the box is folded (canvas): say it in the empty field too.
        const input = s.input;
        if (state === 'rec' || state === 'busy') { input.dataset.dictatePlaceholder ??= input.placeholder; input.placeholder = state === 'rec' ? 'listening… release to stop · Esc to cancel' : 'transcribing…'; }
        else if (input.dataset.dictatePlaceholder !== undefined) { input.placeholder = input.dataset.dictatePlaceholder; delete input.dataset.dictatePlaceholder; }
    }

    function newSession(input) {
        return { input, form: input.closest('form'), chunks: [], recording: false, held: false, cancelled: false, stopped: false, abort: new AbortController(), chain: Promise.resolve() };
    }

    async function startRecording(s) {
        try {
            const c = await openMic();
            if (session !== s || s.cancelled || s.stopped) { releaseLater(); return; }
            s.rate = c.rate;
            s.chunks = c.ring.splice(0); c.ring.length = 0;
            s.curMs = s.chunks.reduce((n, b) => n + b.length, 0) / c.rate * 1000;
            s.recording = true;
            if (s.held) setState(s, 'rec');
        } catch (e) {
            if (session === s) { flash(s.form, 'microphone unavailable'); end(s, true); }
            console.warn('dictate: microphone', e);
        }
    }

    function stopAudio(s) {
        releaseLater();
    }

    // Float32 chunks at the device rate → 16 kHz mono 16-bit WAV.
    function wav16k(chunks, rate) {
        const total = chunks.reduce((n, c) => n + c.length, 0);
        const ratio = rate / 16000, n = Math.floor(total / ratio);
        const flat = new Float32Array(total); let o = 0;
        for (const c of chunks) { flat.set(c, o); o += c.length; }
        const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
        const w = (p, str) => { for (let i = 0; i < str.length; i++) v.setUint8(p + i, str.charCodeAt(i)); };
        w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
        v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
        v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
        w(36, 'data'); v.setUint32(40, n * 2, true);
        for (let i = 0; i < n; i++) {
            const a = Math.floor(i * ratio), b = Math.max(a + 1, Math.floor((i + 1) * ratio));
            let sum = 0; for (let j = a; j < b; j++) sum += flat[j]; sum /= (b - a);
            v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sum)) * 0x7fff, true);
        }
        return new Blob([buf], { type: 'audio/wav' });
    }

    function insertAtCursor(input, text) {
        const start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start;
        const before = input.value.slice(0, start);
        const sep = before && !/\s$/.test(before) ? ' ' : '';
        input.setRangeText(sep + text, start, end, 'end');
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    // Chunking by pauses: every buffer (~85 ms) updates the loudness against a slow noise floor; after speech, a
    // pause of PAUSE_MS closes the piece and sends it. A piece is also cut at MAX_MS. Pieces are transcribed one
    // after another and appended in order, each with the text so far as the prompt.
    function listen(s, buf) {
        if (!s.input.isConnected) { cancel(s); return; } // the chat was swapped away by HTMX
        s.chunks.push(buf); s.frames = (s.frames || 0) + 1;
        let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const rms = Math.sqrt(sum / buf.length), ms = buf.length / s.rate * 1000;
        s.peak = Math.max(s.peak || 0, rms);
        s.floor = s.floor === undefined ? Math.min(rms, 0.005) : Math.min(rms, s.floor * 0.995 + rms * 0.005);
        const speech = rms > Math.max(0.003, s.floor * 2.5);
        s.curMs = (s.curMs || 0) + ms;
        if (speech) { s.speech = true; s.heard = true; s.silentMs = 0; } else s.silentMs = (s.silentMs || 0) + ms;
        if (!s.speech) { const keep = Math.ceil(PREROLL_MS / ms); if (s.chunks.length > keep) { s.chunks.splice(0, s.chunks.length - keep); s.curMs = keep * ms; } return; }
        if ((s.silentMs >= PAUSE_MS && s.curMs >= MIN_MS) || s.curMs >= MAX_MS) cut(s);
    }
    function cut(s) {
        const part = s.chunks, had = s.speech, rate = s.rate;
        s.chunks = []; s.curMs = 0; s.silentMs = 0; s.speech = false;
        if (!had || !rate) return;
        s.chain = s.chain.then(() => transcribe(s, part, rate));
    }
    async function transcribe(s, part, rate) {
        if (s.cancelled) return;
        try {
            const prompt = (PROMPT + '. ' + (s.said || '')).slice(-220);
            const r = await fetch('/dictation/stt', {
                method: 'POST', signal: AbortSignal.any([s.abort.signal, AbortSignal.timeout(STT_MS)]), body: wav16k(part, rate),
                headers: { 'content-type': 'audio/wav', 'x-prompt': encodeURIComponent(prompt), ...(window.hyperRpcCsrfHeaders?.() || {}) },
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok || j.error) { flash(s.form, r.status === 429 ? 'voice server busy — a phrase was skipped' : 'dictation failed: ' + (j.error || r.status)); return; }
            const text = String(j.text || '').trim();
            if (!text || JUNK.some(re => re.test(text))) return;
            if (s.cancelled || !s.input.isConnected) return;
            insertAtCursor(s.input, text);
            s.said = ((s.said || '') + ' ' + text).trim();
            s.inserted = true;
        } catch (e) {
            if (e?.name === 'TimeoutError') flash(s.form, 'voice server did not answer');
            else if (e?.name !== 'AbortError') { flash(s.form, 'dictation failed'); console.warn('dictate: transcribe', e); }
        }
    }

    // Stop recording, transcribe what is left, keep the text for editing.
    async function stop(s) {
        if (s.stopped) return;
        s.stopped = true;
        stopAudio(s);
        if (s.cancelled || !s.recording) { end(s); return; }
        setState(s, 'busy');
        cut(s);
        await s.chain;
        end(s);
        // Nothing was sent to the server: say why instead of failing silently.
        // Exact zeros (peak 0) are not a quiet room: the device is a silent virtual input, or macOS denies Chrome the
        // microphone (System Settings → Privacy & Security → Microphone) while the site permission is granted.
        // Enter held under a second with no speech in it was meant as an ordinary send.
        if (!s.cancelled && !s.heard && s.viaEnter && s.heldMs < 1000 && s.form.isConnected && s.frames && s.peak) {
            const files = s.form.querySelector('input[type=file]')?.files;
            if (s.input.value.trim() || files?.length) s.form.requestSubmit();
            return;
        }
        if (!s.cancelled && !s.heard && s.form.isConnected) {
            const device = cap?.stream.getAudioTracks()[0]?.label || 'unknown device';
            const dead = !s.frames || !s.peak;
            flash(s.form, dead ? `no sound from “${device}” — pick another input in Chrome, or allow Chrome in macOS Privacy → Microphone` : `no speech heard (${device})`);
            console.warn('dictate: nothing heard', { device, frames: s.frames || 0, peak: s.peak || 0, floor: s.floor });
            if (dead) closeMic();
        }
        if (!s.cancelled && s.inserted && s.input.isConnected) s.input.focus();
    }
    function cancel(s) {
        if (s.cancelled) return;
        s.cancelled = true;
        s.abort.abort();
        stopAudio(s);
        end(s);
    }
    function end(s, quiet) {
        clearTimeout(s.timer);
        if (session === s) session = null;
        releaseLater();
        if (s.form.isConnected) { setState(s, 'idle'); if (quiet) hint(s.form, ''); }
    }

    // While dictating or transcribing, the form does not submit (half a phrase would go out).
    document.addEventListener('submit', e => {
        if (session && session.form.isConnected && e.target === session.form) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);

    // Esc goes through the keys dispatcher: the "dictation" scope is active only while a dictation runs.
    (window.hyperKeyScopes ??= {}).dictation = () => !!session;
    (window.hyperCommands ??= {})['dictation.cancel'] = {
        title: 'Cancel dictation', group: 'chat', when: () => !!session,
        run: () => { if (session) cancel(session); },
    };

    // Enter: capture phase, before chat.js's own handler on #input.
    let enterDown = null; // { input, timer } — a press that may become a hold
    document.addEventListener('keydown', e => {
        if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || e.isComposing || e.keyCode === 229) return;
        // The chat folded into a circle (canvas): Enter anywhere outside a text field or a button goes to its box —
        // the field opens and holding the key dictates, as in the open chat.
        const folded = !isChatInput(e.target) && foldedInput(e.target);
        const target = folded || e.target;
        if (!isChatInput(target)) return;
        if (!enabled(target.closest('form'))) return; // dictation is not set up here: Enter stays ordinary
        if (target.closest('form')?.querySelector('[data-mention-list]:not([hidden])')) return; // @mention picking
        e.preventDefault(); e.stopImmediatePropagation();
        if (e.repeat) return;
        if (enterDown) { // a new press while the old one is still "down": its keyup was lost (focus moved, swap) — drop it
            clearTimeout(enterDown.timer);
            const old = enterDown.early?.(); enterDown = null;
            if (old && !old.stopped) cancel(old);
        }
        if (session && (!session.input.isConnected || session.form !== target.closest('form'))) cancel(session); // left behind by a swap
        if (session) { flash(session.form, 'still transcribing — Enter again in a moment'); return; } // the previous one
        const input = target;
        if (folded) input.focus();
        enterDown = { input, folded: !!folded, at: performance.now() };
        // A short press never touches the microphone: opening it can make macOS switch inputs (an iPhone over
        // Continuity) and take the focus away mid-press, and the Enter was lost. The mic opens once the press is a hold;
        // while it stays warm (after a dictation) the ring still gives the audio from before the hold.
        let s = null;
        enterDown.timer = setTimeout(() => {
            if (!enterDown || enterDown.input !== input) return;
            s = session = newSession(input); startRecording(s);
            s.held = true; s.viaEnter = !folded; s.pressedAt = enterDown.at;
            if (s.recording) setState(s, 'rec');
            enterDown.session = s;
        }, HOLD_MS);
        enterDown.early = () => s;
    }, true);

    document.addEventListener('keyup', e => {
        if (e.key !== 'Enter' || !enterDown) return;
        const d = enterDown; enterDown = null;
        clearTimeout(d.timer);
        e.preventDefault(); e.stopImmediatePropagation();
        const s = d.early?.();
        if (s && s.held) { s.heldMs = performance.now() - d.at; stop(s); return; }
        if (s) cancel(s); // short press with an early start: drop the audio
        const form = d.input.closest('form');
        const files = form?.querySelector('input[type=file]')?.files;
        if (d.folded) return; // Enter from outside the folded box only opens it; a draft goes out with the box's own Enter
        if (d.input.value.trim() || files?.length) form?.requestSubmit();
    }, true);

    const foldedInput = t => {
        if (t?.closest?.('input,textarea,select,button,a[href],[contenteditable=""],[contenteditable="true"],[role="button"],[data-canvas-key]')) return null;
        if (!document.querySelector('[data-page="agent"][data-chat-collapsed]')) return null;
        const input = document.querySelector('#chat-panel #input');
        return input && isChatInput(input) ? input : null;
    };

    // The mic button before send is drawn by the server (dictation/$chattool_mic.ts) only where dictation is set up;
    // press and hold = record, release = stop. Without the button, holding Enter is the ordinary send.
    const enabled = form => !!form?.querySelector('[data-dictate-mic]');

    // No warm-up on focus or hover: a page reload focuses the box, and the microphone opens only on a press.

    document.addEventListener('pointerover', e => {
        const b = e.target.closest?.('[data-dictate-mic]');
        if (b && !session) hint(b.closest('form'), 'hold to dictate · or just hold Enter');
    }, true);
    document.addEventListener('pointerout', e => {
        const b = e.target.closest?.('[data-dictate-mic]');
        if (b && !session && !b.contains(e.relatedTarget)) hint(b.closest('form'), '');
    }, true);
    document.addEventListener('pointerdown', e => {
        const b = e.target.closest?.('[data-dictate-mic]');
        if (!b || session || e.button !== 0) return;
        const input = b.closest('form')?.querySelector('#input');
        if (!input) return;
        e.preventDefault(); // keep the caret in the text field
        try { b.setPointerCapture(e.pointerId); } catch {}
        const s = session = newSession(input);
        s.held = true; s.pointer = e.pointerId;
        startRecording(s);
    }, true);
    const micUp = e => {
        const s = session;
        if (!s || s.pointer === undefined || s.pointer !== e.pointerId || s.stopped) return;
        if (e.type === 'pointercancel') cancel(s); else stop(s);
    };
    document.addEventListener('pointerup', micUp, true);
    document.addEventListener('pointercancel', micUp, true);

    // Leaving the tab or the page cancels a dictation that is still recording.
    const away = () => {
        // The window lost focus mid-press: the keyup will not come. A press that was not a hold yet is still a send.
        const d = enterDown; enterDown = null;
        if (d) { clearTimeout(d.timer); if (!d.early?.() && !d.folded && d.input.value.trim()) d.input.closest('form')?.requestSubmit(); }
        if (session && !session.stopped) cancel(session);
    };
    window.addEventListener('blur', away);
    window.addEventListener('pagehide', () => { enterDown = null; if (session) cancel(session); closeMic(); });
    // An HTMX swap that took the dictating chat away ends its dictation (no form left to unlock).
    document.addEventListener('htmx:after:swap', () => { if (session && !session.input.isConnected) cancel(session); });
})();
