/** 3. Done: the text is in the field, editable; sent only by Enter. */
export default async function (ctx: any, d: types.wireframer.Scope): Promise<string> {
    return d.board({ title: "3. Текст готов", body: await d.parts.composer({ state: "draft", text: "Посмотри как сделан ввод в чатах и добавь иконку с микрофоном." }) });
}
