/** Every minute, drop idle agents from the in-memory cache — a no-op until agent.cacheEviction is turned on. */
export default { fn: "agent.evictTick", every: "1m", now: false, args: {} };
