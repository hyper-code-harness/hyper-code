export default {
    type: 'json',
    env: 'GOOGLE_ULTRA_MODELS',
    default: ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon', 'gemini-3.5-flash-lite'],
    title: 'Google AI Ultra models',
    description: 'Model ids offered under google-ultra:<id>. The plan has no model list endpoint, so the list is fixed (from the Google partner docs, as in pi-mono). JSON array of strings.',
};
