/** An arrow of a sketch diagram as plain data, made by diagramer.sketch.arrow; `from` and `to` name pieces by id (or label). */
export type Link = {
    from: string;
    to: string;
    label?: string;
    dashed?: boolean;
    /** Where along the shared span the arrow runs, 0..1. */
    at: number;
    id?: string;
};
