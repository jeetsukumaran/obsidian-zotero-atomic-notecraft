/*
 * Adapted from Zotero.Utilities.sentenceCase in zotero/utilities, utilities.js.
 * https://github.com/zotero/utilities/blob/master/utilities.js
 * Copyright © 2009 Center for History and New Media, George Mason University.
 * SPDX-License-Identifier: AGPL-3.0-or-later
 * Distributed without warranty; see LICENSE and THIRD_PARTY_NOTICES.md.
 */

/** Match Zotero's title conversion, including acronyms, identifiers, and nocase markup. */
export function sentenceCase(text: string): string {
  const preserve: { start: number; end: number }[] = [];
  const allcaps = text === text.toUpperCase();
  text.replace(/([.?!][\s]+)(<[^>]+>)?([\p{Lu}])/ug, (match, end: string, markup: string | undefined, char: string, i: number) => {
    markup = markup || '';
    if (!text.substring(0, i + 1).match(/(\p{Lu}[.]){2,}$/u)) {
      preserve.push({ start: i + end.length + markup.length, end: i + end.length + markup.length + char.length });
    }
    return match;
  });
  text.replace(/^(<[^>]+>)?([\p{Lu}])/u, (match, markup: string | undefined, char: string) => {
    markup = markup || '';
    preserve.push({ start: markup.length, end: markup.length + char.length });
    return match;
  });
  text.replace(/<span class="nocase">.*?<\/span>|<nc>.*?<\/nc>/gi, (match, i: number) => {
    preserve.push({ start: i, end: i + match.length });
    return match;
  });
  let masked = text.replace(/<[^>]+>/g, (match, i: number) => {
    preserve.push({ start: i, end: i + match.length });
    return '\uFFFD'.repeat(match.length);
  });
  masked = masked
    .replace(/[;:]\uFFFD*\s+\uFFFD*A\s/g, match => match.toLowerCase())
    .replace(/[–—]\uFFFD*\s*\uFFFD*A\s/g, match => match.toLowerCase())
    .replace(/([\u{FFFD}\p{L}\p{N}\p{No}]+([\u{FFFD}\p{L}\p{N}\p{No}\p{Pc}]*))|(\s(\p{Lu}+[.]){2,})?/ug, word => {
      if (allcaps) return word.toLowerCase();
      const unmasked = word.replace(/\uFFFD/g, '');
      if (unmasked.length === 1) return unmasked === 'A' ? word.toLowerCase() : word;
      if (unmasked.match(/.\p{Lu}/u)) return word;
      if (unmasked.match(/^\p{L}\p{L}*[\p{N}\p{No}][\p{L}\p{N}\p{No}]*$/u) || unmasked.match(/^[\p{Lu}\p{N}\p{No}]+$/u)) return word;
      return word.toLowerCase();
    });
  for (const { start, end } of preserve) masked = masked.substring(0, start) + text.substring(start, end) + masked.substring(end);
  return masked;
}
