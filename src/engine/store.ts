import { DEFAULT_SETTINGS, type ColoringSession, type SavedProgress, type Settings } from "./session.js";

/** The only storage the app needs: small values by key. IndexedDB in the browser, a Map in tests. */
export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export type BatchOp = { op: "set"; key: string; value: unknown } | { op: "delete"; key: string };

/** A store that can list keys and apply several writes as one all-or-nothing change (an IndexedDB transaction in the app). */
export interface BatchStore extends KeyValueStore {
  keys(prefix?: string): Promise<string[]>;
  batch(ops: BatchOp[]): Promise<void>;
}

export class MemoryStore implements BatchStore {
  readonly data = new Map<string, string>();
  async keys(prefix = ""): Promise<string[]> {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix)).sort();
  }
  /** All-or-nothing: every value is serialised first, and only if all succeed is anything applied. */
  async batch(ops: BatchOp[]): Promise<void> {
    const next = new Map(this.data);
    for (const o of ops) {
      if (o.op === "delete") next.delete(o.key);
      else {
        const text = JSON.stringify(o.value);
        if (text === undefined) throw new Error(`value for ${o.key} cannot be stored`);
        next.set(o.key, text);
      }
    }
    this.data.clear();
    for (const [k, v] of next) this.data.set(k, v);
  }
  async get<T>(key: string): Promise<T | undefined> {
    const raw = this.data.get(key);
    return raw === undefined ? undefined : (JSON.parse(raw) as T);
  }
  async set(key: string, value: unknown): Promise<void> {
    this.data.set(key, JSON.stringify(value));
  }
  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
}

export class IndexedDbStore implements BatchStore {
  private db: Promise<IDBDatabase> | null = null;
  private readonly name: string;

  constructor(name = "color-anything") {
    this.name = name;
  }

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(this.name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.db;
  }

  private async run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction("kv", mode);
      const req = work(tx.objectStore("kv"));
      // Resolve when the transaction has committed, not merely when the request was queued.
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  get<T>(key: string): Promise<T | undefined> {
    return this.run("readonly", (s) => s.get(key)) as Promise<T | undefined>;
  }
  async keys(prefix = ""): Promise<string[]> {
    const all = (await this.run("readonly", (s) => s.getAllKeys())) as IDBValidKey[];
    return all.filter((k): k is string => typeof k === "string" && k.startsWith(prefix)).sort();
  }
  async set(key: string, value: unknown): Promise<void> {
    await this.run("readwrite", (s) => s.put(value, key));
  }
  async delete(key: string): Promise<void> {
    await this.run("readwrite", (s) => s.delete(key));
  }
  /** One IndexedDB transaction: it commits every write or, if any fails, none (the browser guarantees this). */
  async batch(ops: BatchOp[]): Promise<void> {
    const db = await this.open();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("the transaction was aborted"));
      try {
        const store = tx.objectStore("kv");
        for (const o of ops) (o.op === "delete" ? store.delete(o.key) : store.put(o.value, o.key));
      } catch (error) {
        tx.abort(); // e.g. a value that cannot be cloned: undo what was queued
        reject(error);
      }
    });
  }
}

export function createStore(): BatchStore {
  return typeof indexedDB === "undefined" ? new MemoryStore() : new IndexedDbStore();
}

const progressKey = (pageId: string) => `progress:${pageId}`;
const SETTINGS_KEY = "settings";

export async function loadProgress(store: KeyValueStore, pageId: string): Promise<SavedProgress | null> {
  try {
    return (await store.get<SavedProgress>(progressKey(pageId))) ?? null;
  } catch {
    return null;
  }
}

export async function loadSettings(store: KeyValueStore): Promise<Settings> {
  try {
    const saved = await store.get<Partial<Settings>>(SETTINGS_KEY);
    const pick = (k: keyof Settings) => (typeof saved?.[k] === "boolean" ? { [k]: saved[k] } : {});
    return { ...DEFAULT_SETTINGS, ...pick("autoAdvance"), ...pick("autoSelect"), ...pick("highlight") };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/**
 * Saves the session after every change, with no debounce: a fill is on its way to disk the moment it happens. Writes are
 * serialised and coalesced (if several changes land while one write is in flight, only the newest is written next).
 */
export class ProgressPersistence {
  private unsubscribe: (() => void) | null = null;
  private writing: Promise<void> | null = null;
  private dirty = false;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<() => void>();
  /** Set when the last write failed (storage full or unavailable); the app keeps working in memory and retries. */
  error: unknown = null;
  /**
   * Three different things, kept apart on purpose:
   *  - requestedVersion: the newest session state a save was asked for (a write *requested*);
   *  - durableVersion: the newest state whose IndexedDB transaction has *completed* (the browser has accepted it);
   *  - what is *restored* after a reload is checked by loading it back (see the reliability tests).
   * Starting a write is not durability: until durableVersion catches up, that much work exists only in memory.
   */
  readonly stats = { requestedVersion: 0, durableVersion: 0, writes: 0, failures: 0 };
  private readonly store: KeyValueStore;
  private readonly session: ColoringSession;
  private readonly key: string;
  private readonly onSaved?: (snapshot: SavedProgress) => Promise<unknown> | unknown;

  /** `id` names the record (`progress:<id>`): a project id in the app; the picture's id (Slice 1A's layout) by default. */
  constructor(store: KeyValueStore, session: ColoringSession, options: { id?: string; onSaved?: (snapshot: SavedProgress) => Promise<unknown> | unknown } = {}) {
    this.store = store;
    this.session = session;
    this.key = options.id ?? session.page.id;
    this.onSaved = options.onSaved;
  }

  get isDurable(): boolean {
    return this.stats.durableVersion >= this.stats.requestedVersion;
  }

  /** Be told when saving starts failing or recovers. */
  subscribeStatus(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  start(): void {
    this.unsubscribe ??= this.session.subscribe(() => this.schedule());
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
  }

  /** Resolves once everything changed so far has been written. */
  async flush(): Promise<void> {
    while (this.writing) await this.writing;
  }

  private schedule(): void {
    this.stats.requestedVersion = this.session.version;
    this.dirty = true;
    if (this.writing) return;
    this.writing = this.drain().finally(() => {
      this.writing = null;
    });
  }

  private async drain(): Promise<void> {
    while (this.dirty) {
      this.dirty = false;
      const version = this.session.version;
      const before = this.error !== null;
      try {
        await this.store.set(progressKey(this.key), this.session.snapshot());
        await this.store.set(SETTINGS_KEY, { ...this.session.settings });
        await this.onSaved?.(this.session.snapshot());
        this.stats.durableVersion = version;
        this.stats.writes++;
        this.error = null;
      } catch (error) {
        this.error = error;
        this.stats.failures++;
        // Don't give up: storage may free up (or come back). Try again soon, with the newest state.
        if (this.unsubscribe && !this.retry) {
          this.retry = setTimeout(() => {
            this.retry = null;
            if (this.unsubscribe) this.schedule();
          }, 3000);
          // A retry must never be the thing that keeps a process alive (matters for Node and tests; a no-op in browsers).
          (this.retry as unknown as { unref?: () => void }).unref?.();
        }
      }
      if (before !== (this.error !== null)) for (const l of [...this.listeners]) l();
    }
  }
}

export async function clearProgress(store: KeyValueStore, pageId: string): Promise<void> {
  await store.delete(progressKey(pageId));
}
