import { errorMessage, type AnnotationContext } from '../types';
import type { AnnotationImageActions } from './annotation-image-actions';

type ImageResult = { src: string; error?: never } | { src?: never; error: string };

/** One snapshot's image reads, shared by visible cells and the detail preview. */
export class AnnotationImages {
  private readonly cache = new Map<string, Promise<ImageResult>>();
  private readonly pending = new Map<Element, () => void>();
  private readonly observer: IntersectionObserver;
  private disposed = false;

  constructor(root: HTMLElement, private readonly load: (context: AnnotationContext) => Promise<Uint8Array>, private readonly actions: AnnotationImageActions) {
    this.observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        // Tabulator keeps detached rows for reuse during virtual scrolling.
        // Observe until the cell becomes visible or the table data is replaced.
        if (!entry.isIntersecting) continue;
        const render = this.pending.get(entry.target);
        this.pending.delete(entry.target); this.observer.unobserve(entry.target);
        render?.();
      }
    }, { root });
  }

  private read(context: AnnotationContext): Promise<ImageResult> {
    const id = context.zt.stableID;
    const existing = this.cache.get(id);
    if (existing) { this.cache.delete(id); this.cache.set(id, existing); return existing; }
    const result = this.load(context).then(bytes => ({ src: `data:image/png;base64,${Buffer.from(bytes).toString('base64')}` }),
      error => ({ error: errorMessage(error) }));
    this.cache.set(id, result);
    // Bound retained image bytes; mounted image elements retain their own source.
    if (this.cache.size > 128) this.cache.delete(this.cache.keys().next().value!);
    return result;
  }

  render(context: AnnotationContext, size?: number): HTMLElement {
    const container = createDiv();
    container.className = 'zan-annotation-image';
    if (!context.annotation.hasImage) {
      container.textContent = '—'; container.setAttribute('aria-label', 'No annotation image');
      return container;
    }
    if (size !== undefined) {
      container.classList.add('zan-image-thumbnail');
      container.style.width = `${size}px`; container.style.height = `${size}px`;
    }
    container.textContent = 'Loading image…';
    const render = async (): Promise<void> => {
      const result = await this.read(context);
      if (this.disposed) return;
      container.replaceChildren();
      const unavailable = (message: string): void => {
        container.textContent = 'Image unavailable'; container.title = message;
        container.setAttribute('aria-label', `Image unavailable: ${message}`);
      };
      if (result.error !== undefined) { unavailable(result.error); return; }
      const img = createEl('img'); img.alt = 'Annotation image';
      img.addEventListener('error', () => unavailable('The cached annotation image could not be decoded.'), { once: true });
      img.addEventListener('load', () => { if (!this.disposed) this.actions.bind(img, context.zt.itemKey, size === undefined); }, { once: true });
      img.src = result.src;
      container.append(img);
    };
    if (size === undefined) void render();
    else { this.pending.set(container, () => { void render(); }); this.observer.observe(container); }
    return container;
  }

  clearCells(): void { this.observer.disconnect(); this.pending.clear(); }
  dispose(): void { this.disposed = true; this.clearCells(); this.cache.clear(); }
}
