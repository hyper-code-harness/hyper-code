/** A routed connection from diagramer.draw.link or fan: polylines in absolute grid steps (1 step = 8 px), with the pieces it joins (check ignores them when looking for crossings). */
export type Wire = {
    segs: Array<{ pts: Array<[number, number]>; arrow: boolean }>;
    from: types.diagramer.draw.Piece;
    to: types.diagramer.draw.Piece[];
    label?: string;
    labelAt?: [number, number];
    /** Label text anchor; start when absent. */
    labelAnchor?: "start" | "middle";
    dashed?: boolean;
    /** Arrow head at the start too. */
    both?: boolean;
    id?: string;
    /** Full widget id taken verbatim as data-widget-id. */
    widgetId?: string;
};
