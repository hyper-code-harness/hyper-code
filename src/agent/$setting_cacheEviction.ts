export default {
    type: "boolean",
    default: false,
    title: "Drop idle agents from memory",
    description: "When on, the agent module checks every minute (cron task agent-cache-evict → agent.evictTick) and drops agents unused for agent.cacheIdleMinutes from the in-memory cache, and least recently used idle ones while the cache is above agent.cacheMaxMB. The database keeps everything; an agent is read back on next use. Off by default.",
};
