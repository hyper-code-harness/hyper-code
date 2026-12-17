/** 2. Recording: the mic turns red; the grey tail is the live partial. */
export default async function (ctx: any, d: types.wireframer.Scope): Promise<string> {
    return d.board({ title: "2. Запись", body: await d.parts.composer({ state: "recording", text: "Посмотри как сделан ввод в чатах", partial: "и добавь иконку с микро" }) });
}
