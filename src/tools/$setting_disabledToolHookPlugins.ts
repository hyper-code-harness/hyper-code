export default {
    type: "string",
    env: "HYPER_TOOLS_DISABLED_HOOK_PLUGINS",
    default: "",
    title: "Disabled tool hook plugins",
    description: "Comma-separated plugin names, module namespaces, or hook ids whose $toolhook_*.ts middleware hooks are disabled.",
};
