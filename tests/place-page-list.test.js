/**
 * The place page's list of descriptions
 *
 * Runs place.js as the page does, with a stub document and a fetched
 * shard, and reads the list it draws. The page script is one async
 * function whose helpers sit after the code that fetches the shard, so a
 * variable set further down is still empty if the list is drawn too soon;
 * lifting single functions out of the file, as other suites do, does not
 * show that.
 *
 * @version v1.8.1
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';

const SRC = fs.readFileSync(new URL('../themes/base/static/js/place.js', import.meta.url), 'utf8');

async function page(links) {
  const element = (dataset = {}) => ({
    dataset, innerHTML: '', textContent: '', children: [],
    style: {}, addEventListener() {}, appendChild(c) { this.children.push(c); }, classList: { add() {}, remove() {} },
  });
  const timeline = element({
    placeId: 'nl-1', placeCode: 'nl-1', noDateLabel: 'Sin fecha', i18n: JSON.stringify({ noLinkedDescriptions: 'Ninguna' }),
    placeRoleLabels: JSON.stringify({ mentioned: 'Mencionado' }),
  });
  const byId = { 'place-timeline': timeline, 'place-role-filters': element(), 'place-desc-count': element(), 'place-description-sort': element() };
  const document = {
    documentElement: { lang: 'es-CO' }, readyState: 'complete', addEventListener() {},
    getElementById: id => byId[id] || null, querySelector: () => null, querySelectorAll: () => [],
    createElement: () => element(),
  };
  const fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve(links) });
  new Function('window', 'document', 'fetch', 'maplibregl', SRC)({}, document, fetch, undefined);
  await new Promise(resolve => setTimeout(resolve, 0));
  return { list: timeline.innerHTML, filters: byId['place-role-filters'].children, sort: byId['place-description-sort'].style };
}

const link = (reference_code, date_expression) => ({ reference_code, title: `Carta ${reference_code}`, role: 'mentioned', date_expression });

describe('the place page', () => {
  it('lists descriptions with a full date, a month and a range', async () => {
    const { list, filters } = await page([link('d1', '1723-03-15'), link('d2', '1724-05'), link('d3', '1725-01-02 .. 1726-02-03')]);
    expect(list).toContain('15 de marzo de 1723');
    expect(list).toContain('mayo de 1724');
    expect(list).toContain('2 de enero de 1725 – 3 de febrero de 1726');
    expect(list.match(/timeline-title/g)).toHaveLength(3);
    expect(filters).toHaveLength(1);
  });

  it('says so when no description is linked, without the sort buttons', async () => {
    const { list, sort } = await page([]);
    expect(list).toContain('Ninguna');
    expect(sort.display).toBe('none');
  });
});

// Version: v1.8.1
