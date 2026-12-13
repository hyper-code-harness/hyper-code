/**
 * Returns the colours and text metrics of a sketch diagram theme
 *
 * Use when laying out or drawing a sketch diagram (diagramer.sketch.layout, diagramer.sketch.render) so both use the same font sizes and paddings. Themes: `ibm` (light, IBM-inspired colours), `pastel` (soft fills), `mono` (greys only, for print), `dark`, `samurai` (Health Samurai: red products, blue consumers, grey sources; flat cards without outlines, framed boxes with spaced capital titles, dashed arrows with monospace pill labels).
 * @param opts.theme Colour theme. @default "ibm"
 * @param opts.fontSize Title font size in px; notes, labels and paddings scale from it. @default 16 @minimum 12 @maximum 24
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Colour theme. @default "ibm" */
        theme?: "ibm" | "pastel" | "mono" | "dark" | "samurai";
        /** Title font size in px; notes, labels and paddings scale from it. @default 16 @minimum 12 @maximum 24 */
        fontSize?: number;
    },
): types.diagramer.sketch.Theme {
    const themes: Record<string, Pick<types.diagramer.sketch.Theme, "bg" | "ink" | "muted" | "line" | "tones" | "flat">> = {
        ibm: { bg: "#ffffff", ink: "#161616", muted: "#525252", line: "#393939", tones: {
            neutral: ["#f4f4f4", "#8d8d8d"], blue: ["#edf5ff", "#0f62fe"], purple: ["#f6f2ff", "#8a3ffc"],
            green: ["#defbe6", "#198038"], red: ["#fff1f1", "#da1e28"], yellow: ["#fcf4d6", "#b28600"] } },
        pastel: { bg: "#ffffff", ink: "#2b2b2b", muted: "#6b6b6b", line: "#6b6b6b", tones: {
            neutral: ["#f5f5f4", "#a8a29e"], blue: ["#e0f2fe", "#38bdf8"], purple: ["#f3e8ff", "#c084fc"],
            green: ["#dcfce7", "#4ade80"], red: ["#ffe4e6", "#fb7185"], yellow: ["#fef9c3", "#facc15"] } },
        mono: { bg: "#ffffff", ink: "#111111", muted: "#555555", line: "#222222", tones: {
            neutral: ["#ffffff", "#222222"], blue: ["#f2f2f2", "#222222"], purple: ["#e8e8e8", "#222222"],
            green: ["#f7f7f7", "#222222"], red: ["#dddddd", "#222222"], yellow: ["#eeeeee", "#222222"] } },
        dark: { bg: "#161616", ink: "#f4f4f4", muted: "#a8a8a8", line: "#c6c6c6", tones: {
            neutral: ["#262626", "#6f6f6f"], blue: ["#001d6c", "#4589ff"], purple: ["#31135e", "#a56eff"],
            green: ["#044317", "#42be65"], red: ["#520408", "#fa4d56"], yellow: ["#302400", "#f1c21b"] } },
        samurai: { flat: true, bg: "#ffffff", ink: "#374151", muted: "#4b5563", line: "#9ca3af", tones: {
            neutral: ["#f3f4f6", "#e5e7eb"], blue: ["#e3f0fd", "#4a90e2"], purple: ["#f3effd", "#7c5cd6"],
            green: ["#e9f7ef", "#2f9e5b"], red: ["#fdf3f1", "#e8432e"], yellow: ["#fdf7e6", "#c98a0b"] } },
    };
    const fs = Math.min(24, Math.max(12, opts.fontSize ?? 16));
    return { ...(themes[opts.theme ?? "ibm"] ?? themes.ibm!), fs, small: Math.round(fs * 0.8), padX: Math.round(fs * 1.1), zonePad: fs, zoneHead: Math.round(fs * 2.2) };
}
