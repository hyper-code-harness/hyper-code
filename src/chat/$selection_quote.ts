// Built-in selection button: quote the selected text into the message box as Markdown ("> " lines).
export default {
    label: "Quote",
    icon: "quotes",
    order: 10,
    run: (_ctx: Context, _session: Session | null, input: types.chat.ChatActionInput): types.chat.ChatActionResult => {
        const lines = String(input.text).replace(/\r\n?/g, "\n").trim().split("\n");
        return { composer: { insert: lines.map(line => line.trim() ? `> ${line}` : ">").join("\n") + "\n\n" } };
    },
} satisfies types.chat.ChatAction;
