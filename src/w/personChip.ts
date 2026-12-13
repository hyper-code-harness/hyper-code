/**
 * Draws a person as a small chip: avatar and name, with an online dot.
 *
 * Reads nothing: the name, the photo and whether the person is here come in as opts (docs/draw-functions.md).
 * @param opts.name Name of the person.
 * @param opts.picture Photo URL; without one the avatar is coloured initials.
 * @param opts.online The person is here now: a running dot after the name.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Name of the person. */
    name: string;
    /** Photo URL; without one the avatar is coloured initials. */
    picture?: string;
    /** The person is here now: a running dot after the name. */
    online?: boolean;
}): string {
    const esc = (v: unknown) => ctx.fns.w.escape({ text: String(v ?? "") });
    if ("userId" in opts) throw new Error("w.personChip: `userId` is gone — the widget reads nothing; pass `name`, `picture` and `online`");
    return `<span class="w-person">${ctx.fns.w.avatar({ name: opts.name, src: opts.picture, size: 20 })}<span>${esc(opts.name)}</span>${opts.online ? ctx.fns.w.dot({ state: "running" }) : ""}</span>`;
}
