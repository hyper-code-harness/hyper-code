export default {
    type: "number",
    default: 2048,
    min: 64,
    max: 65536,
    title: "Agent cache budget (MB, estimated)",
    description: "With agent.cacheEviction on: while the estimated transcript size of cached agents is above this, idle agents past their one-minute grace period are dropped least recently used first, before the idle window. The estimate counts string lengths; real memory is about twice that.",
};
