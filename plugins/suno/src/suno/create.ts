/**
 * Creates a song or instrumental in Suno from a style description and optional lyrics.
 *
 * Fills the Advanced form in the background suno.com tab. By default only a dry run. With confirmSpend it presses
 * Create, which spends credits and makes two variants. The outgoing request is compared with the options and blocked
 * before it leaves when it differs. A captcha is left for the person to solve.
 * @param opts.style Sound description: genre, tempo, instruments, voice, mood. Up to 1000 characters.
 * @param opts.lyrics Lyrics with [Verse]/[Chorus] tags, up to 5000 characters; omit for an instrumental.
 * @param opts.title Song title, up to 100 characters.
 * @param opts.exclude Styles to avoid.
 * @param opts.confirmSpend Press Create and spend credits, only after the person agreed. @default false
 */
export default async function (
  ctx: Context,
  _session: Session | null,
  opts: {
    /** Sound description: genre, tempo, instruments, voice, mood. Up to 1000 characters. */
    style: string;
    /** Lyrics with [Verse]/[Chorus] tags, up to 5000 characters; omit for an instrumental. */
    lyrics?: string;
    /** Song title, up to 100 characters. */
    title?: string;
    /** Styles to avoid. */
    exclude?: string;
    /** Press Create and spend credits, only after the person agreed. @default false */
    confirmSpend?: boolean;
  },
): Promise<{ dryRun: boolean; creditsLeft: number; ids: string[]; filled: { style: string; lyrics: string; title: string; exclude: string } }> {
  const tab = 'suno-auto';
  const want = { style: opts.style?.trim() ?? '', lyrics: opts.lyrics?.trim() ?? '', title: opts.title?.trim() ?? '', exclude: opts.exclude?.trim() ?? '' };
  if (!want.style || want.style.length > 1000) throw new Error('suno.create: style must be 1 to 1000 characters');
  if (want.lyrics.length > 5000) throw new Error('suno.create: lyrics longer than 5000 characters');
  if (want.title.length > 100) throw new Error('suno.create: title longer than 100 characters');
  if (want.exclude.length > 1000) throw new Error('suno.create: exclude longer than 1000 characters');
  const ev = (expression: string) => ctx.fns.browser.evaluate({ session: tab, expression, awaitPromise: true }) as Promise<any>;
  const { creditsLeft } = await ctx.fns.suno.account({}); // also reopens a closed tab
  await ctx.fns.browser.navigate({ session: tab, url: 'https://suno.com/create', settleMs: 5000 });

  const filled = await ev(`(async()=>{const want=${JSON.stringify(want)};
const wait=ms=>new Promise(r=>setTimeout(r,ms)),vis=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};
const all=s=>[...document.querySelectorAll(s)].filter(vis),btn=t=>all('button').find(e=>e.innerText.trim()===t);
btn('Songs')?.click();await wait(1500);btn('Advanced')?.click();await wait(1000);
const set=(e,v)=>{const p=e.tagName==='TEXTAREA'?HTMLTextAreaElement:HTMLInputElement;Object.getOwnPropertyDescriptor(p.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}))};
const style=all('textarea').find(e=>e.getAttribute('aria-label')==='Styles'),title=all('input').find(e=>/^Song Title/.test(e.placeholder)),exclude=all('input').find(e=>e.placeholder==='Exclude styles');
const ed=all('[contenteditable=true]').find(e=>e.getAttribute('aria-label')==='Lyrics editor');
if(!style||!ed||(want.title&&!title)||(want.exclude&&!exclude))return {error:'form fields not found'};
set(style,want.style);if(title)set(title,want.title);if(exclude)set(exclude,want.exclude);
const lx=ed.__lexicalEditor;if(!lx)return {error:'lyrics editor not found'};
const para=t=>({type:'paragraph',version:1,direction:null,format:'',indent:0,textFormat:0,textStyle:'',children:t?[{type:'text',version:1,text:t,detail:0,format:0,mode:'normal',style:''}]:[]});
lx.setEditorState(lx.parseEditorState(JSON.stringify({root:{type:'root',version:1,direction:null,format:'',indent:0,children:want.lyrics.split('\\n').map(para)}})));
await wait(1500);
return {style:style.value,lyrics:[...ed.children].map(p=>p.textContent).join('\\n').trim(),title:title?title.value:'',exclude:exclude?exclude.value:''}})()`);
  if (filled.error) throw new Error('suno.create: ' + filled.error + '; the site may have changed');
  const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
  for (const k of ['style', 'lyrics', 'title', 'exclude'] as const)
    if (squash(filled[k]) !== squash(want[k])) throw new Error(`suno.create: field ${k} was not filled correctly; nothing was sent`);
  if (!opts.confirmSpend) return { dryRun: true, creditsLeft, ids: [], filled };

  await ev(`(()=>{const want=${JSON.stringify(want)};window.__hyperSuno={};const of=window.fetch,sq=s=>(s||'').replace(/\\s+/g,' ').trim();
window.fetch=async function(i,o){const u=typeof i==='string'?i:(i.url||String(i));if(!/\\/api\\/generate\\//.test(u))return of.apply(this,arguments);
const st=window.__hyperSuno;let body=o&&o.body;if(!body&&i instanceof Request)body=await i.clone().text();
let j={};try{j=JSON.parse(body)}catch{}
const bad=[['style',j.tags,want.style],['lyrics',j.prompt,want.lyrics],['title',j.title,want.title],['exclude',j.negative_tags,want.exclude]].filter(x=>sq(x[1])!==sq(x[2])).map(x=>x[0]);
if(!!j.make_instrumental!==!want.lyrics)bad.push('instrumental');
if(st.sent)bad.push('second request');
if(bad.length){if(!st.sent)st.error='request differs from what was asked ('+bad.join(', ')+'), blocked, nothing spent';return new Response('{"detail":"blocked"}',{status:400,headers:{'content-type':'application/json'}})}
st.sent=true;try{const r=await of.apply(this,arguments);const t=await r.clone().text();if(!r.ok)st.error='Suno answered '+r.status+' '+t.slice(0,200);else st.ids=(JSON.parse(t).clips||[]).map(c=>c.id);return r}catch(e){st.error=String(e);throw e}};
const b=[...document.querySelectorAll('button')].find(e=>e.getAttribute('aria-label')==='Create song');
if(!b||b.disabled){window.__hyperSuno.error='Create button is not available';return}b.click()})()`);
  let st: any = {};
  for (let i = 0; i < 60; i++) {
    await Bun.sleep(1500);
    st = (await ev('window.__hyperSuno||{}')) ?? {};
    if (st.ids || st.error) break;
  }
  if (st.error) throw new Error('suno.create: ' + st.error);
  if (!st.ids?.length) throw new Error(st.sent
    ? 'suno.create: request was sent but no answer came; check suno.songs before trying again'
    : 'suno.create: Suno did not send the request, probably a captcha is waiting in the suno.com tab for the person');
  return { dryRun: false, creditsLeft, ids: st.ids, filled };
}
