import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Start an Agent Client Protocol server in the person's login session and talk JSON-RPC to it.
 *
 * Hyper runs as a launchd service outside the login session, where agy cannot read its sign-in from the keychain
 * ("Authentication required"). The person's tmux server lives inside that session, so the process is started there and
 * connected through two FIFOs. When Hyper dies the FIFO closes and the server exits by itself.
 * @param opts.command Program and arguments.
 * @param opts.cwd Working directory of the program.
 * @param opts.onNotify Called for each notification, in order.
 * @param opts.onRequest Answers a request made by the server; undefined means the method is not supported.
 */
export default async function (
    _ctx: Context,
    _session: Session | null,
    opts: {
        /** Program and arguments. */
        command: string[];
        /** Working directory of the program. */
        cwd: string;
        /** Called for each notification, in order. */
        onNotify: (method: string, params: any) => void;
        /** Answers a request made by the server; undefined means the method is not supported. */
        onRequest: (method: string, params: any) => any;
    },
): Promise<{ request: (method: string, params: any, timeoutMs?: number) => Promise<any>; notify: (method: string, params: any) => void; close: () => Promise<void> }> {
    const dir = await mkdtemp(join(tmpdir(), "hyper-acp-"));
    const name = `hyper-acp-${crypto.randomUUID().slice(0, 8)}`;
    const q = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
    const script = `echo $$ > ${q(`${dir}/pid`)}; exec ${opts.command.map(q).join(" ")} < ${q(`${dir}/in`)} > ${q(`${dir}/out`)} 2> /dev/null`;
    const exec = async (cmd: string[]) => {
        const p = Bun.spawn(cmd, { stdout: "ignore", stderr: "pipe", timeout: 10_000 });
        const err = await new Response(p.stderr).text();
        if (await p.exited !== 0) throw new Error(`${cmd[0]} failed: ${err.trim().slice(0, 300)}`);
    };
    let reader: Bun.Subprocess<"ignore", "pipe", "ignore"> | undefined;
    let bridge: Bun.Subprocess<"pipe", "ignore", "ignore">;
    try {
        await exec(["mkfifo", "-m", "600", `${dir}/in`, `${dir}/out`]);
        await exec(["tmux", "new-session", "-d", "-s", name, "-c", opts.cwd, "sh", "-c", script]);
        // Two processes, so that each can be killed: opening a FIFO blocks forever when the other side never comes.
        reader = Bun.spawn(["cat", `${dir}/out`], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
        bridge = Bun.spawn(["sh", "-c", 'exec cat > "$1/in"', "sh", dir], { stdin: "pipe", stdout: "ignore", stderr: "ignore" });
    } catch (error) {
        reader?.kill();
        await exec(["tmux", "kill-session", "-t", name]).catch(() => undefined);
        await rm(dir, { recursive: true, force: true });
        throw error;
    }
    const output = reader.stdout;

    const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();
    let nextId = 0;
    let closed = false;
    const write = (message: Record<string, any>) => {
        if (closed) return;
        bridge.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
        void Promise.resolve(bridge.stdin.flush()).catch(() => undefined);
    };
    const receive = async (line: string) => {
        let d: any;
        try { d = JSON.parse(line); } catch { return; }
        if (d.method && d.id !== undefined) {
            const result = await Promise.resolve().then(() => opts.onRequest(d.method, d.params)).catch(() => undefined);
            write(result === undefined ? { id: d.id, error: { code: -32601, message: "Method not found" } } : { id: d.id, result });
        } else if (d.method) opts.onNotify(d.method, d.params);
        else {
            const waiter = pending.get(d.id);
            pending.delete(d.id);
            if (d.error) waiter?.reject(Object.assign(new Error(String(d.error.message ?? "request failed")), { code: d.error.code }));
            else waiter?.resolve(d.result);
        }
    };
    const reading = (async () => {
        const decoder = new TextDecoder();
        let buffer = "";
        for await (const chunk of output) {
            buffer += decoder.decode(chunk, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop()!;
            for (const line of lines) if (line.trim()) void receive(line);
        }
    })().catch(() => undefined).finally(() => {
        for (const waiter of pending.values()) waiter.reject(new Error("the agent process ended unexpectedly"));
        pending.clear();
    });

    return {
        request: (method, params, timeoutMs) => new Promise((resolve, reject) => {
            const id = ++nextId;
            const timer = timeoutMs ? setTimeout(() => { pending.delete(id); reject(new Error(`no answer to ${method} in ${timeoutMs} ms`)); }, timeoutMs) : null;
            const done = <T>(f: (v: T) => void) => (v: T) => { if (timer) clearTimeout(timer); f(v); };
            pending.set(id, { resolve: done(resolve), reject: done(reject) });
            write({ id, method, params });
        }),
        notify: (method, params) => write({ method, params }),
        close: async () => {
            if (closed) return;
            closed = true;
            try { await bridge.stdin.end(); } catch { /* already gone */ }
            await Promise.race([reading, Bun.sleep(2_000)]);
            // Also after a clean end: its children may outlive it. tmux makes the program a session leader, so its
            // pid is also its process group.
            const pid = Number(await readFile(`${dir}/pid`, "utf8").catch(() => ""));
            if (pid > 1) try { process.kill(-pid, "SIGKILL"); } catch { /* already gone */ }
            await exec(["tmux", "kill-session", "-t", name]).catch(() => undefined);
            bridge.kill();
            reader.kill();
            await rm(dir, { recursive: true, force: true });
        },
    };
}
