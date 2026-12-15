/** Every five minutes, re-check spent Claude pool accounts against live quota and resume agents parked on the pool. */
export default { fn: "llm.claudePoolRecheck", every: "5m", now: false, args: {} };
