/**
 * Reads the state of Suno songs by id.
 *
 * Use after suno.create until every song is done or failed. Read-only.
 * @param opts.ids Song ids returned by suno.create or suno.songs.
 */
export default async function (
  ctx: Context,
  _session: Session | null,
  opts: {
    /** Song ids returned by suno.create or suno.songs. */
    ids: string[];
  },
): Promise<types.suno.Song[]> {
  if (!opts.ids?.length || opts.ids.some(id => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error('suno.status: invalid ids');
  return Promise.all(opts.ids.map(async id => ctx.fns.suno.toSong({ clip: await ctx.fns.suno.api({ path: `/api/clip/${id}` }) })));
}
