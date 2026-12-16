// Protocol facts ported from pi-mono (MIT, Earendil Inc., commit c0076e5), packages/ai/src/auth/oauth/google-ai-ultra.ts.
/**
 * Read the Google AI Ultra provider settings.
 *
 * Returns the OAuth client, scopes, endpoints, model ids and the User-Agent
 * sent to Google. Empty googleUltraUserAgent becomes hyper/<git commit>.
 */
export default async function (ctx: Context, _session: Session | null, _opts?: {}): Promise<{
    clientId: string; clientSecret: string; scopes: string; baseUrl: string; models: string[]; userAgent: string;
    authorizeUrl: string; tokenUrl: string; quotaScope: string; termsUrl: string;
}> {
    const get = (key: string) => ctx.fns.settings.get({ module: "llm", scopeType: "global", key });
    const [clientId, clientSecret, scopes, baseUrl, models, userAgent] = await Promise.all(
        ["googleUltraClientId", "googleUltraClientSecret", "googleUltraScopes", "googleUltraBaseUrl", "googleUltraModels", "googleUltraUserAgent"].map(get));
    const state: any = ((ctx.state as any).llm ??= {});
    state.hyperVersion ??= (() => { try { return Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: import.meta.dir }).stdout.toString().trim() || "dev"; } catch { return "dev"; } })();
    return {
        clientId: String(clientId ?? "").trim(), clientSecret: String(clientSecret ?? "").trim(),
        scopes: String(scopes || "openid email profile https://www.googleapis.com/auth/generative-language.peruserquota"),
        baseUrl: String(baseUrl || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, ""),
        models: Array.isArray(models) ? models.map(String) : [],
        userAgent: String(userAgent || `hyper/${state.hyperVersion}`),
        authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
        tokenUrl: "https://oauth2.googleapis.com/token",
        quotaScope: "https://www.googleapis.com/auth/generative-language.peruserquota",
        termsUrl: "https://ai.google.dev/gemini-api/terms#unpaid-services",
    };
}
