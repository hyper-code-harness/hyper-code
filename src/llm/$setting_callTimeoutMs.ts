export default {
    type: 'number',
    env: 'LLM_CALL_TIMEOUT_MS',
    default: 300000,
    min: 10000,
    max: 3600000,
    title: 'llm.call response wait',
    description: 'How long a non-streaming llm.call (Claude) waits for the provider to answer when the caller passes no timeoutMs. A non-streaming provider sends nothing until the whole answer is generated, so this must cover the longest generation. A caller timeoutMs takes precedence. Agent streams use llm.responseHeadersTimeoutMs (default 45 s) for response headers.',
};
