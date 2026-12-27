/**
 * Calls a Suno web API endpoint with the signed-in Chrome session.
 *
 * Low-level helper for the other suno.* functions: runs fetch inside the background suno.com tab with the page's own
 * session. GET only, so it cannot spend credits by generating. Reloads the page once when the session expired.
 * @param opts.path Path starting with /api/, e.g. /api/billing/info/.
 */
export default async function (
  ctx: Context,
  _session: Session | null,
  opts: {
    /** Path starting with /api/, e.g. /api/billing/info/. */
    path: string;
  },
): Promise<any> {
  const tab = 'suno-auto';
  if (!opts.path?.startsWith('/api/')) throw new Error('suno.api: path must start with /api/');
  const go = () => ctx.fns.browser.navigate({ session: tab, url: 'https://suno.com/create', settleMs: 4000 });
  const open = () => go().catch(async () => { await ctx.fns.browser.sessionForget({ session: tab }); return go(); }); // the tab was closed: start a new one
  const href = await ctx.fns.browser.evaluate({ session: tab, expression: 'location.href' }).catch(() => '');
  if (!String(href).startsWith('https://suno.com/')) await open();
  const expression = `(async()=>{const ck=n=>{const c=document.cookie.split('; ').find(x=>x.startsWith(n+'='));return c?decodeURIComponent(c.slice(n.length+1)):''};
const s=ck('__session');if(!s)return {status:401,body:null};
const r=await fetch('/a'+${JSON.stringify(opts.path)},{headers:{authorization:'Bearer '+s,'device-id':ck('suno_device_id')}});
const t=await r.text();let body;try{body=JSON.parse(t)}catch{body=t.slice(0,300)}return {status:r.status,body}})()`;
  const call = async () => (await ctx.fns.browser.evaluate({ session: tab, expression, awaitPromise: true })) as { status: number; body: any };
  let r = await call();
  if (r.status === 401) { await open(); r = await call(); }
  if (r.status === 401) throw new Error('Suno: not signed in in the shared Chrome; sign in at https://suno.com');
  if (r.status >= 400) throw new Error(`Suno API ${opts.path}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
}
