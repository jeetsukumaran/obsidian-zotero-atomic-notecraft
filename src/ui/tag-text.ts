import type { WorkbenchColumn } from '../types';

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Recognize tag values independently of configurable column headings. */
export function isTagField(name: string): boolean {
  return /^(?:(?:reference|annotation|attachment|comment)\.tags(?:Combined)?\.(?:list|string)|tag\.(?:name|names))$/.test(name);
}

export function columnRendersTags(field: WorkbenchColumn): boolean {
  if (field.textFormat === 'markdown') return false;
  const value = /^\s*{{-?\s*([\w.]+)\s*(?:\|[^{}]*)?-?}}\s*$/.exec(field.template);
  return !!value && isTagField(value[1]!);
}

/** Preserve literal text and graphemes; colors never change tag identity. */
export function renderTagText(container: HTMLElement, text: string): void {
  const fragment = container.ownerDocument.adoptNode(createFragment());
  let previous = '', run: HTMLElement | undefined;
  for (const { segment } of graphemes.segment(text)) {
    const kind = /^[\p{L}\p{M}]/u.test(segment) ? 'letter' : /^\p{N}/u.test(segment) ? 'number'
      : /^\p{P}/u.test(segment) ? 'punctuation' : /^\s+$/u.test(segment) ? '' : 'special';
    if (!kind) { fragment.append(segment); run = undefined; }
    else if (run && previous === kind) run.append(segment);
    else {
      run = fragment.createSpan();
      run.className = `zan-tag-${kind}`; run.textContent = segment; fragment.append(run);
    }
    previous = kind;
  }
  container.classList.add('zan-tag-text');
  container.replaceChildren(fragment);
}
