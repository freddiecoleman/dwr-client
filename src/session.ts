import { abortable } from './abort.js';
import { type DwrClientConfig, type DwrSession, defineSession } from './config.js';
import type { SessionUpdate } from './parse.js';

/** Used only inside the client's serial queue; providers initialize once. */
export class SessionController {
  private current: DwrSession | null;
  constructor(private readonly source: DwrClientConfig['session']) {
    this.current =
      source.kind === 'fixed'
        ? source.initial
        : source.kind === 'generated'
          ? defineSession({
              scriptSessionId: `${crypto.randomUUID().replaceAll('-', '')}/node`,
              page: source.page,
            })
          : null;
  }
  snapshot(): DwrSession | null {
    return this.current;
  }
  async get(signal: AbortSignal): Promise<DwrSession> {
    if (this.current !== null) return this.current;
    if (this.source.kind !== 'provider') throw new Error('Uninitialized session');
    const provide = this.source.provide;
    const next = await abortable(
      Promise.resolve().then(() => provide(signal)),
      signal,
    );
    signal.throwIfAborted();
    this.current = defineSession(next);
    return this.current;
  }
  apply(update: SessionUpdate): void {
    if (update.kind === 'replace' && this.current !== null)
      this.current = defineSession({ ...this.current, scriptSessionId: update.scriptSessionId });
  }
}
