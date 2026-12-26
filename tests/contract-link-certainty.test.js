/**
 * Link Certainty in the Data Contract
 *
 * An export writes every key on every link, null when there is nothing to
 * say. These tests validate entity and place links of that shape against
 * the shipped schemas: a stated link with nulls throughout, the two sides
 * of a relation, and an uncertain attribution. They also check that a
 * certainty of the wrong type is rejected, and that the values the engine
 * reads are the ones the contract's field reference names.
 *
 * @version v1.8.0
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ajvModule = require('ajv');
const Ajv = ajvModule.default || ajvModule;
const { certaintyOf, attributionOf } = require('../scripts/enrichment/relation-certainty.js');

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const compile = (name) => new Ajv({ strict: false }).compile(JSON.parse(read(`schemas/${name}.schema.json`)));

const link = (extra) => ({
  entity_code: 'ne-p1', reference_code: 'co-x-001', role: 'wife', role_raw: '', name_as_recorded: '',
  honorific: '', role_note: '', sequence: null, attributes: {},
  related_to: null, relation_certainty: null, attribution_certainty: null, ...extra,
});

describe('entity_links.schema.json', () => {
  const valid = compile('entity_links');

  it('accepts a link whose optional values are null', () => {
    expect(valid([link()]), JSON.stringify(valid.errors)).toBe(true);
  });

  it('accepts both sides of a relation and an uncertain attribution', () => {
    expect(valid([
      link({ related_to: 'ne-p2', relation_certainty: 'doubtful', sequence: 1 }),
      link({ entity_code: 'ne-p2', role: 'husband', related_to: 'ne-p1', relation_certainty: 'derived' }),
      link({ role: 'witness', attribution_certainty: 'possible' }),
    ]), JSON.stringify(valid.errors)).toBe(true);
  });

  it.each(['related_to', 'relation_certainty', 'attribution_certainty'])('rejects a %s that is not a string', (key) => {
    expect(valid([link({ [key]: 1 })])).toBe(false);
  });
});

describe('place_links.schema.json', () => {
  const valid = compile('place_links');
  const place = (attribution_certainty) => [{ place_code: 'nl-1', reference_code: 'co-x-001', attribution_certainty }];

  it('accepts null and probable, and rejects a number', () => {
    expect(valid(place(null))).toBe(true);
    expect(valid(place('probable'))).toBe(true);
    expect(valid(place(1))).toBe(false);
  });
});

describe('the field reference', () => {
  const contract = read('docs/data-contract.md');

  it('names the values the engine reads', () => {
    for (const value of ['doubtful', 'inferred', 'derived']) {
      expect(certaintyOf({ relation_certainty: value })).toBe(value);
      expect(contract).toContain(`| \`${value}\` |`);
    }
    for (const value of ['probable', 'possible']) {
      expect(attributionOf([{ attribution_certainty: value }])).toBe(value);
    }
    expect(contract.match(/\| `attribution_certainty` \| string or null \|.*`probable` or `possible`/g)).toHaveLength(2);
  });
});

// Version: v1.8.0
