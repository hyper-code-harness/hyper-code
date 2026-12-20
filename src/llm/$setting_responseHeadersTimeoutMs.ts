export default {
    type: 'number',
    env: 'LLM_RESPONSE_HEADERS_TIMEOUT_MS',
    default: 45000,
    min: 1000,
    max: 3600000,
    title: 'LLM response-header timeout (ms)',
    description: 'How long a streaming LLM request waits for HTTP response headers before aborting the request. Separate from parseSSE idle timeout and llm.callTimeoutMs. Override per agent (module=llm, scopeType=agent, scopeId=agent.id) or per provider (module=llm, scopeType=provider, scopeId=provider).',
};
