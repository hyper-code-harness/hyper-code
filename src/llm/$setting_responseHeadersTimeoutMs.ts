export default {
    type: 'number',
    env: 'LLM_RESPONSE_HEADERS_TIMEOUT_MS',
    default: 45000,
    min: 1000,
    max: 3600000,
    title: 'LLM response-header timeout (ms)',
    description: 'How long a streaming LLM request waits for the provider\'s response headers before aborting (1000–3600000 ms; values outside are clamped). The most specific override wins: agent (module=llm, scopeType=agent, scopeId=agent id) → model (scopeType=model, scopeId=model id without provider, e.g. gemini-4-carbon) → provider (scopeType=provider, scopeId=the provider the request goes through, e.g. anthropic-oauth for the shared Claude pool) → this global value. Separate from the parseSSE idle timeout and llm.callTimeoutMs.',
};
