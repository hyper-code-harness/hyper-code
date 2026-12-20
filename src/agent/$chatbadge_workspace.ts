// Chat header badge: the chat's working folder (icon + compact path label); the full path is in the tooltip
// and the title of the file viewer it opens (host:path for a remote one).
const MAX_LABEL_DIR_LEN = 32;

function shortDir(dir: string, home: string): string {
    let text = dir.length > 1 ? dir.replace(/\/+$/, "") || "/" : dir;
    const trimmedHome = home.replace(/\/+$/, "");
    if (trimmedHome && (text === trimmedHome || text.startsWith(`${trimmedHome}/`))) {
        text = `~${text.slice(trimmedHome.length)}`;
    }
    if (text.length <= MAX_LABEL_DIR_LEN) return text;
    const isHome = text.startsWith("~/");
    const segments = (isHome ? text.slice(2) : text).split("/").filter(Boolean);
    if (segments.length > 2) {
        const tailTwo = `…/${segments.slice(-2).join("/")}`;
        if (tailTwo.length <= MAX_LABEL_DIR_LEN) return tailTwo;
    }
    if (segments.length >= 2) {
        return `…/${segments[segments.length - 1]}`;
    }
    return text;
}

export default {
    order: 10,
    render(ctx: Context, _session: Session | null, view: types.chat.RenderContext): types.chat.Item | null {
        const dir = String(view.agent.workspaceDir ?? "").trim();
        if (!dir) return null;
        const host = String(view.agent.workspaceHost ?? "").trim();
        const home = host ? "" : String(ctx?.env?.HOME ?? process.env.HOME ?? "").trim();
        const short = shortDir(dir, home);
        return {
            icon: host ? "ph-hard-drives" : "ph-folder-open",
            label: host ? `${host}:${short}` : short,
            title: host ? `Remote files · ${host}:${dir}` : `Files · ${dir}`,
            popup: { method: "ui.previewFile", params: { path: dir, ...(host ? { host } : {}), mode: "auto", title: host ? `${host}:${dir}` : dir } },
        };
    },
} satisfies types.chat.Badge;
