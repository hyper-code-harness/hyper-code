/**
 * Renders an anchored composer popup (same widget as Wireframer) for commenting
 * on a git diff line and submitting it to the active agent.
 * @param opts.path Repository-relative file path.
 * @param opts.line Line number in the diff.
 * @param opts.snippet Code line preview.
 * @param opts.agentId Target agent identifier.
 */
export default function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Repository-relative file path. */
        path: string;
        /** Line number in the diff. */
        line: number;
        /** Code line preview. */
        snippet?: string;
        /** Target agent identifier. */
        agentId?: string;
    },
): string {
    const w = ctx.fns.w;
    const esc = (s: unknown) => w.escape({ text: String(s ?? "") });
    const params = {
        path: opts.path,
        line: opts.line,
        snippet: opts.snippet ?? "",
        ...(opts.agentId ? { agentId: opts.agentId } : {}),
        requestId: crypto.randomUUID(),
    };
    const about = `${opts.path}:${opts.line}`;
    const snippet = String(opts.snippet ?? "").trim();

    const html = w.composer({
        popup: { method: "git.sendComment", params },
        placeholder: "Что поправить или проверить на этой строчке?",
        hint: "↵ отправить · ⇧↵ перенос · Esc закрыть",
        maxlength: 2000,
        above: `<span class="w-composer-about" title="${esc(snippet || about)}">${esc(about)}</span>`,
        below: `<div class="w-composer-error" role="status" data-popup-error hidden></div>`,
        attrs: { "data-popup-stay": true, "data-form": "git-comment", "aria-label": "Комментарий к diff" },
    });

    return ctx.fns.ui.popupContent({
        title: "Комментарий к строке",
        kind: "anchored",
        html,
    });
}
