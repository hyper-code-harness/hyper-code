/** Form fields of Hyper's widget library: label, control, note and error. Sample data only. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    // w.field takes no widgetId: the wrapper makes each field selectable on the canvas
    const pick = (id: string, label: string, html: string) => `<div data-widget-id="forms.${id}" data-selection-label="${label}">${html}</div>`;
    const fields = `<div class="wf-stack">`
        + pick("field.title", "Title field", w.field({ name: "title", label: "Title", required: true, control: w.input({ name: "title", value: "Quarterly review", id: "f-title" }), for: "f-title" }))
        + pick("field.email", "Email field", w.field({ name: "email", label: "Email", note: "optional", control: w.input({ name: "email", type: "email", placeholder: "name@example.com", id: "f-email" }), for: "f-email", help: "Used for the weekly digest only." }))
        + pick("field.seats", "Seats field", w.field({ name: "seats", label: "Seats", control: w.input({ name: "seats", type: "number", value: 0, invalid: true, id: "f-seats", describedBy: "f-seats-error" }), for: "f-seats", error: "At least one seat is needed.", errorId: "f-seats-error" }))
        + pick("field.model", "Model field", w.field({ name: "model", label: "Model", control: w.select({ name: "model", value: "balanced", width: "fill", id: "f-model", options: [{ value: "fast", label: "Fast" }, { value: "balanced", label: "Balanced" }, { value: "deep", label: "Deep" }] }), for: "f-model" }))
        + pick("field.due", "Due field", w.field({ name: "due", label: "Due", control: w.input({ name: "due", type: "date", value: "2026-12-01", id: "f-due" }), for: "f-due" }))
        + pick("field.notes", "Notes field", w.field({ name: "notes", label: "Notes", control: w.textarea({ name: "notes", rows: 3, placeholder: "What should the agent know?", id: "f-notes" }), for: "f-notes" }))
        + `</div>`;
    const form = w.card({ widgetId: "forms.card", title: "New task", body: fields,
        footer: w.button({ widgetId: "forms.cancel", label: "Cancel", tone: "ghost" }) + " " + w.button({ widgetId: "forms.save", label: "Create task", tone: "primary" }) });
    const settings = w.card({ widgetId: "forms.settings", title: "Settings", body: `<div class="wf-stack">`
        + w.switch({ name: "notify", label: "Notify me when it is done", on: true })
        + w.switch({ name: "share", label: "Share with the team", hint: "Everyone in the project can read the result" })
        + w.switch({ name: "locked", label: "Locked by the admin", disabled: true })
        + `</div>` });
    return d.board({ title: "Forms", body: w.heading({ widgetId: "forms.title", title: "Forms", meta: "Fields with label, note, help and error" }) + form + settings });
}
