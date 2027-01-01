// Keyboard, selection, and open/close behavior for the Code Safety impact target combobox.
// Delegated on document once so HTMX page transitions need no re-binding and zero inline onclick handlers.
(() => {
    if (window.__csTargetCombo) return;
    window.__csTargetCombo = true;

    const COMBO = ".cs-target-combo";
    const INPUT = 'input[role="combobox"]';
    const LIST = '[role="listbox"]';
    const OPTION = '[role="option"][data-target]';
    const STATUS = '[role="status"]';

    const comboOf = (node) => (node && node.closest ? node.closest(COMBO) : null);
    const inputOf = (combo) => combo.querySelector(INPUT);
    const listOf = (combo) => combo.querySelector(LIST);
    const statusOf = (combo) => combo.querySelector(STATUS);
    const optionsOf = (combo) => Array.from(listOf(combo)?.querySelectorAll(OPTION) ?? []);
    const activeOf = (combo) => listOf(combo)?.querySelector("[data-active]") ?? null;

    function clearActive(combo) {
        const prev = activeOf(combo);
        if (prev) {
            prev.removeAttribute("data-active");
            prev.setAttribute("aria-selected", "false");
        }
        inputOf(combo)?.removeAttribute("aria-activedescendant");
    }

    function positionList(combo) {
        const input = inputOf(combo);
        const list = listOf(combo);
        if (!input || !list || list.hidden) return;
        const rect = input.getBoundingClientRect();
        const main = input.closest("#main");
        const bounds = main ? main.getBoundingClientRect() : null;
        const viewTop = bounds ? Math.max(0, bounds.top) : 0;
        const viewBottom = bounds ? Math.min(window.innerHeight, bounds.bottom) : window.innerHeight;
        const spaceBelow = viewBottom - rect.bottom - 12;
        const spaceAbove = rect.top - viewTop - 12;
        if (spaceBelow < 240 && spaceAbove > spaceBelow) {
            list.setAttribute("data-placement", "top");
            list.style.maxBlockSize = `${Math.max(120, Math.min(256, Math.floor(spaceAbove)))}px`;
        } else {
            list.removeAttribute("data-placement");
            list.style.maxBlockSize = `${Math.max(120, Math.min(256, Math.floor(spaceBelow)))}px`;
        }
    }

    function repositionOpen(event) {
        if (event && event.target && event.target.closest && event.target.closest(LIST)) return;
        for (const combo of document.querySelectorAll(COMBO)) {
            const list = listOf(combo);
            if (list && !list.hidden) positionList(combo);
        }
    }

    function setOpen(combo, open) {
        const list = listOf(combo);
        const input = inputOf(combo);
        if (!list || !input) return;
        list.hidden = !open;
        input.setAttribute("aria-expanded", open ? "true" : "false");
        if (open) {
            positionList(combo);
        } else {
            clearActive(combo);
            list.removeAttribute("data-placement");
            list.style.maxBlockSize = "";
        }
    }

    function setActive(combo, option) {
        clearActive(combo);
        if (!option) return;
        option.setAttribute("data-active", "");
        option.setAttribute("aria-selected", "true");
        const input = inputOf(combo);
        if (input && option.id) {
            input.setAttribute("aria-activedescendant", option.id);
        }
        option.scrollIntoView({ block: "nearest" });
    }

    function moveActive(combo, delta) {
        const opts = optionsOf(combo);
        if (!opts.length) return;
        setOpen(combo, true);
        const cur = activeOf(combo);
        const idx = cur ? opts.indexOf(cur) : (delta > 0 ? -1 : 0);
        const next = opts[(idx + delta + opts.length) % opts.length];
        if (next) setActive(combo, next);
    }

    function chooseOption(combo, option) {
        const input = inputOf(combo);
        const target = option.dataset.target ?? "";
        if (input) {
            input.value = target;
            input.focus();
            try {
                const len = input.value.length;
                input.setSelectionRange(len, len);
            } catch {
                // ignore selection range errors on unsupported input types
            }
        }
        const status = statusOf(combo);
        if (status) status.textContent = "";
        setOpen(combo, false);
    }

    function onAfterSwap(event) {
        const swapTarget = event.detail?.ctx?.target || event.target;
        const combo = comboOf(swapTarget);
        if (!combo) return;
        const input = inputOf(combo);
        const list = listOf(combo);
        if (!input || !list) return;
        clearActive(combo);
        const opts = optionsOf(combo);
        const hasContent = opts.length > 0 || list.children.length > 0;
        setOpen(combo, document.activeElement === input && hasContent);
        const status = statusOf(combo);
        if (status) {
            if (opts.length > 0) {
                status.textContent = `${opts.length} suggested ${opts.length === 1 ? "target" : "targets"}`;
            } else if (input.value.trim()) {
                status.textContent = "No matching targets";
            } else {
                status.textContent = "";
            }
        }
    }

    document.addEventListener("htmx:after:swap", onAfterSwap);
    document.addEventListener("htmx:afterSwap", onAfterSwap);
    window.addEventListener("resize", repositionOpen);
    window.addEventListener("scroll", repositionOpen, true);

    document.addEventListener("focusin", (event) => {
        const combo = comboOf(event.target);
        if (!combo || !event.target.matches?.(INPUT)) return;
        const list = listOf(combo);
        if (list && list.children.length > 0) {
            setOpen(combo, true);
        }
    });

    document.addEventListener("focusout", (event) => {
        const combo = comboOf(event.target);
        if (!combo) return;
        setTimeout(() => {
            if (!combo.contains(document.activeElement)) {
                setOpen(combo, false);
            }
        }, 120);
    });

    document.addEventListener("pointerdown", (event) => {
        for (const combo of document.querySelectorAll(COMBO)) {
            const list = listOf(combo);
            if (list && !list.hidden && !combo.contains(event.target)) {
                setOpen(combo, false);
            }
        }
    });

    document.addEventListener("mousedown", (event) => {
        const option = event.target.closest?.(OPTION);
        if (option && comboOf(option)) {
            event.preventDefault();
        }
    });

    document.addEventListener("click", (event) => {
        const pickBtn = event.target.closest?.("[data-pick-target]");
        if (pickBtn) {
            const target = pickBtn.dataset.pickTarget ?? "";
            const input = document.getElementById("cs-target-input");
            if (input && target) {
                input.value = target;
                const combo = comboOf(input);
                if (combo) setOpen(combo, false);
            }
            return;
        }
        const option = event.target.closest?.(OPTION);
        if (!option) return;
        const combo = comboOf(option);
        if (!combo) return;
        event.preventDefault();
        chooseOption(combo, option);
    });

    document.addEventListener("mousemove", (event) => {
        const option = event.target.closest?.(OPTION);
        if (!option) return;
        const combo = comboOf(option);
        if (combo && option !== activeOf(combo)) {
            setActive(combo, option);
        }
    });

    document.addEventListener("keydown", (event) => {
        const combo = comboOf(event.target);
        if (!combo || !event.target.matches?.(INPUT)) return;
        const list = listOf(combo);
        if (event.key === "ArrowDown") {
            event.preventDefault();
            moveActive(combo, 1);
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            moveActive(combo, -1);
        } else if (event.key === "Escape") {
            if (list && !list.hidden) {
                event.preventDefault();
                event.stopPropagation();
                setOpen(combo, false);
            }
        } else if (event.key === "Enter") {
            if (event.isComposing || event.keyCode === 229) return;
            const active = list && !list.hidden ? activeOf(combo) : null;
            if (active) {
                event.preventDefault();
                chooseOption(combo, active);
            } else if (list && !list.hidden) {
                setOpen(combo, false);
            }
        }
    });

    document.addEventListener("submit", (event) => {
        const form = event.target;
        if (!form || !form.querySelectorAll) return;
        for (const combo of form.querySelectorAll(COMBO)) {
            setOpen(combo, false);
        }
    });
})();
