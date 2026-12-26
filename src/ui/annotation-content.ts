import type { AnnotationContent } from '../annotation-content';
import type { RichContentRenderer } from '../rich-content';
import { renderRichContent } from './rich-content';

/** Keep text and image sections together, with a label for comments. */
export function renderAnnotationContent(content: AnnotationContent, renderImage: () => HTMLElement, renderer: RichContentRenderer, markdown: boolean): HTMLElement {
  const container = createDiv();
  container.className = 'zan-annotation-content';
  for (const part of content.parts) {
    const section = createDiv();
    section.className = 'zan-annotation-section';
    if (part.kind === 'text' && part.role === 'comment') {
      const heading = createDiv();
      heading.className = 'zan-annotation-label'; heading.textContent = 'Comment';
      section.append(heading);
    }
    if (part.kind === 'image') section.append(renderImage());
    else {
      const text = createEl(part.role === 'highlight' ? 'blockquote' : 'div');
      text.className = 'zan-annotation-text'; renderRichContent(text, part.text, renderer, markdown);
      section.append(text);
    }
    container.append(section);
  }
  return container;
}
