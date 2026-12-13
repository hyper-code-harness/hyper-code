/** Colours and text metrics of a sketch theme, from diagramer.sketch.style; shared by layout and render so sizes and drawing agree. */
export type Theme = {
    bg: string;
    ink: string;
    muted: string;
    line: string;
    /** Flat corporate look (samurai): borderless cards with coloured titles, framed boxes with spaced capital titles, dashed arrows. */
    flat?: boolean;
    tones: Record<types.diagramer.sketch.Tone, [fill: string, stroke: string]>;
    /** Title font size, px. */
    fs: number;
    /** Note and label font size, px. */
    small: number;
    /** Horizontal padding inside a box. */
    padX: number;
    /** Padding inside a zone. */
    zonePad: number;
    /** Height of a zone's title band. */
    zoneHead: number;
};
