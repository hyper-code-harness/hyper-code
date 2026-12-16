import { describe, expect, test } from 'bun:test';
import modelLogo from './modelLogo';

const ctx = { fns: { procs: { ui: { escape: ({ text }: any) => String(text).replaceAll('&', '&amp;').replaceAll('"', '&quot;') } }, w: { escape: ({ text }: any) => String(text).replaceAll('&', '&amp;').replaceAll('"', '&quot;') } } } as any;
const render = (model: string, active = false, bare = false, compact = false) => modelLogo(ctx, null, { model, active, bare, compact });

describe('ui.modelLogo', () => {
    test('maps the configured providers to local SVG marks', () => {
        for (const model of ['codex:gpt-5.6-sol', 'claude-code:claude-haiku-4-5', 'kimi:kimi-k3', 'xai:grok-4.6', 'cursor:composer-2.5', 'google-ultra:gemini-4-hydrogen']) {
            const html = render(model);
            expect(html).toContain('<svg');
            expect(html).toContain('fill="currentColor"');
            expect(html).toContain(`title="${model}"`);
            expect(html).toContain(`aria-label="Model: ${model}"`);
        }
    });

    test('uses the Grok mark instead of the generic CPU icon', () => {
        const html = render('xai:grok-4.6');
        expect(html).toContain('<svg');
        expect(html).not.toContain('ph-cpu');
        expect(html).toContain('M9.27 15.29');
    });

    test('uses the Gemini mark for google-ultra and gemini models', () => {
        for (const model of ['google-ultra:gemini-4-hydrogen', 'google-ultra/work:gemini-4-neon', 'google:gemini-2.5-pro', 'openrouter:google/gemini-2.5-pro']) {
            const html = render(model);
            expect(html).toContain('<svg');
            expect(html).not.toContain('ph-cpu');
            expect(html).toContain('M11.04 19.32');
        }
    });


    test('uses the Cursor mark for every cursor: model, whoever built the model', () => {
        // Cursor resells Anthropic/OpenAI models, and the badge must name the
        // subscription that pays — not the vendor hidden in the model id.
        for (const model of ['cursor:composer-2.5', 'cursor:claude-opus-5-5', 'cursor:gpt-5.6-sol', 'cursor/work:grok-4.7']) {
            const html = render(model);
            expect(html).toContain('M11.503.131');
            expect(html).not.toContain('ph-cpu');
        }
    });

    test('rotates the mark only while active', () => {
        expect(render('codex:gpt-5.6-sol', true)).toContain('animate-spin');
        expect(render('codex:gpt-5.6-sol')).not.toContain('animate-spin');
    });

    test('can render without a frame for compact navigation', () => {
        const html = render('codex:gpt-5.6-sol', false, true);
        expect(html).not.toContain('border-gray-200');
        expect(html).not.toContain('bg-white');
    });



    test('supports a smaller mark for dense navigation', () => {
        const html = render('codex:gpt-5.6-sol', false, true, true);
        expect(html).toContain('size-4');
        expect(html).toContain('size-2.5');
        expect(html).not.toContain('size-6');
    });
    test('uses a generic mark for an unknown provider', () => {
        expect(render('local:some-model')).toContain('ph-cpu');
    });
});
