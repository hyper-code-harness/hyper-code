export type DiffLineKind = "add" | "del" | "hunk" | "ctx" | "meta";

export type DiffNote = {
    author?: string;
    text: string;
};

export type DiffLine = {
    kind: DiffLineKind;
    text: string;
    line?: number;
    html?: string;
    notes?: DiffNote[];
};

export type DiffFileEntry = {
    path: string;
    scope: "staged" | "unstaged" | "untracked" | "ref";
    statusLabel: string;
    added: number;
    removed: number;
    openByDefault: boolean;
    viewed?: boolean;
    lines: DiffLine[];
};

export type DiffPageModel = {
    dir: string;
    branch: string;
    title?: string;
    subtitle?: string;
    wrap?: boolean;
    agentId?: string;
    totalFiles: number;
    totalAdded: number;
    totalRemoved: number;
    files: DiffFileEntry[];
    error?: string;
};
