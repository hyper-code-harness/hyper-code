// Guard for foreground (in-process) agent eval: synchronous blocking calls
// freeze the single Bun event loop of the entire Hyper server — HTTP, UI/SSE,
// cron, and every other agent — until the child process or sleep returns, and
// not even the Stop button can interrupt them.
//
// Background eval runs in its own bun process (with a real timeout and cancel),
// so this check is only applied to foreground in-process eval.
import ts from "typescript";

const FORBIDDEN_SYNC = new Set(["execSync", "execFileSync", "spawnSync", "sleepSync"]);

/**
 * Checks foreground eval source for synchronous blocking APIs that would freeze the Hyper server event loop.
 *
 * Parses the snippet as TypeScript and inspects AST expressions and bindings (ignoring comments, string literals,
 * and type annotations) for `execSync`, `execFileSync`, `spawnSync`, `sleepSync` (e.g. `Bun.spawnSync`,
 * `Bun.sleepSync`, `node:child_process`), and `Atomics.wait`.
 * @param opts.code TypeScript or JavaScript source body to inspect before foreground execution.
 */
export default function (
    _ctx: Context,
    _session: Session | null,
    opts: {
        /** TypeScript or JavaScript source body to inspect before foreground execution. */
        code: string;
    },
): { ok: boolean; blocked: string[]; error?: string } {
    const code = String(opts.code ?? "");
    const sf = ts.createSourceFile(
        "__eval_guard.ts",
        `async function __repl() {\n${code}\n}`,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
    );

    const found = new Set<string>();

    const visit = (node: ts.Node) => {
        if (ts.isTypeNode(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) return;

        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && FORBIDDEN_SYNC.has(node.expression.text)) {
            found.add(node.expression.text);
        } else if (ts.isPropertyAccessExpression(node)) {
            const prop = node.name.text;
            if (FORBIDDEN_SYNC.has(prop)) {
                found.add(ts.isIdentifier(node.expression) ? `${node.expression.text}.${prop}` : prop);
            } else if (prop === "wait" && ts.isIdentifier(node.expression) && node.expression.text === "Atomics") {
                found.add("Atomics.wait");
            }
        } else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
            const prop = node.argumentExpression.text;
            if (FORBIDDEN_SYNC.has(prop)) {
                found.add(ts.isIdentifier(node.expression) ? `${node.expression.text}.${prop}` : prop);
            } else if (prop === "wait" && ts.isIdentifier(node.expression) && node.expression.text === "Atomics") {
                found.add("Atomics.wait");
            }
        } else if (ts.isBindingElement(node)) {
            const key = node.propertyName
                ? (ts.isIdentifier(node.propertyName) || ts.isStringLiteralLike(node.propertyName) ? node.propertyName.text : "")
                : (ts.isIdentifier(node.name) ? node.name.text : "");
            if (FORBIDDEN_SYNC.has(key)) {
                found.add(key);
            } else if (key === "wait" && isAtomicsDestructure(node)) {
                found.add("Atomics.wait");
            }
        } else if (ts.isImportSpecifier(node)) {
            const imported = (node.propertyName ?? node.name).text;
            if (FORBIDDEN_SYNC.has(imported)) found.add(imported);
        }

        ts.forEachChild(node, visit);
    };

    ts.forEachChild(sf, visit);

    if (found.size === 0) return { ok: true, blocked: [] };
    const blocked = [...found];
    return {
        ok: false,
        blocked,
        error:
            `eval: synchronous blocking API (${blocked.join(", ")}) is forbidden in foreground eval — ` +
            `it freezes the entire Hyper server event loop (HTTP, UI, and all other agents). ` +
            `Use the bash tool, async Bun.spawn / Bun.$, or eval with background: true instead.`,
    };
}

function isAtomicsDestructure(node: ts.BindingElement): boolean {
    const parent = node.parent;
    if (!parent || !ts.isObjectBindingPattern(parent)) return false;
    const decl = parent.parent;
    return !!decl && ts.isVariableDeclaration(decl) && !!decl.initializer
        && ts.isIdentifier(decl.initializer) && decl.initializer.text === "Atomics";
}
