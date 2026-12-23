// Live theme sync for the embedded Wingbox 3D Map iframe.
// Delegated on document once, so HTMX swaps into #code-safety-map-viewer need no re-binding and no inline JS.
// Hyper theme changes are posted to the frame with postMessage; the iframe is never reloaded.
(() => {
    if (window.__csMapTheme) return;
    window.__csMapTheme = true;

    const FRAME = "iframe[data-cs-map-frame]";
    const MESSAGE_TYPE = "wingbox:theme";
    const root = document.documentElement;
    const system = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;

    function resolveTheme() {
        const attr = root.dataset.theme;
        if (attr === "dark" || attr === "light") return attr;
        if (root.classList.contains("dark")) return "dark";
        if (root.classList.contains("light")) return "light";
        return system?.matches ? "dark" : "light";
    }

    function postTheme(frame, theme) {
        frame.contentWindow?.postMessage({ type: MESSAGE_TYPE, theme }, window.location.origin);
    }

    function syncAll() {
        const theme = resolveTheme();
        for (const frame of document.querySelectorAll(FRAME)) {
            if (frame.dataset.csMapReady === "1") postTheme(frame, theme);
        }
    }

    // Before the first load, replace theme=auto in src so the map matches Hyper from frame 1.
    function presetSrc(frame) {
        if (frame.dataset.csMapReady === "1" || frame.dataset.csMapPreset === "1") return;
        frame.dataset.csMapPreset = "1";
        const current = frame.getAttribute("src") ?? "";
        const next = current.replace(/([?&])theme=auto(?=&|$)/, `$1theme=${resolveTheme()}`);
        if (next !== current) frame.setAttribute("src", next);
    }

    function isLoaded(frame) {
        try {
            return frame.contentDocument?.readyState === "complete" && frame.contentWindow.location.href !== "about:blank";
        } catch {
            return false;
        }
    }

    function bindFrames() {
        for (const frame of document.querySelectorAll(FRAME)) {
            if (frame.dataset.csMapReady !== "1" && isLoaded(frame)) {
                frame.dataset.csMapReady = "1";
                postTheme(frame, resolveTheme());
            } else {
                presetSrc(frame);
            }
        }
    }

    // load does not bubble; capture on document catches frames added later by HTMX swaps.
    document.addEventListener("load", (event) => {
        const frame = event.target;
        if (!frame?.matches?.(FRAME)) return;
        frame.dataset.csMapReady = "1";
        postTheme(frame, resolveTheme());
    }, true);

    new MutationObserver(syncAll).observe(root, { attributes: true, attributeFilter: ["data-theme", "class"] });
    system?.addEventListener("change", syncAll);
    window.addEventListener("storage", syncAll);
    document.addEventListener("htmx:after:swap", bindFrames);
    document.addEventListener("htmx:afterSwap", bindFrames);
    document.addEventListener("DOMContentLoaded", bindFrames);
    bindFrames();
})();
