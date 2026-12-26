import { liquidText } from './template-value';
import { toValue, type Emitter } from 'liquidjs';
import { isObject } from './types';

export type AnnotationContentPart =
  | { kind: 'text'; text: string; role?: 'highlight' | 'comment' }
  | { kind: 'image' };

/** Serializable cell content. Images refer to the current annotation and load only in the view. */
export interface AnnotationContent {
  kind: 'annotation-content';
  parts: AnnotationContentPart[];
  string: string;
}

export function annotationContent(parts: AnnotationContentPart[]): AnnotationContent {
  const value: AnnotationContent = { kind: 'annotation-content', parts,
    string: parts.flatMap(part => part.kind === 'text' ? [part.text] : []).join('\n') };
  // Text templates and Liquid string filters use readable text. Cloning retains only data.
  return Object.defineProperty(value, 'toString', { value: () => value.string });
}

export function combinedHighlightImageComment(annotation: { highlight: string; comment: string; hasImage: boolean }): AnnotationContent {
  const parts: AnnotationContentPart[] = [];
  if (annotation.highlight.trim()) parts.push({ kind: 'text', role: 'highlight', text: annotation.highlight.trim() });
  if (annotation.hasImage) parts.push({ kind: 'image' });
  if (annotation.comment.trim()) parts.push({ kind: 'text', role: 'comment', text: annotation.comment.trim() });
  return annotationContent(parts);
}

export function isAnnotationContent(value: unknown): value is AnnotationContent {
  return isObject(value) && value.kind === 'annotation-content' && typeof value.string === 'string' && Array.isArray(value.parts)
    && value.parts.every(part => isObject(part) && (part.kind === 'image' || (part.kind === 'text' && typeof part.text === 'string'
      && (part.role === undefined || part.role === 'highlight' || part.role === 'comment'))));
}

/** Keep labeled sections and images through Liquid interpolation, conditions, and includes. */
export class AnnotationContentEmitter implements Emitter {
  buffer = '';
  private readonly parts: AnnotationContentPart[] = [];
  private text = '';

  write(input: unknown): void {
    const value: unknown = toValue(input);
    if (Array.isArray(value)) { for (const item of value) this.write(item); return; }
    if (isAnnotationContent(value)) {
      this.flush();
      this.parts.push(...value.parts);
      this.buffer += value.string;
    } else {
      const text = liquidText(value);
      this.text += text;
      this.buffer += text;
    }
  }

  private flush(): void {
    if (this.text.trim()) this.parts.push({ kind: 'text', text: this.text });
    this.text = '';
  }

  result(): AnnotationContent {
    this.flush();
    return annotationContent(this.parts);
  }
}
