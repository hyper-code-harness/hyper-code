/**
 * Renders safe declared settings and an optional owned widget for a mounted plugin
 *
 * Use for the mounted plugin configuration page, never catalogue rendering. Built from w widgets only (heading, card,
 * field, input, select, textarea, switch, badge, button, empty), so it follows the design system. Secret settings show
 * status and guidance only. A reset button submits the separate reset form through its form attribute, so forms are
 * never nested and a reset is always posted alone. Widget HTML is trusted installed code, invoked with an empty options
 * object; action endpoints remain the plugin responsibility.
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
    const w = ctx.fns.w;
    const config = await ctx.fns.plugins.configuration({ name: opts.name });
    const esc = (value: unknown) => w.escape({ text: String(value ?? "") });
    const action = "/plugins/" + encodeURIComponent(config.name) + "/config";
    const formId = "plugin-configuration";
    const resetFormId = "plugin-configuration-reset";
    const stack = (body: string, gap: "s1" | "s2" | "s4" = "s2") => w.box({ body, mix: { layout: "stack", gap } });
    const row = (body: string) => w.box({ body, mix: { layout: "row", gap: "s2", align: "center", wrap: true } });

    const settings = config.settings.map((item) => {
        const d = item.descriptor;
        const title = String(d.title ?? item.key);
        const value = item.currentValue;
        const source = w.badge({ text: item.source, tone: sourceTone(item.source), title: "Where the current value comes from" });
        const env = d.env ? w.box({ body: `Environment: <code>${esc(d.env)}</code>`, mix: { text: "small", ink: "faint" }, tag: "span" }) : "";
        const reset = !item.secret && item.source === "db"
            ? w.button({ label: "Reset override", size: "sm", submit: { name: "reset", value: item.name }, attrs: { form: resetFormId, "aria-label": `Reset override for ${title}` }, marks: { action: "reset-setting", id: item.name } })
            : "";
        const meta = row(source + env + reset);

        let control: string;
        if (item.secret) {
            control = row(w.badge({ text: item.configured ? "Configured" : "Not configured", tone: item.configured ? "success" : "neutral" })
                + w.box({ body: "Read-only here. Use encrypted Secrets / a chat secret input and the plugin’s documented environment variable or secret reference; never paste a secret into this form.", mix: { text: "small", ink: "muted" }, tag: "span" }));
            return stack(w.field({ name: item.name, label: title, note: item.name, help: d.description, control }) + meta);
        }
        if (d.type === "boolean") {
            return stack(w.switch({ name: item.name, on: value === true, label: title, hint: d.description, id: item.name }) + meta);
        }
        if (d.type === "enum") control = w.select({ name: item.name, id: item.name, options: (d.options ?? []).map(String), value: String(value ?? ""), width: "fill" });
        else if (d.type === "text") control = w.textarea({ name: item.name, id: item.name, value: String(value ?? ""), rows: 3 });
        else if (d.type === "number") control = w.input({ name: item.name, id: item.name, type: "number", value: value as number, step: "any", min: d.min, max: d.max, width: "short" });
        else control = w.input({ name: item.name, id: item.name, value: String(value ?? "") });
        return stack(w.field({ name: item.name, label: title, for: item.name, note: item.name, help: d.description, control }) + meta);
    });

    const hasEditable = config.settings.some((s) => !s.secret);
    const count = config.settings.length;
    const heading = w.heading({
        title: "Settings",
        lead: "Environment values take effect again after resetting an override. Widgets run trusted mounted plugin code; their actions are managed by the plugin.",
        meta: count ? `${count} ${count === 1 ? "setting" : "settings"}` : undefined,
    });
    const body = settings.length
        ? w.card({ body: stack(settings.join(""), "s4"), footer: hasEditable ? w.button({ label: "Save settings", tone: "primary", submit: true, marks: { action: "save-settings" } }) : undefined })
        : w.empty({ title: "No configurable settings declared for this plugin.", icon: "sliders-horizontal" });
    // The save form wraps the fields; the reset form stays outside it, empty, and is submitted by a reset button's form attribute.
    const form = settings.length
        ? `<form id="${formId}" method="POST" action="${esc(action)}">${body}</form><form id="${resetFormId}" method="POST" action="${esc(action)}" hidden></form>`
        : body;

    const secrets = (config.secrets ?? []).map((item) => w.field({
        name: item.name,
        label: String(item.title ?? item.name),
        note: item.ref,
        help: item.description,
        control: stack(row(w.badge({ text: item.configured ? "Configured" : "Not configured", tone: item.configured ? "success" : "neutral" })
            + w.badge({ text: item.required ? "Required" : "Optional" }))
            + w.box({ body: "To add or replace this secret, ask the agent to open a secure chat secret input for this reference. The value is stored encrypted, not in settings. No secret value is displayed or submitted by this page.", mix: { text: "small", ink: "muted" } })),
    })).join("");
    const secretsSection = secrets ? stack(w.heading({ title: "Secrets" }) + w.card({ body: stack(secrets, "s4") })) : "";

    let widget = "";
    if (config.widget) {
        try {
            let fn: unknown = ctx.fns;
            for (const part of config.widget.split(".")) fn = (fn as Record<string, unknown>)[part];
            if (typeof fn !== "function") throw new Error("Widget unavailable");
            const html = await fn({});
            if (typeof html !== "string") throw new Error("Widget must return HTML");
            widget = w.box({ body: html, tag: "section" });
        } catch {
            // Best-effort plugin widget rendering: failures must never break settings editing or leak internals.
            widget = w.empty({ title: "Plugin widget unavailable. Settings remain editable.", icon: "warning", tone: "danger" });
        }
    }

    return w.box({ body: heading + form + secretsSection + widget, tag: "section", mix: { layout: "stack", gap: "s4" } });
}

function sourceTone(source: string): types.w.Tone {
    if (source === "db") return "info";
    if (source === "env") return "warning";
    if (source === "file") return "success";
    return "neutral";
}
