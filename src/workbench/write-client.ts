import timers from 'node:timers';
import { errorMessage, isObject } from '../types';
import { localEndpoint, type HttpOptions, type HttpRequest, type HttpResponse } from '../zotero';

export const WRITE_BATCH_SIZE = 50;
export const DEFAULT_WRITE_INTERVAL_SECONDS = 25;
const MAX_RATE_LIMIT_RETRIES = 3;
const AUTHORIZATION_WINDOW_MS = 60_000;
const AUTHORIZATIONS_PER_WINDOW = 5;
export type WriteProgress = (message: string) => void;
export class WriteStoppedError extends Error {}
export class WriteCancelled extends WriteStoppedError {}

export function responseHeader(response: HttpResponse, name: string): string | undefined {
  return Object.entries(response.headers).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
}

/** One instance per endpoint owns authorization, scheduling and serialization for every workbench. */
export class ZoteroWriteClient {
  readonly origin: string;
  server = '';
  private key = '';
  private remember = false;
  private lastWrite = -Infinity;
  private blockedUntil = 0;
  private authorizationTimes: number[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(endpoint: string, private readonly request: HttpRequest,
    private readonly intervalSeconds: () => number = () => DEFAULT_WRITE_INTERVAL_SECONDS) {
    this.origin = localEndpoint(endpoint);
  }

  async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try { return await operation(); } finally { release(); }
  }

  checkCancelled(signal?: AbortSignal): void {
    if (signal?.aborted) throw new WriteCancelled('Operation cancelled.');
  }

  private async wait(until: number, reason: string, signal?: AbortSignal, progress?: WriteProgress): Promise<void> {
    this.checkCancelled(signal);
    while (Date.now() < until) {
      progress?.(`${reason}: waiting ${Math.ceil((until - Date.now()) / 1000)} seconds. Stop cancels the wait.`);
      this.checkCancelled(signal);
      await new Promise<void>((resolve, reject) => {
        const cancel = () => { timers.clearTimeout(timer); reject(new WriteCancelled('Operation cancelled.')); };
        const timer = timers.setTimeout(() => { signal?.removeEventListener('abort', cancel); resolve(); }, Math.min(1000, until - Date.now()));
        signal?.addEventListener('abort', cancel, { once: true });
      });
      this.checkCancelled(signal);
    }
  }

  async rateLimited(response: HttpResponse, attempt: number, signal?: AbortSignal, progress?: WriteProgress): Promise<void> {
    const value = responseHeader(response, 'Retry-After');
    const seconds = value?.trim() && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
    const delay = Number.isFinite(seconds) ? seconds * 1000 : value && Number.isFinite(Date.parse(value)) ? Date.parse(value) - Date.now() : 60_000;
    this.blockedUntil = Math.max(this.blockedUntil, Date.now() + Math.max(1000, delay));
    if (attempt >= MAX_RATE_LIMIT_RETRIES) throw new WriteStoppedError('Zotero is still rate limiting requests (HTTP 429). Stopped after three retries. Refresh and review remaining changes later.');
    await this.wait(this.blockedUntil, `Zotero request limit (HTTP 429), retry ${attempt + 1} of ${MAX_RATE_LIMIT_RETRIES}`, signal, progress);
  }

  private async send(url: string, options?: HttpOptions, connect = false, signal?: AbortSignal): Promise<HttpResponse> {
    let timer: ReturnType<typeof timers.setTimeout> | undefined;
    let response: HttpResponse;
    let cancel: (() => void) | undefined;
    this.checkCancelled(signal);
    try {
      response = await Promise.race([this.request(url, { method: options?.method ?? 'GET', ...options,
        headers: { ...options?.headers, ...(!connect && this.server ? { 'Zotero-Server-ID': this.server } : {}) } }),
      new Promise<never>((_, reject) => { timer = timers.setTimeout(() => reject(new Error('Zotero did not respond.')), url.endsWith('/authorize') ? 120_000 : 30_000); }),
      new Promise<never>((_, reject) => {
        cancel = () => reject(new WriteCancelled('Operation cancelled.'));
        signal?.addEventListener('abort', cancel, { once: true });
      })]);
    } catch (error) {
      if (error instanceof WriteCancelled) throw error;
      this.key = '';
      throw new WriteStoppedError(`Could not communicate with Zotero at ${this.origin}. Make sure Zotero is open and “Allow other applications on this computer to communicate with Zotero” is enabled in Zotero Settings → Advanced. Check “Zotero URL” in the plugin settings. Details: ${errorMessage(error)}`);
    } finally { timers.clearTimeout(timer); if (cancel) signal?.removeEventListener('abort', cancel); }
    const server = responseHeader(response, 'Zotero-Server-ID');
    if (server && !connect && this.server && server !== this.server) {
      this.key = '';
      throw new WriteStoppedError('The Zotero instance changed. Refresh and preview again.');
    }
    // Zotero's HTTP router omits API headers on errors such as an unsupported endpoint.
    // Preserve the HTTP failure for callers; a successful response still requires identity.
    if (!server) {
      if (response.status >= 400) return response;
      this.key = '';
      throw new WriteStoppedError('Zotero returned a successful response without its server identity. Local writes cannot be verified.');
    }
    if (server !== this.server) this.key = '';
    this.server = server;
    return response;
  }

  async read(url: string, signal?: AbortSignal, progress?: WriteProgress, connect = false): Promise<HttpResponse> {
    for (let attempt = 0; ; attempt++) {
      await this.wait(this.blockedUntil, 'Zotero request limit', signal, progress);
      const response = await this.send(url, undefined, connect, signal);
      if (response.status !== 429) return response;
      await this.rateLimited(response, attempt, signal, progress);
    }
  }

  async beginBatch(signal?: AbortSignal, progress?: WriteProgress): Promise<void> {
    await this.wait(Math.max(this.blockedUntil, this.lastWrite + this.intervalSeconds() * 1000), 'Between Zotero batches', signal, progress);
    if (this.key) return;
    for (let attempt = 0; ; attempt++) {
      this.authorizationTimes = this.authorizationTimes.filter(time => Date.now() - time < AUTHORIZATION_WINDOW_MS);
      if (this.authorizationTimes.length >= AUTHORIZATIONS_PER_WINDOW) {
        await this.wait(this.authorizationTimes[0]! + AUTHORIZATION_WINDOW_MS, 'Zotero permission prompt limit', signal, progress);
      }
      this.checkCancelled(signal);
      progress?.('Waiting for Zotero permission. Allow approves this batch; Always Allow covers later batches too.');
      this.authorizationTimes.push(Date.now());
      const response = await this.send(`${this.origin}/api/local/authorize`, { method: 'POST', body: JSON.stringify({ appName: 'Obsidian — Zotero workbench' }) });
      if (response.status === 429) { await this.rateLimited(response, attempt, signal, progress); continue; }
      if (response.status !== 200) throw new WriteStoppedError(response.status === 403 ? 'Zotero permission was denied. No further batches were attempted.' : `Zotero authorization failed (HTTP ${response.status}).`);
      const data: unknown = JSON.parse(response.text);
      if (!isObject(data) || typeof data.key !== 'string' || !/^[a-zA-Z0-9]{32}$/.test(data.key)) throw new WriteStoppedError('Invalid Zotero authorization response.');
      this.key = data.key; this.remember = data.remember === true;
      this.checkCancelled(signal);
      return;
    }
  }

  /** Only explicit HTTP rejection is retryable; callers must never replay an uncertain write. */
  async write(url: string, options: HttpOptions): Promise<HttpResponse> {
    this.lastWrite = Date.now();
    try { return await this.send(url, { ...options, headers: { ...options.headers, 'Zotero-API-Key': this.key } }); }
    finally { if (!this.remember) this.key = ''; }
  }

  invalidateAuthorization(): void { this.key = ''; }
}
