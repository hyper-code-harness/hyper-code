/**
 * Shows one issue Linear-style: title, description, sub-issues, activity with comments, a comment box, and the
 * properties (status, priority, assignees, labels, due, links) you can change in place
 *
 * Opens in a canvas tab (`/rpc/issues.issueView?{"key":"HYP-42"}`) and as a page; refreshes itself on every change.
 * When an assigned agent is running, a banner links to its chat.
 * @view
 * @live issues
 * @param opts.key Visible issue key such as `HYP-42`.
 * @param opts.host Drawn inside the drawer of this view (`issues.drawer`): no breadcrumbs, links open other issues in the same drawer.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Visible issue key such as `HYP-42`. */
    key: string;
    /** Drawn inside the drawer of this view (`issues.drawer`): no breadcrumbs, links open other issues in the same drawer. */
    host?: { fn: string; params: Record<string, unknown> };
}): Promise<string> {
    const ico = ctx.fns.issues.icons({});
    const { esc } = ico;
    const issue = await ctx.fns.issues.get({ key: opts.key });
    const project = await ctx.fns.issues.project({ project: issue.projectId });
    const feed = await ctx.fns.issues.activity({ key: issue.key });
    const subs = issue.children.length ? await ctx.fns.issues.list({ parent: issue.key, category: undefined, limit: 200 }) : [];
    const people = await ctx.fns.issues.people({ refs: [...issue.assignees, issue.createdBy, ...feed.map(f => f.actor), ...subs.flatMap(s => s.assignees)] });
    const open = (key: string) => ctx.fns.issues.opener({ key, host: opts.host });
    const csrf = `hx-headers='js:{"x-csrf-token": document.querySelector("meta[name=csrf-token]")?.content || ""}'`;
    const post = (what: string) => `hx-post="/issues/${esc(issue.key)}/${what}" hx-swap="none" ${csrf}`;
    const name = (ref: string) => esc(people[ref]?.name ?? ref);

    const runner = issue.assignees.map(a => people[a]).find(p => p?.kind === "agent" && p.running);
    const banner = runner ? `<div class="is-banner">${ico.actor(runner, 24)}<span><b>${esc(runner.name)}</b> is working on it</span><a href="/agent/${esc(runner.ref.slice(6))}" target="_blank">Open chat →</a></div>` : "";
    const subRows = subs.map(s => `<a class="is-row is-sub" ${open(s.key)}>${ico.status(s.category)}<span class="is-key">${esc(s.key)}</span><span class="is-row-title">${esc(s.title)}</span>${s.assignees.map(a => ico.actor(people[a])).join("")}</a>`).join("");
    const files = await ctx.fns.issues.attachments({ key: issue.key });
    const done = subs.filter(s => s.category === "done").length;

    const describe = (c: { kind: string; data: any }) => {
        const d = c.data ?? {};
        switch (c.kind) {
            case "created": return "created the issue";
            case "status": return `moved ${esc(d.from)} → ${esc(d.to)}`;
            case "priority": return `set priority ${esc(ico.priorities[d.to] ?? d.to)}`;
            case "title": return `renamed to “${esc(d.to)}”`;
            case "body": return "edited the description";
            case "assignee.add": return `assigned <b>${name(d.who)}</b>`;
            case "assignee.remove": return `unassigned <b>${name(d.who)}</b>`;
            case "label.add": return `added label <span class="is-label">${esc(d.label)}</span>`;
            case "label.remove": return `removed label ${esc(d.label)}`;
            case "due": return d.to ? `set due ${esc(String(d.to).slice(0, 10))}` : "cleared the due date";
            case "parent": return d.to ? `made it a sub-issue of ${esc(d.to)}` : "removed the parent";
            case "link.add": return `linked: ${esc(d.direction === "in" ? `${d.key} ${d.kind}` : d.kind)} ${esc(d.direction === "in" ? "this" : d.key)}`;
            case "link.remove": return `removed link ${esc(d.kind)} ${esc(d.key)}`;
            case "attachment.add": return `attached <b>${esc(d.name)}</b>`;
            case "attachment.remove": return `removed file ${esc(d.name)}`;
            case "archived": return "archived it";
            case "restored": return "restored it";
            default: return esc(c.kind);
        }
    };
    const md = async (source: string) => await ctx.fns.w.markdown({ source, size: "compact" });
    const bodies = await Promise.all(feed.map(async f => f.kind === "comment" && !f.deleted ? await ctx.fns.issues.linkRefs({ html: await md(f.body ?? ""), host: opts.host }) : ""));
    const timeline = feed.map((f, n) => f.kind === "comment"
        ? `<div class="is-comment"><div class="is-comment-head">${ico.actor(people[f.actor])}<b>${name(f.actor)}</b><span class="is-muted" title="${esc(f.at)}">${esc(ico.when(f.at))}</span></div><div class="is-comment-body">${f.deleted ? '<i class="is-muted">deleted</i>' : bodies[n]}</div></div>`
        : `<div class="is-event"><span class="is-event-dot">${ico.actor(people[f.actor])}</span><span><b>${name(f.actor)}</b> ${(f.changes ?? []).map(describe).join(" · ")} <span class="is-muted">· ${esc(ico.when(f.at))}</span></span></div>`).join("");

    const kb = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;
    const fileInput = `is-attach-${esc(issue.key)}`;
    const clip = `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M13 7.5 8.2 12.3a3 3 0 0 1-4.3-4.3l5-5a2 2 0 0 1 2.9 2.9L7 10.7a1 1 0 0 1-1.5-1.4L10 4.8"/></svg>`;
    const cal = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2.5" y="3.5" width="11" height="10" rx="2"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/></svg>`;
    const filesBlock = `<form class="is-attach" hx-post="/issues/${esc(issue.key)}/attach" hx-encoding="multipart/form-data" hx-swap="none" ${csrf} hx-trigger="change">`
        + `<input type="file" id="${fileInput}" name="files" multiple hidden>`
        + (files.length ? `<div class="is-files">` + files.map(f => `<span class="is-file">${f.image ? `<img src="${esc(f.raw)}" alt="">` : `<span class="is-file-ico">📄</span>`}<a href="${esc(f.href)}" data-canvas-open="tab">${esc(f.name)}</a><span class="is-muted">${kb(f.size)}</span>`
            + `<button class="is-x" name="removeFiles" value="${esc(f.name)}" hx-post="/issues/${esc(issue.key)}/attach" hx-encoding="multipart/form-data" hx-swap="none" ${csrf} hx-confirm="Delete ${esc(f.name)}?" title="Delete">×</button></span>`).join("") + `</div>` : "")
        + `</form>`;
    const main = `<div class="is-main" data-drop>`
        + `<input class="is-title is-title-input" name="title" value="${esc(issue.title)}" aria-label="Title" required ${post("update")} hx-trigger="change">${banner}`
        + `<div class="is-desc" data-desc tabindex="0" title="Click to edit">${issue.body ? await md(issue.body) : '<span class="is-muted">Add description…</span>'}</div>`
        + `<textarea class="is-desc-input" name="body" hidden placeholder="Add description… (Markdown)" aria-label="Description" ${post("update")} hx-trigger="change">${esc(issue.body)}</textarea>`
        + filesBlock
        + `<div class="is-section-head">Sub-issues${subs.length ? ` <span class="is-muted">${done} / ${subs.length}</span>` : ""}</div>${subRows ? `<div>${subRows}</div>` : ""}`
        + `<form class="is-inline is-sub-add" ${post("update")} hx-on::after-request="if(event.detail.successful)this.reset()"><input name="subTitle" placeholder="＋ Add sub-issue…" aria-label="New sub-issue title"></form>`
        + `<div class="is-section-head is-activity-head">Activity</div><div class="is-timeline">${timeline}</div>`
        + `<form class="is-comment-form" data-mention="/issues/mention?key=${esc(encodeURIComponent(issue.key))}" ${post("comment")} hx-on::after-request="if(event.detail.successful)this.reset()">`
        + `<textarea name="body" rows="1" placeholder="Leave a comment…  @ person or agent · # issue" required></textarea>`
        + `<div class="is-ppick-list is-mention-list" role="listbox" hidden></div>`
        + `<div class="is-compose-foot"><label class="is-clip" for="${fileInput}" title="Attach files (or drop them on the issue)" aria-label="Attach files">${clip}</label>`
        + `<button class="is-send" type="submit" title="Comment (⌘↵)" aria-label="Comment">↑</button></div></form>`
        + `</div>`;

    const due = issue.dueAt ? new Date(issue.dueAt).toISOString().slice(0, 10) : "";
    const dueField = `<label class="is-due${due ? "" : " is-unset"}">${cal}<span>${due ? esc(new Date(issue.dueAt!).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })) : "Set due date"}</span>`
        + `<input class="is-due-input" type="date" name="due" value="${esc(due)}" aria-label="Due date" ${post("update")} hx-trigger="change"></label>`;
    const select = (field: string, options: Array<[string, string]>, value: string) => `<select name="${field}" ${post("update")} hx-trigger="change">${options.map(([v, l]) => `<option value="${esc(v)}"${v === value ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
    const cat = project.statuses.find(s => s.name === issue.status)?.category ?? "todo";
    const assignees = issue.assignees.map(a => `<span class="is-chip">${ico.actor(people[a])}${name(a)}<button class="is-x" name="removeAssignees" value="${esc(a)}" ${post("update")} title="Remove">×</button></span>`).join("")
        + `<div class="is-ppick is-ppick-inline" data-ppick="direct"><input class="is-ppick-q" type="text" name="q" placeholder="＋ Assign…" autocomplete="off" aria-label="Assign"`
        + ` hx-get="/issues/people?key=${esc(encodeURIComponent(issue.key))}" hx-trigger="input changed delay:150ms, focus" hx-target="next .is-ppick-list" hx-swap="innerHTML">`
        + `<div class="is-ppick-list" role="listbox" hidden></div></div>`;
    const labels = issue.labels.map(l => `<span class="is-label">${esc(l)}<button class="is-x" name="removeLabels" value="${esc(l)}" ${post("update")} title="Remove">×</button></span>`).join("")
        + `<form ${post("update")} class="is-inline" hx-on::after-request="this.reset()"><input name="addLabels" placeholder="＋ Add label" size="9" aria-label="Add label"></form>`;
    const links = issue.links.map(l => `<span class="is-chip"><a class="is-link" ${open(l.key)}>${esc(l.direction === "out" ? l.kind : l.kind === "blocks" ? "blocked by" : l.kind)} <span class="is-key">${esc(l.key)}</span></a>`
        + `<button class="is-x" name="unlinkTo" value="${esc(`${l.kind}:${l.key}:${l.direction}`)}" ${post("update")} title="Remove link">×</button></span>`).join("")
        + `<form ${post("update")} class="is-inline is-link-add" hx-on::after-request="if(event.detail.successful)this.reset()"><select name="linkKind" aria-label="Link kind">`
        + `<option value="relates">relates</option><option value="blocks">blocks</option><option value="blocked-by">blocked by</option><option value="duplicates">duplicates</option></select>`
        + `<input name="linkTo" placeholder="＋ KEY-1" size="7" aria-label="Linked issue key"></form>`;
    const parentField = `<form ${post("update")} class="is-inline">`
        + (issue.parentKey ? `<a class="is-link is-key" ${open(issue.parentKey)}>${esc(issue.parentKey)}</a><button class="is-x" name="parent" value="" title="Remove parent">×</button>` : `<input name="parent" placeholder="＋ Set parent" size="11" aria-label="Parent issue key">`)
        + `</form>`;
    const prop = (k: string, v: string) => `<div class="is-prop" title="${k}"><span>${v}</span></div>`;
    const section = (k: string, body: string) => `<div class="is-aside-sec"><div class="is-aside-head">${k}</div>${body}</div>`;
    const aside = `<div class="is-aside">`
        + section("Properties", prop("Status", ico.status(cat) + select("status", project.statuses.map(s => [s.name, s.name]), issue.status))
            + prop("Priority", ico.priority(issue.priority) + select("priority", ico.priorities.map((l, i) => [String(i), l]), String(issue.priority)))
            + prop("Assignees", assignees)
            + prop("Due date", dueField))
        + section("Labels", prop("Labels", labels))
        + section("Parent", prop("Parent", parentField))
        + section("Relations", prop("Links", links))
        + `<div class="is-aside-sec"><button class="is-btn-quiet" name="archive" value="${issue.archivedAt ? "restore" : "archive"}" ${post("update")}${issue.archivedAt ? "" : ` hx-confirm="Archive ${esc(issue.key)}?"`}>${issue.archivedAt ? "Restore issue" : "Archive issue"}</button></div>`
        + `</div>`;
    const author = ctx.fns.issues.authorLink({ person: people[issue.createdBy], at: issue.createdAt });
    const crumbs = `<div class="is-toolbar is-issue-head"><a class="is-muted" href="${esc(ctx.fns.rpc.url({ fn: "issues.boardView", params: { project: project.key } }))}" data-canvas-open="replace">${esc(project.title)} ›</a><span class="is-key">${esc(issue.key)}</span>`
        + (issue.archivedAt ? `<span class="is-chip">archived</span>` : "") + author + `<span class="is-grow"></span></div>`;
    return `<div class="is-view${opts.host ? " is-in-drawer" : ""}">${opts.host ? "" : crumbs}<div class="is-page">${main}${aside}</div></div>`
        + ctx.fns.ui.script({ target: "issues.form" });
}
