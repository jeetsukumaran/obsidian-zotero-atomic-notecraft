/** Disposable worker requests share deadlines, cancellation, and response validation. */
export class WorkerTask<Input, Result> {
  private worker?: Worker;
  private sequence = 0;
  private pending?: { reject(error: Error): void; cleanup(): void };
  constructor(private readonly source: string, private readonly label: string, private readonly initialize?: () => unknown) {}

  get initialized(): boolean { return this.worker !== undefined; }

  run(input: Input, signal?: AbortSignal): Promise<Result> {
    if (this.pending) this.dispose();
    if (signal?.aborted) return Promise.reject(new Error(`${this.label} cancelled.`));
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      let timer: number;
      const cancel = (): void => this.dispose(new Error(`${this.label} cancelled.`));
      const deadline = (): void => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => this.dispose(new Error(`${this.label} exceeded 3 seconds. Simplify the query or regular expression.`)), 3000);
      };
      this.pending = { reject, cleanup: () => { window.clearTimeout(timer); signal?.removeEventListener('abort', cancel); } };
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        if (!this.worker) {
          const url = URL.createObjectURL(new Blob([this.source], { type: 'text/javascript' }));
          try { this.worker = new Worker(url); } finally { URL.revokeObjectURL(url); }
          if (this.initialize) this.worker.postMessage(this.initialize());
        }
        this.worker.onerror = event => { if (id === this.sequence && this.pending) this.dispose(new Error(event.message || `${this.label} failed.`)); };
        this.worker.onmessage = (event: MessageEvent<{ id: number; progress?: boolean; result?: Result; error?: string }>) => {
          if (event.data.id !== id || id !== this.sequence || !this.pending) return;
          if (event.data.progress) { deadline(); return; }
          this.pending.cleanup(); this.pending = undefined;
          if (event.data.error) reject(new Error(event.data.error));
          else if (event.data.result !== undefined) resolve(event.data.result);
          else reject(new Error(`${this.label} worker returned no result.`));
        };
        deadline(); this.worker.postMessage({ id, input });
      } catch (error) { this.dispose(error instanceof Error ? error : new Error(String(error))); }
    });
  }

  dispose(reason = new Error(`${this.label} superseded.`)): void {
    this.pending?.cleanup(); this.pending?.reject(reason); this.pending = undefined;
    this.worker?.terminate(); this.worker = undefined;
  }
}

export async function runWorkerTask<Input, Result>(source: string, input: Input, label: string, signal: AbortSignal): Promise<Result> {
  const task = new WorkerTask<Input, Result>(source, label);
  try { return await task.run(input, signal); } finally { task.dispose(); }
}
