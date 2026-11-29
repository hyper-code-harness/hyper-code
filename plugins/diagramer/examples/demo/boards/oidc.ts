/** OIDC authorization code + PKCE: who sends what, in two phases. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const { actor, request, reply, redirect, action, phase } = await ctx.fns.diagrams.scenarioHelpers({});
    const browser = actor("browser", "Браузер"), app = actor("app", "Приложение"), idp = actor("idp", "Провайдер входа");
    const body = await ctx.fns.diagramer.scenario({
        sheet: d.id,
        model: { actors: [browser, app, idp], steps: [
            phase("Авторизация", [
                request(browser, app, "Войти", { id: "signIn" }),
                action(app, "Создать state, nonce и PKCE verifier", { id: "prepare" }),
                redirect(app, browser, "URL авторизации + challenge", { id: "toIdp" }),
                request(browser, idp, "Логин и согласие", { id: "login" }),
                redirect(idp, browser, "code + state", { id: "code" }),
                request(browser, app, "Callback с code + state", { id: "callback" }),
            ], { id: "authorize" }),
            phase("Обмен токенов", [
                action(app, "Проверить state", { id: "checkState" }),
                request(app, idp, "code + verifier", { id: "exchange" }),
                reply(idp, app, "ID token + access token", { id: "tokens" }),
                action(app, "Проверить подпись, issuer, audience, nonce", { id: "verify" }),
                reply(app, browser, "Cookie сессии", { id: "session" }),
            ], { id: "tokenExchange" }),
        ] },
    });
    return d.board({ title: "Вход через OIDC + PKCE", body });
}
