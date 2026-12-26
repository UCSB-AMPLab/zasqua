/**
 * Relation Roles in the Data Contract
 *
 * The site writes a relation as a phrase from three things in the export:
 * the person's `gender`, and `relation_roles` and `genders` in
 * vocabulary.json. These tests validate the contract's own example and
 * its neighbours against the shipped schemas, and check that a label given
 * as plain text per language, the shape every other vocabulary entry has,
 * is rejected for a relation role.
 *
 * @version v1.8.0
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ajvModule = require('ajv');
const Ajv = ajvModule.default || ajvModule;

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const compile = (name) => new Ajv({ strict: false }).compile(JSON.parse(read(`schemas/${name}.schema.json`)));

const section = read('docs/data-contract.md').split('### Relation roles\n')[1];
const example = JSON.parse(section.match(/```json\n([\s\S]*?)```/)[1]);

describe('vocabulary.schema.json', () => {
  const valid = compile('vocabulary');

  it('accepts the example in the contract, and genders', () => {
    expect(valid({
      relation_roles: [example, { code: 'relative', label: { en: { unrecorded: 'relative', alone: null } }, inverse: null, group: null }],
      genders: [{ code: 'female', label: { en: 'Woman', es: 'Mujer' } }],
    }), JSON.stringify(valid.errors)).toBe(true);
  });

  it('rejects a relation role whose label is text, and one without a code', () => {
    expect(valid({ relation_roles: [{ ...example, label: { en: 'wife' } }] })).toBe(false);
    expect(valid({ relation_roles: [{ label: example.label }] })).toBe(false);
  });
});

describe('entities.schema.json', () => {
  const valid = compile('entities');
  const entity = (gender) => [{ entity_code: 'ne-p1', display_name: 'Juana', sort_name: 'Juana', entity_type: 'person', gender }];

  it('accepts a gender code or null, and rejects a number', () => {
    expect(valid(entity('female')), JSON.stringify(valid.errors)).toBe(true);
    expect(valid(entity(null))).toBe(true);
    expect(valid(entity(1))).toBe(false);
  });
});

// Version: v1.8.0
