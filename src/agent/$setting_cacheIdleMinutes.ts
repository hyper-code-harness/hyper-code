export default {
    type: "number",
    default: 15,
    min: 1,
    max: 1440,
    title: "Idle minutes before an agent leaves memory",
    description: "With agent.cacheEviction on: an agent with no stored message and no real use (chat opened, turn, message) for this long is dropped from the in-memory cache.",
};
