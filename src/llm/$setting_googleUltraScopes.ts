export default {
    type: 'string',
    env: 'GOOGLE_ULTRA_SCOPES',
    default: 'openid email profile https://www.googleapis.com/auth/generative-language.peruserquota',
    title: 'Google AI Ultra OAuth scopes',
    description: 'Space-separated scopes requested at Google sign-in. Must include generative-language.peruserquota, the scope that bills requests to the AI Ultra plan; sign-in fails when Google does not grant it.',
};
