/**
 * EDTF Date Tests
 *
 * Tests for `scripts/enrichment/edtf-date.js`, which adds the sign of the
 * Extended Date/Time Format to an approximate or uncertain date in a METS
 * record, and leaves alone every date that format cannot express.
 *
 * @version v1.8.1
 */

import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const { edtfDate } = createRequire(import.meta.url)('../scripts/enrichment/edtf-date.js');

describe('edtfDate', () => {
  it.each([
    ['1750', 'approximate', '1750~'],
    ['1750', 'uncertain', '1750?'],
    ['1750-03', 'approximate', '1750-03~'],
    [' 1750-03-12 ', 'uncertain', '1750-03-12?'],
    ['1750 .. 1760', 'approximate', '1750~/1760~'],
    ['1750-03-12 .. 1750-04', 'uncertain', '1750-03-12?/1750-04?'],
    ['1750-03-12 .. 1750', 'uncertain', '1750-03-12?/1750?'],
    ['1774–1868', 'approximate', '1774~/1868~'],
    ['1774-1868', 'approximate', '1774~/1868~'],
    ['1774 - 1868', 'approximate', '1774~/1868~'],
    ['1750-03-12-1750-04-01', 'approximate', '1750-03-12~/1750-04-01~'],
    ['1750-03-12-1751', 'approximate', '1750-03-12~/1751~'],
    ['1774/1868', 'approximate', '1774~/1868~'],
  ])('signs %j as %s: %s', (text, certainty, date) => {
    expect(edtfDate(text, certainty)).toEqual({ date, certainty, sign: date.at(-1) });
  });

  it.each([
    '12 de marzo de 1750', 'ca. 1750', '1750?', '1750~', '-1750', '175', '1750-13', '1750-02-30',
    '1760 .. 1750', '1750 .. 1750-02-30', '1750 ..', '1750 .. 1760 .. 1770',
  ])('leaves %j unchanged and without a sign', (text) => {
    expect(edtfDate(text, 'approximate')).toEqual({ date: text, certainty: 'approximate', sign: '' });
  });

  it.each([null, undefined, '', 'exact', 'constructor', ['approximate']])('gives no certainty for the value %j', (value) => {
    expect(edtfDate('1750 .. 1760', value)).toEqual({ date: '1750 .. 1760', certainty: '', sign: '' });
  });

  it.each([null, undefined, '', '  '])('gives no certainty without a date (%j)', (text) => {
    expect(edtfDate(text, 'approximate')).toEqual({ date: '', certainty: '', sign: '' });
  });
});

// Version: v1.8.1
