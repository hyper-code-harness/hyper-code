/** Reports which server process answers and which commit it runs, so the update page can tell a restart from the old server still shutting down. */
export default async function(ctx:Context,_session:Session|null,_opts:{req:Request;params:Record<string,string>}) {
    const root=String((ctx.state as any).root??process.cwd());
    const head=await ctx.fns.git.run({args:["rev-parse","HEAD"],dir:root,host:"local",allowFailure:true});
    return Response.json({boot:Number((ctx.state as any).serverStart??0),head:head.ok?head.stdout.trim():""},{headers:{"cache-control":"no-store"}});
}
