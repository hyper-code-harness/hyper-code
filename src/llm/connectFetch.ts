// fetch with a connect deadline that does NOT kill a long stream: the deadline
// covers only fetch() itself (it resolves at response headers); body streaming
// is watched by parseSSE's idle timeout instead. Composing AbortSignal.timeout
// into the fetch signal aborted legitimate generations mid-stream at 45s.
// When the deadline fires the request itself is aborted too — otherwise the
// provider (or a relaying node) keeps generating an answer nobody reads.
/**
 * Fetch with a deadline for response headers only
 *
 * Rejects with `no response from provider in Ns` and aborts the underlying request when no response headers arrive within `ms`; once headers arrive the timer is cleared and the body is never cut. The caller's `init.signal` still cancels at any time. Use for provider HTTP calls; pass a larger `ms` for non-streaming requests, which send headers only after the whole answer is generated.
 * @param opts.url Endpoint URL.
 * @param opts.init Fetch request options; its signal keeps cancelling the request.
 * @param opts.ms Deadline for response headers in milliseconds. @default 45000 @minimum 1
 */
export default function (
    _ctx: Context,
    _session: Session | null,
    opts: {
        /** Endpoint URL. */ url: string;
        /** Fetch request options; its signal keeps cancelling the request. */ init: RequestInit;
        /** Deadline for response headers in milliseconds. @default 45000 @minimum 1 */ ms?: number },
): Promise<Response> {
    const ms = opts.ms ?? 45_000;
    const own = new AbortController();
    const signal = opts.init.signal ? AbortSignal.any([opts.init.signal, own.signal]) : own.signal;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            const error = new Error(`no response from provider in ${ms / 1000}s`);
            own.abort(error);
            reject(error);
        }, ms);
    });
    return Promise.race([fetch(opts.url, { ...opts.init, signal }), deadline]).finally(() => clearTimeout(timer));
}
