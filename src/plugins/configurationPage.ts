/**
 * Renders safe declared settings and an optional owned widget for a mounted plugin
 *
 * Use for the mounted plugin configuration page, never catalogue rendering. Secret settings show status and guidance only. Widget HTML is trusted installed code, invoked with an empty options object; action endpoints remain the plugin responsibility.
 * @param opts.name Exact mounted plugin name whose package declares procs.configuration.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Exact mounted plugin name whose package declares procs.configuration. */
        name: string;
    },
): Promise<string> {
    const config = await ctx.fns.plugins.configuration({ name: opts.name });
    const esc = (value: string | number | boolean | null | undefined) => Bun.escapeHTML(String(value ?? ""));
    const action = "/plugins/" + encodeURIComponent(config.name) + "/config";
    const formId = "plugin-configuration";
    const headingId = "plugin-settings-heading";
    const secretsHeadingId = "plugin-secrets-heading";

    const fields = config.settings.map((item) => {
        const d = item.descriptor;
        const name = esc(item.name);
        const title = String(d.title ?? item.key);
        const titleHtml = esc(title);
        const value = item.currentValue;
        const descId = d.description ? esc(`${item.name}-desc`) : "";
        const describedBy = descId ? ` aria-describedby="${descId}"` : "";
        const isBool = !item.secret && d.type === "boolean";

        let headerControl = "";
        let bodyControl = "";
        if (item.secret) {
            const statusTone = item.configured ? "success" : "neutral";
            const statusLabel = item.configured ? "Configured" : "Not configured";
            bodyControl = `<div class="pl-cfg-secret-note"><span class="w-badge" data-tone="${statusTone}">${statusLabel}</span><span>Read-only here. Use encrypted Secrets / a chat secret input and the plugin’s documented environment variable or secret reference; never paste a secret into this form.</span></div>`;
        } else if (isBool) {
            headerControl = `<input class="pl-cfg-switch" form="${formId}" id="${name}" name="${name}" type="checkbox" role="switch" value="true"${describedBy}${value === true ? " checked" : ""}>`;
        } else if (d.type === "enum") {
            const options = (d.options ?? [])
                .map((option) => `<option value="${esc(option)}"${value === option ? " selected" : ""}>${esc(option)}</option>`)
                .join("");
            bodyControl = `<div class="pl-cfg-control"><select class="w-select pl-cfg-select" data-width="fill" form="${formId}" id="${name}" name="${name}"${describedBy}>${options}</select></div>`;
        } else if (d.type === "text") {
            bodyControl = `<div class="pl-cfg-control"><textarea class="w-textarea pl-cfg-textarea" form="${formId}" id="${name}" name="${name}" rows="3"${describedBy}>${esc(value)}</textarea></div>`;
        } else {
            const isNumber = d.type === "number";
            const numAttrs = isNumber
                ? ` step="any"${d.min !== undefined ? ` min="${esc(d.min)}"` : ""}${d.max !== undefined ? ` max="${esc(d.max)}"` : ""}`
                : "";
            const wrapClass = isNumber ? "pl-cfg-control pl-cfg-control--short" : "pl-cfg-control";
            bodyControl = `<div class="${wrapClass}"><input class="w-input pl-cfg-input" data-width="fill" form="${formId}" id="${name}" name="${name}" type="${isNumber ? "number" : "text"}"${numAttrs} value="${esc(value)}"${describedBy}></div>`;
        }

        const heading = item.secret
            ? `<h3 class="pl-cfg-title">${titleHtml}</h3>`
            : `<h3 class="pl-cfg-title"><label class="pl-cfg-label" for="${name}">${titleHtml}</label></h3>`;
        const desc = d.description ? `<p class="pl-cfg-desc" id="${descId}">${esc(d.description)}</p>` : "";
        const reset = !item.secret && item.source === "db"
            ? `<form class="pl-cfg-reset-form" method="POST" action="${action}"><button class="w-btn pl-cfg-reset" data-tone="neutral" data-size="sm" name="reset" value="${name}" type="submit" aria-label="Reset override for ${titleHtml}">Reset override</button></form>`
            : "";
        const envMeta = d.env
            ? `<span class="pl-cfg-origin">Environment: <code class="pl-cfg-env">${esc(d.env)}</code></span>`
            : "";
        const meta = `<div class="pl-cfg-meta"><div class="pl-cfg-meta-items"><span class="pl-cfg-origin">Source: <span class="w-badge pl-cfg-source" data-tone="${sourceTone(item.source)}">${esc(item.source)}</span></span>${envMeta}</div>${reset}</div>`;

        return `<article class="pl-cfg-row"><div class="pl-cfg-row-head"><div class="pl-cfg-row-copy"><div class="pl-cfg-title-line">${heading}<code class="pl-cfg-key">${name}</code></div>${desc}</div>${headerControl}</div>${bodyControl}${meta}</article>`;
    }).join("");

    const secrets = (config.secrets ?? []).map((item) => {
        const titleHtml = esc(item.title ?? item.name);
        const desc = item.description ? `<p class="pl-cfg-desc">${esc(item.description)}</p>` : "";
        const statusTone = item.configured ? "success" : "neutral";
        const statusLabel = item.configured ? "Configured" : "Not configured";
        const reqTone = item.required ? "warning" : "neutral";
        const reqLabel = item.required ? "Required" : "Optional";
        return `<article class="pl-cfg-row"><div class="pl-cfg-row-head"><div class="pl-cfg-row-copy"><div class="pl-cfg-title-line"><h3 class="pl-cfg-title">${titleHtml}</h3><code class="pl-cfg-key">${esc(item.ref)}</code></div>${desc}</div><div class="pl-cfg-secret-badges"><span class="w-badge" data-tone="${statusTone}">${statusLabel}</span><span class="w-badge" data-tone="${reqTone}">${reqLabel}</span></div></div><p class="pl-cfg-secret-hint">To add or replace this secret, ask the agent to open a secure chat secret input for this reference. The value is stored encrypted, not in settings. No secret value is displayed or submitted by this page.</p></article>`;
    }).join("");

    let widget = "";
    if (config.widget) {
        try {
            let fn: unknown = ctx.fns;
            for (const part of config.widget.split(".")) fn = (fn as Record<string, unknown>)[part];
            if (typeof fn !== "function") throw new Error("Widget unavailable");
            const html = await fn({});
            if (typeof html !== "string") throw new Error("Widget must return HTML");
            widget = `<section class="pl-cfg-section" aria-label="Plugin widget">${html}</section>`;
        } catch {
            // Best-effort plugin widget rendering: failures must never break settings editing or leak internals.
            widget = '<p class="pl-cfg-status" role="status">Plugin widget unavailable. Settings remain editable.</p>';
        }
    }

    const hasEditable = config.settings.some((s) => !s.secret);
    const settingsCount = config.settings.length;
    const countBadge = settingsCount > 0
        ? `<span class="w-badge" data-tone="neutral">${settingsCount} ${settingsCount === 1 ? "setting" : "settings"}</span>`
        : "";
    const settingsBody = fields
        ? `<div class="pl-cfg-card">${fields}</div>`
        : '<div class="pl-cfg-empty">No configurable settings declared for this plugin.</div>';
    const saveForm = hasEditable
        ? `<form id="${formId}" class="pl-cfg-actions" method="POST" action="${action}" aria-labelledby="${headingId}"><button class="w-btn pl-cfg-save" data-tone="primary" data-size="md" type="submit">Save settings</button></form>`
        : "";
    const secretsSection = secrets
        ? `<section class="pl-cfg-section" aria-labelledby="${secretsHeadingId}"><div class="pl-cfg-head"><div class="pl-cfg-head-text"><h2 id="${secretsHeadingId}" class="pl-cfg-heading">Secrets</h2></div></div><div class="pl-cfg-card">${secrets}</div></section>`
        : "";

    return `<link rel="stylesheet" href="/plugins/plugins.css"><section class="pl-cfg" aria-labelledby="${headingId}"><div class="pl-cfg-head"><div class="pl-cfg-head-text"><h2 id="${headingId}" class="pl-cfg-heading">Settings</h2><p class="pl-cfg-lead">Environment values take effect again after resetting an override. Widgets run trusted mounted plugin code; their actions are managed by the plugin.</p></div>${countBadge}</div>${settingsBody}${saveForm}${secretsSection}${widget}</section>`;
}

function sourceTone(source: string): string {
    if (source === "db") return "info";
    if (source === "env") return "warning";
    if (source === "file") return "success";
    return "neutral";
}
