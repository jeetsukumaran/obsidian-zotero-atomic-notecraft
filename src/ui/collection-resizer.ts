export const DEFAULT_COLLECTION_WIDTH = 220;
const MIN_WIDTH = 180;
const MAX_WIDTH = 600;
export interface SidebarResizer { dispose(): void; fit(width: number): void; refresh(): void; }

/** A pane-local divider that also works after Obsidian moves the view to a popout. */
export function collectionResizer(pane: HTMLElement, divider: HTMLElement, grid: HTMLElement, preview: HTMLElement,
  initialWidth: number | undefined, maximumDefault: () => number, changed: (width: number | undefined) => void, redraw: () => void): SidebarResizer {
  const body = pane.parentElement!;
  const win = pane.ownerDocument.defaultView!;
  let automatic = initialWidth === undefined;
  let fitted = DEFAULT_COLLECTION_WIDTH;
  const automaticWidth = (): number => Math.max(MIN_WIDTH, Math.min(maximumDefault(), fitted));
  let preferred = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, initialWidth ?? automaticWidth()));
  let drag: { pointer: number; x: number; width: number } | undefined;
  let frame: number | undefined;
  const maximum = (): number => {
    const style = win.getComputedStyle(body), stacked = style.display === 'grid';
    const gaps = (parseFloat(style.columnGap) || 0) * (stacked ? 2 : preview.hidden ? 2 : 3);
    const remaining = body.clientWidth - (stacked ? 0 : preview.getBoundingClientRect().width)
      - divider.getBoundingClientRect().width - gaps - (parseFloat(win.getComputedStyle(grid).minWidth) || 0);
    return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, remaining));
  };
  const apply = (): void => {
    if (!body.clientWidth || !body.clientHeight) return;
    const max = maximum(), width = Math.min(preferred, max);
    pane.style.flexBasis = `${width}px`;
    body.style.setProperty('--zan-collection-width', `${width}px`);
    divider.setAttribute('aria-valuemin', String(MIN_WIDTH));
    divider.setAttribute('aria-valuemax', String(Math.round(max)));
    divider.setAttribute('aria-valuenow', String(Math.round(width)));
    divider.setAttribute('aria-valuetext', `${Math.round(width)} pixels`);
    if (frame === undefined) frame = win.requestAnimationFrame(() => { frame = undefined; redraw(); });
  };
  const update = (width: number): void => {
    automatic = false;
    preferred = Math.max(MIN_WIDTH, Math.min(maximum(), width));
    apply(); changed(preferred);
  };
  const down = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    event.preventDefault(); divider.focus();
    drag = { pointer: event.pointerId, x: event.clientX, width: pane.getBoundingClientRect().width };
    divider.setPointerCapture(event.pointerId); divider.addClass('is-dragging');
  };
  const move = (event: PointerEvent): void => {
    if (drag?.pointer === event.pointerId) update(drag.width + event.clientX - drag.x);
  };
  const stop = (): void => { drag = undefined; divider.removeClass('is-dragging'); };
  const fit = (width: number): void => {
    fitted = Math.max(DEFAULT_COLLECTION_WIDTH, width);
    if (automatic) { preferred = automaticWidth(); apply(); }
  };
  const reset = (): void => { automatic = true; preferred = automaticWidth(); apply(); changed(undefined); };
  const key = (event: KeyboardEvent): void => {
    if (event.key === 'Enter') { event.preventDefault(); reset(); return; }
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    update(event.key === 'Home' ? MIN_WIDTH : event.key === 'End' ? maximum()
      : pane.getBoundingClientRect().width + (event.key === 'ArrowLeft' ? -10 : 10));
  };
  divider.addEventListener('pointerdown', down); divider.addEventListener('pointermove', move);
  divider.addEventListener('lostpointercapture', stop); divider.addEventListener('keydown', key);
  divider.addEventListener('dblclick', reset);
  divider.title = 'Drag to resize. Double-click or press Enter to fit tag names automatically.';
  const observer = new ResizeObserver(apply); observer.observe(body); apply();
  return { fit, refresh: apply, dispose: () => {
    observer.disconnect(); if (frame !== undefined) win.cancelAnimationFrame(frame);
    if (drag && divider.hasPointerCapture(drag.pointer)) divider.releasePointerCapture(drag.pointer);
    divider.removeEventListener('pointerdown', down); divider.removeEventListener('pointermove', move);
    divider.removeEventListener('lostpointercapture', stop); divider.removeEventListener('keydown', key);
    divider.removeEventListener('dblclick', reset);
  } };
}
