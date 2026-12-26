import { describe, expect, it } from 'vitest';
import { sentenceCase } from '../src/sentence-case';

describe('Zotero sentence case', () => {
  it.each([
    ['The Evolution Of Island Diversity', 'The evolution of island diversity'],
    ['THE EVOLUTION OF ISLAND DIVERSITY', 'The evolution of island diversity'],
    ['The DNA Study: A New Approach', 'The DNA study: a new approach'],
    ['An eDNA And p53 Study', 'An eDNA and p53 study'],
    ['The U.S. Study. Another Question?', 'The U.S. study. Another question?'],
    ['<i>The Evolution</i> Of <span class="nocase">Homo Sapiens</span>', '<i>The evolution</i> of <span class="nocase">Homo Sapiens</span>'],
    ['A Study Of <nc>New York</nc>', 'A study of <nc>New York</nc>'],
    ['Évolution Des Îles', 'Évolution des îles'],
    ['An already converted title', 'An already converted title'],
    ['', ''],
  ])('converts %s', (input, expected) => {
    expect(sentenceCase(input)).toBe(expected);
    expect(sentenceCase(expected)).toBe(expected);
  });
});
