/**
 * Draws the pending-message queue tray above the composer from its model.
 *
 * The pure half of agent.queueTray (docs/draw-functions.md): it reads nothing, formats nothing and
 * decides nothing. Returns an empty string when there are no queued items so the outer live region
 * collapses without shifting layout.
 * @param opts.agentId Chat whose queue actions the buttons address.
 * @param opts.heading Header text, e.g. "Queued · 2".
 * @param opts.hint Optional compact keyboard shortcut hint shown on the right of the header.
 * @param opts.steerAllLabel Optional accessible label for the header "Steer all" button when 2+ items are queued.
 * @param opts.items Queued follow-up items in FIFO order.
 */
export default function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Chat whose queue actions the buttons address. */
        agentId: string;
        /** Header text, e.g. "Queued · 2". */
        heading: string;
        /** Optional compact keyboard shortcut hint shown on the right of the header. */
        hint?: string;
        /** Accessible label for the header "Steer all" button when 2+ items are queued. */
        steerAllLabel?: string;
        /** Queued follow-up items in FIFO order. */
        items: Array<{
            /** Stable queued item identifier. */
            id: string;
            /** Truncated single-line preview shown in the row. */
            preview: string;
            /** Full single-line text shown in the row tooltip. */
            fullText: string;
            /** Original text loaded into the composer when editing. */
            rawText?: string;
            /** Optional compact file suffix when the item has both text and attachments. */
            attachmentsLabel?: string;
            /** Disambiguated accessible name for the Edit button. */
            editLabel?: string;
            /** Disambiguated accessible name for the Steer button, starting with "Steer". */
            steerLabel: string;
            /** Disambiguated accessible name for the Remove button. */
            removeLabel: string;
        }>;
    },
): string {
    if (!opts.items.length) return "";
    const esc = (v: unknown) => ctx.fns.w.escape({ text: String(v ?? "") });
    const w = ctx.fns.w;
    const agentPath = encodeURIComponent(opts.agentId);
    const rows = opts.items.map((item) => {
        const itemPath = encodeURIComponent(item.id);
        const editLabel = item.editLabel ?? `Edit queued message: ${item.preview}`;
        const steerBtn = w.pressable({
            html: `${w.icon({ name: "lightning", size: 12 })}<span>Steer</span>`,
            label: item.steerLabel,
            title: "Send now and steer the active turn (⌘⇧Enter / Ctrl+Shift+Enter steers oldest)",
            action: { post: `/agent/${agentPath}/queue/${itemPath}/steer`, swap: "none" },
            marks: { action: "queue-steer", entity: "queue-item", id: item.id },
            attrs: { "data-label": "" },
            class: "w-queue-act",
        });
        const editBtn = w.pressable({
            html: w.icon({ name: "pencil-simple", size: 12 }),
            label: editLabel,
            marks: { action: "queue-edit", entity: "queue-item", id: item.id },
            class: "w-queue-act",
        });
        const removeBtn = w.pressable({
            html: w.icon({ name: "x", size: 12 }),
            label: item.removeLabel,
            action: { post: `/agent/${agentPath}/queue/${itemPath}/remove`, swap: "none" },
            marks: { action: "queue-remove", entity: "queue-item", id: item.id },
            attrs: { "data-tone": "danger" },
            class: "w-queue-act",
        });
        const meta = item.attachmentsLabel ? `<span class="w-queue-meta">${esc(item.attachmentsLabel)}</span>` : "";
        return `<li class="w-queue-item" data-queue-item="${esc(item.id)}" data-queue-text="${esc(item.rawText ?? item.fullText)}">`
            + `<span class="w-queue-lead" aria-hidden="true">${w.icon({ name: "arrow-elbow-down-right", size: 12 })}</span>`
            + `<span class="w-queue-text" title="${esc(item.fullText)}">${esc(item.preview)}</span>`
            + meta
            + `<span class="w-queue-actions">${steerBtn}${editBtn}${removeBtn}</span>`
            + `</li>`;
    }).join("");
    const hint = opts.hint ? `<span class="w-queue-hint">${esc(opts.hint)}</span>` : "";
    const steerAllBtn = opts.items.length >= 2
        ? `<span class="w-queue-actions">${w.pressable({
            html: `${w.icon({ name: "lightning", size: 12 })}<span>Steer all</span>`,
            label: opts.steerAllLabel ?? `Steer all ${opts.items.length} queued messages`,
            title: "Combine and steer all queued messages now",
            action: { post: `/agent/${agentPath}/queue/steer-all`, swap: "none" },
            marks: { action: "queue-steer-all", entity: "queue" },
            attrs: { "data-label": "", "data-queue-steer-all": "", "hx-disabled-elt": "this" },
            class: "w-queue-act",
        })}</span>`
        : "";
    const headRight = hint || steerAllBtn ? `<span class="w-queue-head-actions">${hint}${steerAllBtn}</span>` : "";
    return `<div class="w-queue-tray" data-queue-tray>`
        + `<div class="w-queue-head"><span class="w-queue-title">${w.icon({ name: "queue", size: 12 })}<span>${esc(opts.heading)}</span></span>${headRight}</div>`
        + `<ol class="w-queue-list" role="list">${rows}</ol>`
        + `</div>`;
}
