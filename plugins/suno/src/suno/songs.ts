/**
 * Lists songs of the signed-in Suno account, newest first, 20 per page.
 *
 * Read-only.
 * @param opts.page Page number from 0. @default 0
 */
export default async function (
  ctx: Context,
  _session: Session | null,
  opts: {
    /** Page number from 0. @default 0 */
    page?: number;
  },
): Promise<types.suno.Song[]> {
  const page = opts.page ?? 0;
  if (!Number.isInteger(page) || page < 0) throw new Error('suno.songs: page must be 0 or more');
  const r: any = await ctx.fns.suno.api({ path: `/api/feed/v2?page=${page}` });
  return (r.clips ?? []).map((clip: any) => ctx.fns.suno.toSong({ clip }));
}
