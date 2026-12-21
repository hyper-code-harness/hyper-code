export default {
    type: "string",
    default: "queue",
    options: ["queue", "steer"],
    title: "Follow-up mode while running",
    description: "Default action when submitting a message while an agent is busy: queue (FIFO follow-up turn) or steer (interrupt and redirect the active turn). Can be overridden per agent.",
};
