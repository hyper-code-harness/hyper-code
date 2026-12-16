export default {
    type: 'string',
    env: 'GOOGLE_ULTRA_USER_AGENT',
    default: '',
    title: 'Google AI Ultra User-Agent',
    description: 'User-Agent sent on Google AI Ultra token and model requests so Google can identify the app. Empty: hyper/<git commit> computed at call time.',
};
