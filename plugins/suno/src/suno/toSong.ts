/**
 * Converts a raw Suno clip into a short song record.
 *
 * Pure helper shared by suno.songs and suno.status.
 * @param opts.clip Clip object as returned by the Suno web API.
 */
export default function (
  _ctx: Context,
  _session: Session | null,
  opts: {
    /** Clip object as returned by the Suno web API. */
    clip: any;
  },
): types.suno.Song {
  const c = opts.clip;
  return {
    id: c.id, title: c.title ?? '', status: c.status, done: c.status === 'complete', failed: c.status === 'error',
    seconds: c.metadata?.duration ?? null, style: c.metadata?.tags ?? '', model: c.major_model_version ?? c.model_name ?? '',
    createdAt: c.created_at ?? '', url: `https://suno.com/song/${c.id}`, error: c.metadata?.error_message ?? null,
  };
}
