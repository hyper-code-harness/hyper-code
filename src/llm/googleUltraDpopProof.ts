// DPoP proof format ported from pi-mono (MIT, Earendil Inc., commit c0076e5), packages/ai/src/auth/oauth/google-ai-ultra.ts.
/**
 * Sign a DPoP proof (RFC 9449) for a POST to Google's token endpoint.
 *
 * ES256 over a P-256 key; the header carries only the public kty/crv/x/y
 * (Google rejects ext/key_ops) and the signature is raw R||S, as WebCrypto emits.
 * @param opts.key P-256 private JWK bound to the refresh token.
 * @param opts.htu Token endpoint URL.
 * @param opts.jti Unique proof id; the code exchange uses the base64url SHA-256 of the code.
 * @param opts.nonce Server nonce from a DPoP-Nonce header.
 * @param opts.iat Issued-at in Unix seconds; defaults to now.
 */
export default async function (_ctx: Context, _session: Session | null, opts: {
    /** P-256 private JWK bound to the refresh token. */ key: { kty: string; crv: string; x: string; y: string; d: string };
    /** Token endpoint URL. */ htu: string;
    /** Unique proof id. */ jti: string;
    /** Server nonce from a DPoP-Nonce header. */ nonce?: string;
    /** Issued-at in Unix seconds; defaults to now. */ iat?: number;
}): Promise<string> {
    const b64 = (v: ArrayBuffer | Uint8Array | string) => Buffer.from(typeof v === "string" ? new TextEncoder().encode(v) : new Uint8Array(v)).toString("base64url");
    const { kty, crv, x, y } = opts.key;
    const header = { typ: "dpop+jwt", alg: "ES256", jwk: { kty, crv, x, y } };
    const payload = { jti: opts.jti, ...(opts.nonce ? { nonce: opts.nonce } : {}), htm: "POST", htu: opts.htu, iat: opts.iat ?? Math.floor(Date.now() / 1000) };
    const input = `${b64(JSON.stringify(header))}.${b64(JSON.stringify(payload))}`;
    const key = await crypto.subtle.importKey("jwk", { kty, crv, x, y, d: opts.key.d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    return `${input}.${b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(input)))}`;
}
