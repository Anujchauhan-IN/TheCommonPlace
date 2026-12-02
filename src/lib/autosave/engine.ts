import { sameSnapshot, type DraftSnapshot } from './snapshot';
import { bufferKey, ConcurrentWriteError, type DraftRecord, type DraftStore, type PendingSave } from './store';

export type SaveFailure = 'offline' | 'auth' | 'conflict' | 'invalid' | 'wrong-admin';
export type SaveResponse = { ok: true; base: number; draft: number } | { ok: false; reason: SaveFailure; message?: string };
export interface Transport {
  save(excerptId: string, adminId: string, request: PendingSave): Promise<SaveResponse>;
  /** Returns the currently signed-in, fully authorized administrator and refreshes the request token. */
  session(): Promise<{ adminId: string } | null>;
}
/** `empty`: a new excerpt without a passage exists only on this device. `device`: the server was unreachable. */
export type SaveStatus = 'idle' | 'unsaved' | 'saving' | 'saved' | 'empty' | 'device' | 'invalid' | 'conflict' | 'signin' | 'wrong-admin';
export type StorageWarning = 'full' | 'unavailable' | null;
export interface EngineState { status: SaveStatus; storage: StorageWarning; message: string; base: number | null; draft: number | null; unsynced: boolean; /** The latest content is confirmed stored in the device buffer. */ deviceSaved: boolean }

export interface EngineOptions {
  adminId: string;
  excerptId: string;
  snapshot: DraftSnapshot;
  base: number | null;
  draft: number | null;
  store: DraftStore;
  transport: Transport;
  onState?: (state: EngineState) => void;
  /** A device buffer to continue from, including any unacknowledged request. */
  adopt?: DraftRecord | null;
  /** The starting snapshot is not yet on the server. */
  dirty?: boolean;
  idleDelay?: number;
  persistDelay?: number;
  newId?: () => string;
}

const BLOCKED: readonly SaveStatus[] = ['conflict', 'signin', 'wrong-admin'];

export class AutosaveEngine {
  private current: DraftSnapshot;
  private base: number | null;
  private draft: number | null;
  private generation = 0;
  private acknowledged = 0;
  private persisted = -1;
  private pending: (PendingSave & { generation: number }) | null = null;
  private key: string;
  private stamp: string | null = null;
  private isCopy = false;
  private status: SaveStatus = 'idle';
  private storage: StorageWarning = null;
  private message = '';
  private writes: Promise<void> = Promise.resolve();
  private inFlight: Promise<SaveStatus> | null = null;
  private resuming: Promise<SaveStatus> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private persistTimer: ReturnType<typeof setTimeout> | undefined;
  private retryDelay = 2000;
  private stopped = false;
  private readonly newId: () => string;

  constructor(private readonly options: EngineOptions) {
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.key = bufferKey(options.adminId, options.excerptId);
    const adopted = options.adopt;
    this.current = adopted?.snapshot ?? options.snapshot;
    this.base = adopted ? adopted.base : options.base;
    this.draft = adopted ? adopted.draft : options.draft;
    if (adopted) {
      this.stamp = adopted.stamp;
      if (adopted.pending) this.pending = { ...adopted.pending, generation: sameSnapshot(adopted.pending.snapshot, adopted.snapshot) ? 1 : 0 };
    }
    if (adopted || options.dirty) { this.generation = 1; this.status = 'unsaved'; void this.persist(); this.schedule(); }
  }

  get state(): EngineState {
    return { status: this.status, storage: this.storage, message: this.message, base: this.base, draft: this.draft, unsynced: this.generation !== this.acknowledged || this.pending !== null, deviceSaved: this.persisted === this.generation };
  }
  get snapshot(): DraftSnapshot { return this.current; }

  change(snapshot: DraftSnapshot): void {
    if (this.stopped || sameSnapshot(snapshot, this.current)) return;
    this.current = snapshot;
    this.generation += 1;
    if (!this.blocked) this.set('unsaved');
    else this.emit();
    clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => { void this.persist(); }, this.options.persistDelay ?? 250);
    this.schedule();
  }

  /** Writes the latest content to the device buffer. Writes run in order. */
  persist(): Promise<void> {
    clearTimeout(this.persistTimer);
    return this.writes = this.writes.then(async () => {
      if (!this.state.unsynced) return;
      const record = this.record();
      const generation = this.generation;
      try {
        await this.options.store.put(record, this.stamp);
        this.stamp = record.stamp;
        this.persisted = generation;
        this.setStorage(null);
        this.emit();
      } catch (error) {
        this.persisted = -1;
        if (!(error instanceof ConcurrentWriteError)) { this.setStorage(error); return; }
        // Another tab owns the buffer: keep both by moving this tab's content to a separate copy.
        this.key = `${bufferKey(this.options.adminId, this.options.excerptId)}:${this.newId()}`;
        this.isCopy = true;
        this.stamp = null;
        this.set('conflict', 'This excerpt is being edited in another tab. Both versions are kept.');
        const copy = this.record();
        try { await this.options.store.put(copy, null); this.stamp = copy.stamp; this.persisted = this.generation; this.emit(); } catch (failure) { this.setStorage(failure); }
      }
    });
  }

  /** Sends at most one request at a time. */
  save(): Promise<SaveStatus> {
    if (this.inFlight) return this.inFlight;
    if (this.stopped || this.blocked) return Promise.resolve(this.status);
    clearTimeout(this.saveTimer);
    return this.inFlight = this.attempt().finally(() => { this.inFlight = null; });
  }

  /** Saves until nothing is outstanding or progress is impossible. Used before explicit form submissions. */
  async flush(): Promise<SaveStatus> {
    await this.persist();
    let status = await this.save();
    while (status === 'unsaved' && !this.stopped) status = await this.save();
    return status;
  }

  /** Continues after sign-in, only for the administrator who started editing. */
  async resume(): Promise<SaveStatus> {
    if (this.status !== 'signin' && this.status !== 'wrong-admin') return this.save();
    const session = await this.options.transport.session();
    if (!session) return this.status;
    if (session.adminId !== this.options.adminId) { this.set('wrong-admin'); return this.status; }
    this.set('unsaved');
    return this.flush();
  }

  /** Called when the connection or the page returns: retries now, after confirming the sign-in if saving was paused. */
  reconnect(): Promise<SaveStatus> {
    if (this.stopped || !this.state.unsynced || this.status === 'conflict') return Promise.resolve(this.status);
    this.retryDelay = 2000;
    if (this.status !== 'signin' && this.status !== 'wrong-admin') return this.save();
    return this.resuming ??= this.resume().finally(() => { this.resuming = null; });
  }

  stop(): void { this.stopped = true; clearTimeout(this.saveTimer); clearTimeout(this.persistTimer); }

  private get blocked(): boolean { return BLOCKED.includes(this.status); }

  private async attempt(): Promise<SaveStatus> {
    if (!this.pending) {
      if (this.generation === this.acknowledged) { this.set('saved'); return this.status; }
      if (this.base === null && this.current.body === '') { await this.persist(); if (!this.blocked) this.set('empty'); return this.status; }
      this.pending = { mutationId: this.newId(), snapshot: this.current, base: this.base, draft: this.draft, generation: this.generation };
    }
    // The request is recorded before sending, so a retry after a lost response or restart is identical.
    await this.persist();
    if (this.blocked) return this.status;
    const request = this.pending;
    this.set('saving');
    let response: SaveResponse;
    try {
      response = await this.options.transport.save(this.options.excerptId, this.options.adminId, { mutationId: request.mutationId, snapshot: request.snapshot, base: request.base, draft: request.draft });
    } catch { response = { ok: false, reason: 'offline' }; }
    if (response.ok) {
      this.base = response.base;
      this.draft = response.draft;
      this.acknowledged = request.generation;
      this.pending = null;
      this.retryDelay = 2000;
      // The buffer moved to a separate copy while this request was travelling.
      if (this.blocked) return this.status;
      if (this.generation === this.acknowledged) { this.set('saved'); await this.clearAcknowledged(); }
      else { this.set('unsaved'); await this.persist(); this.schedule(); }
      // Content typed while the buffer was being cleared is still outstanding.
      if (this.status === 'saved' && this.generation !== this.acknowledged) this.set('unsaved');
      return this.status;
    }
    if (response.reason === 'offline') {
      this.set('device', response.message);
      this.schedule(this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 2, 30_000);
    } else if (response.reason === 'invalid') {
      this.pending = null;
      this.set('invalid', response.message);
      await this.persist();
    } else {
      // A refused buffer is never resumed over the server version, whatever the page later renders.
      if (response.reason === 'conflict') this.isCopy = true;
      this.set(response.reason === 'auth' ? 'signin' : response.reason, response.message);
      await this.persist();
    }
    return this.status;
  }

  /** Removes the buffer only while the acknowledged snapshot is still the current local generation. */
  private clearAcknowledged(): Promise<void> {
    clearTimeout(this.persistTimer);
    return this.writes = this.writes.then(async () => {
      if (this.state.unsynced || this.stamp === null) return;
      try { await this.options.store.remove(this.key, this.stamp); this.stamp = null; this.setStorage(null); }
      catch (error) { this.setStorage(error); }
    });
  }

  private record(): DraftRecord {
    const pending = this.pending ? { mutationId: this.pending.mutationId, snapshot: this.pending.snapshot, base: this.pending.base, draft: this.pending.draft } : null;
    return { key: this.key, adminId: this.options.adminId, excerptId: this.options.excerptId, snapshot: this.current, base: this.base, draft: this.draft, pending, copy: this.isCopy, stamp: this.newId(), savedAt: new Date().toISOString() };
  }

  private schedule(delay = this.options.idleDelay ?? 1200): void {
    clearTimeout(this.saveTimer);
    if (this.stopped || this.blocked) return;
    this.saveTimer = setTimeout(() => { void this.save(); }, delay);
  }
  private set(status: SaveStatus, message = ''): void { this.status = status; this.message = message; this.emit(); }
  private setStorage(error: unknown): void {
    const next: StorageWarning = !error ? null : (error as { name?: string }).name === 'QuotaExceededError' ? 'full' : 'unavailable';
    if (next !== this.storage) { this.storage = next; this.emit(); }
  }
  private emit(): void { this.options.onState?.(this.state); }
}
