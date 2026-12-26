import { toValue, type Emitter } from 'liquidjs';

/** Liquid text composition, including its concatenation of interpolated arrays. */
export function liquidText(input: unknown): string {
  const value: unknown = toValue(input);
  // eslint-disable-next-line @typescript-eslint/no-base-to-string -- Match Liquid's text-emission contract; structured output is retained separately.
  return value == null ? '' : Array.isArray(value) ? value.map(liquidText).join('') : String(value);
}

/** Keep a single emitted value through conditions/includes and surrounding whitespace.
 * Multiple outputs compose text using Liquid's normal rules. Capture remains a Liquid operation.
 */
export class TemplateValue implements Emitter {
  buffer = '';
  private count = 0;
  private value: unknown;
  private nullOutput = false;

  write(input: unknown): void {
    const value: unknown = toValue(input);
    this.buffer += liquidText(value);
    if (value == null) { this.nullOutput = true; return; }
    if (typeof value === 'string' && value.trim() === '') return;
    this.count++;
    this.value = value;
  }

  result(): unknown {
    if (this.count === 0 && this.nullOutput) return null;
    return this.count === 1 && typeof this.value !== 'string' ? this.value : this.buffer;
  }
}
