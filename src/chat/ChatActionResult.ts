// What a chat action may ask the chat to do; every field is optional.
export type ChatActionResult = {
    /** Insert this text into the message box at the caret. */
    composer?: { insert: string };
    /** Put this text on the clipboard. */
    clipboard?: string;
    /** Open this on the canvas (canvas.show args). */
    canvas?: Record<string, unknown>;
    /** A short corner notification. */
    notice?: string;
};
