export default {
    type: "string",
    env: "HYPER_VOICE_URL",
    default: "http://127.0.0.1:8900",
    title: "Voice server URL",
    description: "Voice server used for dictation in chats (voice-server/serve.ts, hyperd unit voice-server). Another Hyper points this at the server's VPN address, e.g. https://voice.niquola.in.hn.hyper-mesh.xyz. Its bearer token is read from the secret named in dictation.tokenRef.",
};
