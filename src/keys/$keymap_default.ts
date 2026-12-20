// The harness's own shortcuts. Keys use CodeMirror's spelling: modifiers Ctrl- Alt- Shift- Meta- and
// Mod- (⌘ on a Mac, Ctrl elsewhere), then the key as KeyboardEvent.key; a space separates the steps of
// a sequence ("Ctrl-x b"). Commands are registered by the page scripts in window.hyperCommands.
export default {
    bind: {
        "Mod-/": "nav.open",
        "Ctrl-j": "chat.nextUnread",
        "Ctrl-k": "chat.jumpBack",
        // ⌘J / ⌘K scroll the conversation on a Mac (Ctrl-J/K above are the chat jumps there too).
        "Meta-j": "chat.scrollDown",
        "Meta-k": "chat.scrollUp",
        "Mod-b": "dock.cycleMode",
        // Goes to the message box from anywhere, text fields too; a folded chat opens its field (canvas.js).
        // ⌘I as in editors' "ask the assistant"; ⌘K, ⌘J, ⌘L, ⌘/ and ⌘B are taken (here or by the browser).
        "Mod-i": "chat.focus",
        // In the message box: what is written (and the picked files) becomes a task at the end of the plan's to-do
        // list instead of a message to the agent. Enter sends, so ⌘Enter is free there.
        "Mod-Enter": "chat.toTask",
        // Message selection actions: active only when text is selected inside #messages (left to browser otherwise).
        "Mod-l": { command: "chat.quoteSelection", inInput: true },
        "Mod-e": { command: "chat.sideQuestion", inInput: true },
        // Leaves the message box; bound inside text fields on purpose.
        "Escape": { command: "chat.blur", inInput: true },
        // The cheat sheet: "?" outside text fields (Shift is part of the symbol, so it is not written).
        "?": "keys.help",
    },
    // Keys of a scope work only while it is active (the page script says when: window.hyperKeyScopes.<name>)
    // and win over the global ones. Bare arrows, Enter and Escape in the menu are the box itself, not here.
    scopes: {
        help: {
            "Escape": "keys.helpClose",
            "?": "keys.helpClose",
        },
        selection: {
            "Escape": { command: "chat.dismissSelection", inInput: true },
        },
        menu: {
            "Mod-j": "menu.next",
            "Mod-k": "menu.prev",
            "Ctrl-j": "menu.next",
            "Ctrl-k": "menu.prev",
            // Touch typists: Ctrl-H / Ctrl-L as ← / → (⌘H would hide the window, ⌘L takes the address bar).
            "Ctrl-h": "menu.left",
            "Ctrl-l": "menu.right",
            "Mod-ArrowRight": "menu.nextWidget",
            "Mod-ArrowLeft": "menu.prevWidget",
            ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => [`Mod-${n}`, { command: "menu.tab", args: [n] }])),
        },
    },
};
