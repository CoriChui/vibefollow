/**
 * R1 regression tests: edits targeted at componentId X must NEVER leak
 * into adjacent component Y. The labelled-component-slot pipeline is the
 * structural defense; these tests pin that defense at the applier level
 * with paired "change X, leave Y alone" scenarios across font, color,
 * and padding edits. Driven by the founder report in the transcript
 * 2026-05-11 ("I ask to change the font in this section… it changes
 * other sections").
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { applyComponentStyleOverrides } from '../style-overrides-applier.js';
import type { Composition } from '../types.js';

// ── Test fixtures ────────────────────────────────────────────────────────────
// Two component ids — both UUID-v4 — with handcrafted post-mjml HTML
// mimicking the outer mj-section wrapper + inner styled element shape
// the composer emits (see mjml-composer.service.ts ~line 325+).

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';

function makeHtml(): string {
  return [
    // Component A — greeting
    `<table class="role-greeting c-${ID_A}" style="background-color:#FFFFFF">`,
    `<tr><td><div style="font-size:16px;color:#000000;font-family:Inter">Hi there,</div></td></tr>`,
    `</table>`,
    // Component B — body, untouched control
    `<table class="role-body c-${ID_B}" style="background-color:#FFFFFF">`,
    `<tr><td><div style="font-size:16px;color:#000000;font-family:Inter">Body copy paragraph one.</div></td></tr>`,
    `</table>`,
  ].join('');
}

function makeComposition(overrides: {
  a?: Composition['components'][number]['styleOverrides'];
  b?: Composition['components'][number]['styleOverrides'];
}): Composition {
  return {
    vibe: 'minimal',
    components: [
      {
        id: ID_A,
        type: 'greeting',
        text: 'Hi there,',
        ...(overrides.a ? { styleOverrides: overrides.a } : {}),
      },
      {
        id: ID_B,
        type: 'body',
        paragraphs: ['Body copy paragraph one.'],
        ...(overrides.b ? { styleOverrides: overrides.b } : {}),
      },
    ],
  };
}

// Slice the input HTML for component B (everything after the closing
// </table> of component A) — gives us a stable "untouched" reference to
// compare against in every scenario.
function sliceComponentB(html: string): string {
  const marker = `c-${ID_B}`;
  const start = html.indexOf(`<table`, html.indexOf(marker) - 200);
  expect(start).toBeGreaterThanOrEqual(0);
  return html.slice(start);
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('applyComponentStyleOverrides — component edit isolation (R1)', () => {
  it('font-size change on component A leaves component B byte-equal', () => {
    const html = makeHtml();
    const composition = makeComposition({ a: { fontSize: '22px' } });

    const out = applyComponentStyleOverrides(html, composition);

    expect(sliceComponentB(out)).toBe(sliceComponentB(html));
    // Sanity: the targeted component A actually got the override.
    expect(out).toContain(`c-${ID_A}`);
    expect(out.slice(0, out.indexOf(`c-${ID_B}`))).toContain('font-size:22px');
  });

  it('color change on component A leaves component B byte-equal', () => {
    const html = makeHtml();
    const composition = makeComposition({ a: { color: '#FF0000' } });

    const out = applyComponentStyleOverrides(html, composition);

    expect(sliceComponentB(out)).toBe(sliceComponentB(html));
    expect(out.slice(0, out.indexOf(`c-${ID_B}`))).toContain('color:#FF0000');
  });

  it('padding change on component A leaves component B byte-equal', () => {
    const html = makeHtml();
    const composition = makeComposition({ a: { paddingY: 'lg' } });

    const out = applyComponentStyleOverrides(html, composition);

    expect(sliceComponentB(out)).toBe(sliceComponentB(html));
    // paddingY=lg → 32px top + 32px bottom (see SPACING_PX table in applier).
    const aSection = out.slice(0, out.indexOf(`c-${ID_B}`));
    expect(aSection).toContain('padding-top:32px');
    expect(aSection).toContain('padding-bottom:32px');
  });

  it('overrides on BOTH components touch each component independently', () => {
    const html = makeHtml();
    const composition = makeComposition({
      a: { fontSize: '22px' },
      b: { color: '#00AA00' },
    });

    const out = applyComponentStyleOverrides(html, composition);

    const aSection = out.slice(0, out.indexOf(`c-${ID_B}`));
    const bSection = out.slice(out.indexOf(`c-${ID_B}`));
    expect(aSection).toContain('font-size:22px');
    expect(aSection).not.toContain('color:#00AA00');
    expect(bSection).toContain('color:#00AA00');
    expect(bSection).not.toContain('font-size:22px');
  });

  it('override pointing at a non-existent componentId is a no-op (HTML byte-equal)', () => {
    const html = makeHtml();
    const composition: Composition = {
      vibe: 'minimal',
      components: [
        {
          id: '99999999-9999-4999-8999-999999999999',
          type: 'greeting',
          text: 'Hi there,',
          styleOverrides: { fontSize: '40px' },
        },
      ],
    };

    const out = applyComponentStyleOverrides(html, composition);

    expect(out).toBe(html);
  });
});
