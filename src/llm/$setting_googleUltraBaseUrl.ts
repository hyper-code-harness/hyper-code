export default {
    type: 'string',
    env: 'GOOGLE_ULTRA_BASE_URL',
    default: 'https://generativelanguage.googleapis.com/v1beta',
    title: 'Google AI Ultra API base URL',
    description: 'Base URL of the Gemini API; model turns are POSTed to <base>/interactions:createPerUserQuota.',
};
