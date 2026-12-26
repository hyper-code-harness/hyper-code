/**
 * Unlocks a Suno song for download, using one of the plan's monthly downloads.
 *
 * Same as "Unlock & Download" on the site. A song stays unlocked: repeating the call does not spend another download.
 * @param opts.id Id of a finished song.
 */
export default async function (
  ctx: Context,
  _session: Session | null,
  opts: {
    /** Id of a finished song. */
    id: string;
  },
): Promise<{ id: string; alreadyUnlocked: boolean; spent: boolean }> {
  const [song] = await ctx.fns.suno.status({ ids: [opts.id] }); // also signs the tab in again when the session expired
  if (!song?.done) throw new Error(`suno.unlock: song is ${song?.status}, not complete`);
  const r = (await ctx.fns.browser.evaluate({ session: 'suno-auto', awaitPromise: true, expression: `(async()=>{const ck=n=>{const c=document.cookie.split('; ').find(x=>x.startsWith(n+'='));return c?decodeURIComponent(c.slice(n.length+1)):''};
const r=await fetch('/a/api/download/authorize',{method:'POST',headers:{authorization:'Bearer '+ck('__session'),'device-id':ck('suno_device_id'),'content-type':'application/json'},body:JSON.stringify({item_id:${JSON.stringify(opts.id)},item_type:'clip'})});
const t=await r.text();let body;try{body=JSON.parse(t)}catch{body=t.slice(0,300)}return {status:r.status,body}})()` })) as { status: number; body: any };
  if (r.status >= 400 || !r.body?.ok) throw new Error(`suno.unlock: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return { id: opts.id, alreadyUnlocked: !!r.body.already_unlocked, spent: !!r.body.credit_deducted };
}
