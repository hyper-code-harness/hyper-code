// fetch with a connect deadline that does NOT kill a long stream: the deadline
// covers only fetch() itself (it resolves at response headers); body streaming
// is watched by parseSSE's idle timeout instead. Composing AbortSignal.timeout
// into the fetch signal aborted legitimate generations mid-stream at 45s.
// When the deadline fires the request itself is aborted too — otherwise the
// provider (or a relaying node) keeps generating an answer nobody reads.
/**
 * Fetch with a deadline for response headers only
 *
 * Rejects with `no response from provider in Ns (response headers timed out; retry or increase llm.responseHeadersTimeoutMs)` and aborts the underlying request when no response headers arrive within `ms`; once headers arrive the timer is cleared and the body is never cut. The caller's `init.signal` still cancels at any time. Use for provider HTTP calls; pass a larger `ms` for slow proxies or non-streaming requests, which send headers only after the whole answer is generated.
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
    const rawMs = opts.ms ?? 45_000;
    const ms = Number.isFinite(rawMs) && rawMs > 0 ? rawMs : 45_000;
    const callerSignal = opts.init.signal ?? undefined;
    if (callerSignal?.aborted) {
        return Promise.reject(callerSignal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
    }
    const own = new AbortController();
    const signal = callerSignal ? AbortSignal.any([callerSignal, own.signal]) : own.signal;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onCallerAbort: (() => void) | undefined;
    const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            const error = new Error(
                `no response from provider in ${ms / 1000}s (response headers timed out; retry or increase llm.responseHeadersTimeoutMs)`,
            );
            (error as { code?: string }).code = "RESPONSE_HEADERS_TIMEOUT";
            own.abort(error);
            reject(error);
        }, ms);
        if (callerSignal) {
            onCallerAbort = () => {
                reject(callerSignal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
            };
            callerSignal.addEventListener("abort", onCallerAbort, { once: true });
        }
    });
    const cleanup = () => {
        clearTimeout(timer);
        if (callerSignal && onCallerAbort) callerSignal.removeEventListener("abort", onCallerAbort);
    };
    let req: Promise<Response>;
    try {
        req = fetch(opts.url, { ...opts.init, signal });
    } catch (error) {
        cleanup();
        return Promise.reject(error);
    }
    return Promise.race([req, deadline]).finally(cleanup);
}
