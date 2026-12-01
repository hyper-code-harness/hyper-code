/** Downloads one file of a chat for API clients (mobile app, another Hyper over hypermesh); the file must belong to that chat or appear in its transcript. */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }) {
    return ctx.fns.attachments.response({ id: opts.params.attachment!, agentId: opts.params.id!, method: opts.req.method });
}
