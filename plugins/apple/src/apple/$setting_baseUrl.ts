export default {
    type: "string",
    env: "APPLE_BRIDGE_URL",
    default: "http://127.0.0.1:47823",
    title: "apple-bridge base URL",
    description: "Loopback URL of the read-only apple-bridge service (hyperd unit apple-bridge). The bearer token is read from secret://apple/bridge-token.",
};
