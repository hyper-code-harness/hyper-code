/** Ranked file, symbol, or finding target candidate for impact autocomplete. */
export type TargetSuggestion = {
    /** Target string accepted by `codeSafety.impact` (file path or `module::symbol`). */
    target: string;
    /** Suggestion category used for ranking and badge rendering. */
    kind: "file" | "symbol" | "finding";
    /** Optional short context tag (e.g. finding severity/count or symbol kind). */
    meta?: string;
};
