/** 1. Rest: a quiet mic icon before send. */
export default async function (ctx: any, d: types.wireframer.Scope): Promise<string> {
    return d.board({ title: "1. Покой", body: await d.parts.composer({ state: "idle" }) });
}
