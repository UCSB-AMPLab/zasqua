/**
 * Uncertain attribution on the place page's cards
 *
 * place.js draws one card per link. When the export says the link to the
 * place is probable or possible, the card says so beside the role, or on a
 * line of its own when the link has no role. This suite lifts
 * renderTimelineEntry out of the page script and runs it under Node.
 *
 * @version v1.8.0
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';

const SRC = fs.readFileSync(new URL('../themes/base/static/js/place.js', import.meta.url), 'utf8');
const source = SRC.match(/function renderTimelineEntry\([\s\S]*?\n}\n/)[0];
const render = new Function(`
  var i18n = { attribution: { probable: 'atribución probable', possible: 'atribución posible' } };
  var placeRoleLabels = { subject: 'Tema' };
  function roleCode(r) { return String(r || '').toLowerCase(); }
  function escapeHtml(s) { return String(s); }
  ${source}
  return renderTimelineEntry;`)();
const link = extra => ({ reference_code: 'd1', title: 'Carta', role: 'subject', ...extra });

describe('a place card', () => {
  it('says beside the role that the place is probable or possible', () => {
    expect(render(link({ attribution_certainty: 'probable' }), true))
      .toContain('Tema</span> <span class="timeline-attribution">atribución probable</span><a');
    expect(render(link({ role: '', attribution_certainty: 'possible' }), true))
      .toContain('<p class="timeline-attribution">Atribución posible</p>');
  });

  it('says nothing for a certain link', () => {
    expect(render(link(), true)).not.toContain('timeline-attribution');
  });
});

// Version: v1.8.0
