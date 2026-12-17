// Dictation keys. Hold Enter / the mic button are handled by $script_dictate.js itself (they need keyup);
// Esc cancels a running dictation through the "dictation" scope (active only while one runs), before chat.blur.
export default {
    scopes: {
        dictation: {
            "Escape": { command: "dictation.cancel", inInput: true },
        },
    },
};
