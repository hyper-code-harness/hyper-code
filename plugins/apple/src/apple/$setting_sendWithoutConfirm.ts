export default {
    type: "boolean",
    env: "APPLE_SEND_WITHOUT_CONFIRM",
    default: false,
    title: "Send messages without confirmation",
    description: "Allow apple.sendMessage to send SMS/iMessage/RCS without requiring human confirmation first. Default is false (ask via input.request confirm and pass confirmed: true).",
};
