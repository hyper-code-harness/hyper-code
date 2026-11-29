/** One selectable thing in a design, resolved from the board sources — what a message about the design is about. */
export type Target = {
    /** Widget id, e.g. `contacts.all.elena`, or `screen.<boardId>` for a board. */
    id: string;
    /** A whole board or one widget inside it. */
    kind: "board" | "widget";
    /** Title of the design (studio.json). */
    design: string;
    /** Workspace-relative folder of the design. */
    folder: string;
    /** Id of the board the target is on. */
    boardId: string;
    /** Caption of that board, e.g. `04 / Контакты`. */
    board: string;
    /** Short visible text of the target. */
    label: string;
    /** Workspace-relative source file of the board. */
    file: string;
    /** Line of `file` where the target's id is written, when it is written there. */
    line?: number;
    /** `<file>:<line>` of the design's part that writes the id, when the board's own file does not. */
    part?: string;
};
