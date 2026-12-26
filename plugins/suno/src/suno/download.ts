import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';

/**
 * Downloads a finished Suno song as mp3 or m4a.
 *
 * Unlocks the song first (suno.unlock), which uses one of the plan's monthly downloads; further downloads of the same
 * song are free. Check suno.account first. Waits up to two minutes while Suno prepares the file.
 * @param opts.id Id of a finished song.
 * @param opts.out Absolute destination path; parent folders are created.
 * @param opts.format Audio format. @default mp3
 */
export default async function (
  ctx: Context,
  _session: Session | null,
  opts: {
    /** Id of a finished song. */
    id: string;
    /** Absolute destination path; parent folders are created. */
    out: string;
    /** Audio format. @default mp3 */
    format?: 'mp3' | 'm4a';
  },
): Promise<{ id: string; path: string; bytes: number }> {
  if (!isAbsolute(opts.out ?? '')) throw new Error('suno.download: out must be an absolute path');
  const format = opts.format ?? 'mp3';
  if (!['mp3', 'm4a'].includes(format)) throw new Error('suno.download: format must be mp3 or m4a');
  const [song] = await ctx.fns.suno.status({ ids: [opts.id] });
  if (!song?.done) throw new Error(`suno.download: song is ${song?.status}, not complete`);
  await ctx.fns.suno.unlock({ id: opts.id });
  let r: any;
  for (let i = 0; i < 40; i++) {
    r = await ctx.fns.suno.api({ path: `/api/download/clip/${opts.id}?format=${format}` });
    if (r?.status !== 'processing') break;
    await Bun.sleep(3000);
  }
  if (!/^https:\/\//.test(r?.download_url ?? '')) throw new Error(`suno.download: no file, status ${r?.status ?? 'unknown'} ${r?.message ?? r?.reason ?? r?.detail ?? ''}`);
  const res = await fetch(r.download_url);
  if (!res.ok) throw new Error(`suno.download: fetch ${res.status}`);
  const data = await res.arrayBuffer();
  if (!data.byteLength) throw new Error('suno.download: empty file');
  await mkdir(dirname(opts.out), { recursive: true });
  await Bun.write(opts.out, data);
  return { id: opts.id, path: opts.out, bytes: data.byteLength };
}
