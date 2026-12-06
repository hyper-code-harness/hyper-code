/**
 * Draws the issue form from its model: the pure half of `issues.editor`
 *
 * Places what the model says and decides nothing (docs/draw-functions.md). Browser behaviour — the assignee search,
 * label chips, dropped files, going to the issue after saving — is `issues/form.js`.
 * @param opts The form model built by `issues.editor`.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** "new" creates, "edit" changes the issue `key`. */
    mode: "new" | "edit";
    /** Stable id of the form, so a live refresh keeps what is being typed. */
    formId: string;
    /** Key of the edited issue. */
    key: string | null;
    /** Project the issue is in. */
    project: { key: string; title: string };
    /** Title. */
    title: string;
    /** Markdown description. */
    body: string;
    /** The project's statuses. */
    statuses: Array<{ name: string; category: string }>;
    /** Chosen status. */
    status: string;
    /** 0 none … 4 low. */
    priority: number;
    /** Chosen people and agents. */
    assignees: types.issues.Person[];
    /** Chosen labels. */
    labels: string[];
    /** Labels used in the project, offered while typing. */
    knownLabels: string[];
    /** Due date, YYYY-MM-DD or empty. */
    due: string;
    /** Files already attached. */
    files: Array<{ name: string; size: number; href: string; raw: string; image: boolean }>;
    /** The drawer's host view as JSON; empty outside a drawer. */
    host: string;
    /** Drawn inside a drawer: no header of its own. */
    inDrawer: boolean;
    /** Where Cancel goes. */
    cancelHref: string;
    /** Address of the assignee search (`issues.assigneeOptions`). */
    optionsUrl: string;
}): string {
    const ico = ctx.fns.issues.icons({});
    const { esc } = ico;
    const m = opts;
    const csrf = `hx-headers='js:{"x-csrf-token": document.querySelector("meta[name=csrf-token]")?.content || ""}'`;
    const option = (v: string, l: string, on: boolean) => `<option value="${esc(v)}"${on ? " selected" : ""}>${esc(l)}</option>`;
    const cat = m.statuses.find(s => s.name === m.status)?.category ?? "todo";
    const size = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;
    const field = (label: string, inner: string, cls = "") => `<div class="is-ef ${cls}"><span class="is-ef-label">${label}</span><div class="is-ef-value">${inner}</div></div>`;
    const chip = (p: types.issues.Person) => ctx.fns.issues.personChip({ person: p, name: "assignees" });

    const head = m.inDrawer ? "" : `<div class="is-editor-head"><span class="is-chip">${esc(m.project.key)}</span><span class="is-muted">›</span>`
        + `<span>${m.mode === "edit" ? `${esc(m.key)} <span class="is-muted">· Edit</span>` : "New issue"}</span></div>`;
    const assignees = `<div class="is-ppick" data-ppick="form">`
        + `<div class="is-ppick-chips">${m.assignees.map(chip).join("")}`
        + `<input class="is-ppick-q" type="text" placeholder="${m.assignees.length ? "Add…" : "Search people and agents…"}" autocomplete="off" aria-label="Add assignee"`
        + ` hx-get="${esc(m.optionsUrl)}" hx-trigger="input changed delay:150ms, focus" hx-target="next .is-ppick-list" hx-swap="innerHTML" name="q"></div>`
        + `<div class="is-ppick-list" role="listbox" hidden></div></div>`;
    const labels = `<div class="is-lpick" data-lpick>`
        + m.labels.map(l => `<span class="is-label">${esc(l)}<input type="hidden" name="labels" value="${esc(l)}"><button type="button" class="is-x" data-unpick title="Remove">×</button></span>`).join("")
        + `<input class="is-lpick-q" type="text" placeholder="Add label…" list="${esc(m.formId)}-labels" autocomplete="off" aria-label="Add label">`
        + `<datalist id="${esc(m.formId)}-labels">${m.knownLabels.map(l => `<option value="${esc(l)}">`).join("")}</datalist>`
        + `<template data-label-chip><span class="is-label"><span data-text></span><input type="hidden" name="labels"><button type="button" class="is-x" data-unpick title="Remove">×</button></span></template></div>`;
    const files = `<div class="is-files">`
        + m.files.map(f => `<label class="is-file">${f.image ? `<img src="${esc(f.raw)}" alt="">` : `<span class="is-file-ico">📄</span>`}`
            + `<a href="${esc(f.href)}" data-canvas-open="tab">${esc(f.name)}</a><span class="is-muted">${size(f.size)}</span>`
            + `<input type="checkbox" name="removeFiles" value="${esc(f.name)}" hidden><span class="is-x" title="Remove">×</span></label>`).join("")
        + `<label class="is-drop"><input type="file" name="files" multiple hidden><span>📎 Drop files here or <u>browse</u></span><span class="is-drop-list"></span></label></div>`;
    const props = `<div class="is-eprops">`
        + field("Status", `<label class="is-pchip">${ico.status(cat)}<select name="status">${m.statuses.map(s => option(s.name, s.name, s.name === m.status)).join("")}</select></label>`)
        + field("Priority", `<label class="is-pchip">${ico.priority(m.priority)}<select name="priority">${ico.priorities.map((l, i) => option(String(i), l, i === m.priority)).join("")}</select></label>`)
        + field("Due", `<label class="is-pchip"><input type="date" name="due" value="${esc(m.due)}"></label>`)
        + field("Assignees", assignees, "is-ef-wide")
        + field("Labels", labels, "is-ef-wide")
        + `</div>`;
    return `<form id="${esc(m.formId)}" hx-preserve class="is-view is-editor${m.inDrawer ? " is-in-drawer" : ""}" data-editor`
        + ` hx-post="/issues/save" hx-encoding="multipart/form-data" hx-swap="none" ${csrf}>`
        + (m.key ? `<input type="hidden" name="key" value="${esc(m.key)}">` : `<input type="hidden" name="project" value="${esc(m.project.key)}">`)
        + (m.host ? `<input type="hidden" name="host" value="${esc(m.host)}">` : "")
        + head
        + `<input class="is-editor-title" name="title" value="${esc(m.title)}" placeholder="Issue title" required autocomplete="off" autofocus>`
        + `<textarea class="is-editor-body" name="body" rows="8" placeholder="Add description… (Markdown)">${esc(m.body)}</textarea>`
        + props
        + field("Files", files, "is-ef-files")
        + `<div class="is-editor-foot">`
        + (m.mode === "new" ? `<label class="is-muted"><input type="checkbox" name="more" value="1"> Create more</label>` : "")
        + `<span class="is-grow"></span>`
        + `<a class="is-btn" href="${esc(m.cancelHref)}" data-canvas-open="replace" data-canvas-key="Escape">Cancel</a>`
        + `<button class="is-new" type="submit">${m.mode === "edit" ? "Save" : "Create issue"}</button></div>`
        + `</form>` + ctx.fns.ui.script({ target: "issues.form" });
}
