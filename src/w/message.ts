/**
 * Draws one chat message: the person's (a dark bubble on the right), the agent's (Markdown right on the page),
 * another agent's (with its icon and name) or a system line — with attachments, time, quiet marks after the time
 * and its own right-click menu (w.menu with contextOf: copy the text, delete, …).
 * @param opts.role Who speaks.
 * @param opts.html Trusted body HTML (rendered markdown for agents, escaped text for people).
 * @param opts.id Element id of the message (e.g. m-12): the chat scrolls to it and its right-click menu is bound to it.
 * @param opts.author Name shown for people and other agents.
 * @param opts.authorHref The author's name links here (another agent's chat).
 * @param opts.meta Quiet text after the name (hop count, on whose behalf).
 * @param opts.avatar Trusted avatar HTML for people and other agents (w.avatar).
 * @param opts.ts Time of the message, ms since epoch.
 * @param opts.trail Trusted HTML of quiet marks after the time (w.dot, w.tooltip).
 * @param opts.attachments Images and files under the text.
 * @param opts.actions Items of the message's right-click menu (w.menu items); { action: "copy-text" } copies the message text. Needs id.
 * @param opts.marks Automation markers on the message (w.marks), e.g. { "agent-message": "at" }.
 * @param opts.caption One quiet line under the text saying what the message is about (the thing a form was opened on).
 * @param opts.captionTitle Tooltip of the caption, e.g. the precise source.
 * @param opts.copyText Exact plain or Markdown source text copied by the hover Copy button and prefilled by Edit.
 * @param opts.editUrl Fork endpoint (`POST /agent/:id/message/:idx/fork`) for inline editing a user message.
 * @param opts.branch Sibling branch navigation (`< current / total >`) shown inline when total >= 2.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Who speaks. */
    role: "user" | "agent" | "peer" | "system";
    /** Trusted body HTML (rendered markdown for agents, escaped text for people). */
    html: string;
    /** Element id of the message (e.g. m-12): the chat scrolls to it and its right-click menu is bound to it. */
    id?: string;
    /** Name shown for people and other agents. */
    author?: string;
    /** The author's name links here (another agent's chat). */
    authorHref?: string;
    /** Quiet text after the name (hop count, on whose behalf). */
    meta?: string;
    /** Trusted avatar HTML for people and other agents (w.avatar). */
    avatar?: string;
    /** Time of the message, ms since epoch. */
    ts?: number;
    /** Trusted HTML of quiet marks after the time (w.dot, w.tooltip). */
    trail?: string;
    /** Images and files under the text. */
    attachments?: Array<{ url: string; name: string; image?: boolean }>;
    /** Items of the message's right-click menu (w.menu items); { action: "copy-text" } copies the message text. Needs id. */
    actions?: Array<"-" | { label: string; icon?: string; keys?: string; action?: types.w.Action; danger?: boolean }>;
    /** Automation markers on the message (w.marks), e.g. { "agent-message": "at" }. */
    marks?: Record<string, string | number | boolean | null | undefined>;
    /** One quiet line under the text saying what the message is about (the thing a form was opened on). */
    caption?: string;
    /** Tooltip of the caption, e.g. the precise source. */
    captionTitle?: string;
    /** Exact plain or Markdown source text copied by the hover Copy button and prefilled by Edit. */
    copyText?: string;
    /** Fork endpoint (`POST /agent/:id/message/:idx/fork`) for inline editing a user message. */
    editUrl?: string;
    /** Sibling branch navigation (`< current / total >`) shown inline when total >= 2. */
    branch?: { current: number; total: number; prevHref?: string | null; nextHref?: string | null };
}): string {
    const esc = (v: unknown) => ctx.fns.w.escape({ text: String(v ?? "") });
    const id = opts.id ? String(opts.id).replace(/[^a-zA-Z0-9_-]/g, "-") : "";
    const time = opts.ts ? ctx.fns.w.time({ ts: opts.ts }) : "";
    const files = (opts.attachments ?? []).map(a => ({ ...a, url: ctx.fns.w.safeUrl({ url: a.url, image: !!a.image }) })).filter(a => a.url).map(a => a.image
        ? `<a class="w-attach-img" href="${esc(a.url)}" target="_blank" rel="noopener"><img src="${esc(a.url)}" alt="${esc(a.name)}" loading="lazy"></a>`
        : `<a class="w-attach-file" href="${esc(a.url)}" target="_blank" rel="noopener">${ctx.fns.w.icon({ name: "file", size: 14 })}<span>${esc(a.name)}</span></a>`).join("");
    const href = opts.authorHref ? ctx.fns.w.safeUrl({ url: opts.authorHref }) : "";
    const name = href ? `<a href="${esc(href)}">${esc(opts.author)}</a>` : esc(opts.author);
    const author = opts.author && opts.role !== "agent"
        ? `<div class="w-msg-author" data-no-copy>${name}${opts.meta ? `<span class="w-msg-author-meta">${esc(opts.meta)}</span>` : ""}</div>`
        : "";
    // Telegram-style: the marks and the time sit at the end of the last line of text, not on a row of their own;
    // inside the final paragraph when the text ends with one, so they share its line.
    const meta = time || opts.trail ? `<span class="w-msg-meta" data-no-copy>${opts.trail ?? ""}${time}</span>` : "";
    const body = /<\/p>\s*$/.test(opts.html) ? opts.html.replace(/<\/p>\s*$/, `${meta}</p>`) : opts.html + meta;
    const text = opts.role === "agent"
        ? `<div class="w-msg-text w-markdown" data-size="regular" data-copy-text>${body}</div>`
        : `<div class="w-msg-text" data-copy-text>${body}</div>`;
    const caption = opts.caption ? `<div class="w-msg-caption" data-no-copy${opts.captionTitle ? ` title="${esc(opts.captionTitle)}"` : ""}>${esc(opts.caption)}</div>` : "";
    const menu = id && opts.actions?.length ? ctx.fns.w.menu({ id: `${id}-menu`, label: "Message actions", contextOf: `#${id}`, items: opts.actions }) : "";
    const marks = opts.marks ? ctx.fns.w.marks(opts.marks) : "";

    const canCopy = (opts.role === "user" || opts.role === "agent") && opts.copyText !== undefined;
    const safeEditUrl = opts.role === "user" && opts.editUrl ? ctx.fns.w.safeUrl({ url: opts.editUrl }) : "";
    const showBranch = Boolean(opts.branch && opts.branch.total >= 2);
    let foot = "";
    if (canCopy || safeEditUrl || showBranch) {
        const who = opts.role === "user" ? "user" : "assistant";
        const suffix = id ? ` ${id}` : "";
        let branchHtml = "";
        if (showBranch && opts.branch) {
            const cur = opts.branch.current;
            const total = opts.branch.total;
            const prevHref = opts.branch.prevHref ? ctx.fns.w.safeUrl({ url: opts.branch.prevHref }) : "";
            const nextHref = opts.branch.nextHref ? ctx.fns.w.safeUrl({ url: opts.branch.nextHref }) : "";
            const prevControl = prevHref
                ? `<a class="w-msg-branch-btn" href="${esc(prevHref)}" data-msg-branch-nav data-branch-dir="prev" aria-label="Previous branch (${cur - 1} of ${total})" title="Previous branch">${ctx.fns.w.icon({ name: "caret-left", size: 12 })}</a>`
                : `<button type="button" class="w-msg-branch-btn" data-branch-dir="prev" aria-label="Previous branch" aria-disabled="true" disabled>${ctx.fns.w.icon({ name: "caret-left", size: 12 })}</button>`;
            const nextControl = nextHref
                ? `<a class="w-msg-branch-btn" href="${esc(nextHref)}" data-msg-branch-nav data-branch-dir="next" aria-label="Next branch (${cur + 1} of ${total})" title="Next branch">${ctx.fns.w.icon({ name: "caret-right", size: 12 })}</a>`
                : `<button type="button" class="w-msg-branch-btn" data-branch-dir="next" aria-label="Next branch" aria-disabled="true" disabled>${ctx.fns.w.icon({ name: "caret-right", size: 12 })}</button>`;
            branchHtml = `<nav class="w-msg-branch" aria-label="Message branches${esc(suffix)}" data-msg-branch>${prevControl}<span class="w-msg-branch-count" data-msg-branch-count>${cur} / ${total}</span>${nextControl}</nav>`;
        }
        let actionsHtml = "";
        if (canCopy || safeEditUrl) {
            const copyBtn = canCopy
                ? `<span class="w-msg-copy-wrap"><button type="button" class="w-msg-action" data-msg-copy aria-label="${esc(`Copy ${who} message${suffix}`)}" title="Copy">${ctx.fns.w.icon({ name: "copy", size: 12 })}<i class="w-icon ph ph-check w-msg-copy-check" data-size="12" aria-hidden="true"></i></button><span class="w-msg-copy-tip" role="status"></span></span>`
                : "";
            const editBtn = safeEditUrl
                ? `<button type="button" class="w-msg-action" data-msg-edit data-fork-url="${esc(safeEditUrl)}" aria-label="${esc(`Edit ${who} message${suffix}`)}" title="Edit">${ctx.fns.w.icon({ name: "pencil-simple", size: 12 })}</button>`
                : "";
            actionsHtml = `<div class="w-msg-actions" role="group" aria-label="Message actions" data-msg-actions>${copyBtn}${editBtn}</div>`;
        }
        const sourceAttr = opts.copyText !== undefined ? ` data-msg-source="${esc(opts.copyText)}"` : "";
        foot = `<div class="w-msg-foot" data-no-copy${sourceAttr}>${branchHtml}${actionsHtml}</div>`;
    }

    return `<div${id ? ` id="${id}"` : ""} class="w-msg" data-role="${opts.role}"${marks ? " " + marks : ""}>${opts.role === "peer" ? (opts.avatar ?? "") : ""}<div class="w-msg-body">${author}${files ? `<div class="w-msg-files">${files}</div>` : ""}${text}${caption}</div>${opts.role === "user" ? (opts.avatar ?? "") : ""}${foot}${menu}</div>`;
}
