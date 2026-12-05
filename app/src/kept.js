// The copy of the library kept in the browser between visits: records, the sync token they're
// up to date with, whether the first fetch finished, bodies already opened, and changes made here
// that iCloud hasn't had yet (waiting, in the order they were made). One IndexedDB
// database per signed-in Apple Account, deleted on sign out. `MemoryKept` is the same in memory,
// for tests and private windows.

const VERSION = 2;

function request(r) {
    return new Promise((resolve, reject) => {
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    });
}

function done(transaction) {
    return new Promise((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
    });
}

/// Asks the browser not to clear the kept copy when the disk is low (Safari decides for itself,
/// and still clears a site unused for 7 days). Returns whether it will.
export async function askToBeKept(storage = globalThis.navigator?.storage) {
    try {
        if (!storage?.persist) return false;
        return (await storage.persisted()) || (await storage.persist());
    } catch {
        return false;
    }
}

/// One database per Apple Account and iCloud environment, so Development's records never mix
/// with Production's.
export function databaseName(userRecordName, environment = 'production') {
    return environment === 'production' ? `vanilla-${userRecordName}` : `vanilla-${environment}-${userRecordName}`;
}

export class IndexedDBKept {
    constructor(name, indexedDB = globalThis.indexedDB) {
        this.name = name;
        this.idb = indexedDB;
        this.db = null;
    }

    async open() {
        if (this.db) return this.db;
        const opening = this.idb.open(this.name, VERSION);
        opening.onupgradeneeded = () => {
            const db = opening.result;
            const has = (name) => db.objectStoreNames.contains(name);
            if (!has('records')) db.createObjectStore('records', { keyPath: 'id' });
            if (!has('bodies')) db.createObjectStore('bodies', { keyPath: 'id' });
            if (!has('meta')) db.createObjectStore('meta');
            // Version 2: changes waiting to be sent, by a number that keeps their order.
            if (!has('waiting')) db.createObjectStore('waiting', { keyPath: 'key' });
        };
        const db = await request(opening);
        // Another tab signing out (which deletes this) or a newer page upgrading it waits until
        // every tab has let go; this one does, and opens it again when next asked.
        db.onversionchange = () => {
            db.close();
            if (this.db === db) this.db = null;
        };
        this.db = db;
        return this.db;
    }

    /// `{ records, token, complete, version, waiting }`: `version` is what the records were read as
    /// (`Sync.KEPT_VERSION`), 1 for a copy from before it was kept; `waiting`, the changes not
    /// sent yet, `{ key, op }` in the order they were made.
    async load() {
        const db = await this.open();
        const t = db.transaction(['records', 'meta', 'waiting'], 'readonly');
        const [records, token, complete, version, waiting] = await Promise.all([
            request(t.objectStore('records').getAll()),
            request(t.objectStore('meta').get('token')),
            request(t.objectStore('meta').get('complete')),
            request(t.objectStore('meta').get('version')),
            request(t.objectStore('waiting').getAll()),
        ]);
        return { records, token: token ?? null, complete: Boolean(complete), version: version ?? 1, waiting: byKey(waiting) };
    }

    /// Records put and removed, the token they bring the copy up to, and changes put waiting or
    /// sent, in one transaction, so the token never runs ahead of the records, and a change made
    /// here is kept together with its record.
    async save({ put = [], remove = [], token, complete, version, wait = [], sent = [] }) {
        const db = await this.open();
        const t = db.transaction(['records', 'meta', 'bodies', 'waiting'], 'readwrite');
        const records = t.objectStore('records');
        for (const record of put) records.put(record);
        for (const id of remove) {
            records.delete(id);
            t.objectStore('bodies').delete(id);
        }
        if (token !== undefined) t.objectStore('meta').put(token, 'token');
        if (complete !== undefined) t.objectStore('meta').put(complete, 'complete');
        if (version !== undefined) t.objectStore('meta').put(version, 'version');
        for (const entry of wait) t.objectStore('waiting').put(entry);
        for (const key of sent) t.objectStore('waiting').delete(key);
        await done(t);
    }

    async body(id) {
        const db = await this.open();
        const kept = await request(db.transaction('bodies', 'readonly').objectStore('bodies').get(id));
        return kept ? kept.markdown : null;
    }

    async saveBody(id, markdown) {
        const db = await this.open();
        const t = db.transaction('bodies', 'readwrite');
        t.objectStore('bodies').put({ id, markdown });
        await done(t);
    }

    /// Everything, gone: on sign out, or when the token has expired.
    async clear() {
        if (this.db) this.db.close();
        this.db = null;
        await request(this.idb.deleteDatabase(this.name));
    }
}

export class MemoryKept {
    constructor() {
        this.records = new Map();
        this.bodies = new Map();
        this.token = null;
        this.complete = false;
        this.version = 1;
        this.waiting = new Map();
        this.saves = 0;
    }

    async load() {
        return {
            records: [...this.records.values()], token: this.token, complete: this.complete, version: this.version,
            waiting: byKey([...this.waiting.values()].map((entry) => structuredClone(entry))),
        };
    }

    async save({ put = [], remove = [], token, complete, version, wait = [], sent = [] }) {
        for (const record of put) this.records.set(record.id, record);
        for (const id of remove) {
            this.records.delete(id);
            this.bodies.delete(id);
        }
        if (token !== undefined) this.token = token;
        if (complete !== undefined) this.complete = complete;
        if (version !== undefined) this.version = version;
        for (const entry of wait) this.waiting.set(entry.key, structuredClone(entry));
        for (const key of sent) this.waiting.delete(key);
        this.saves += 1;
    }

    async body(id) {
        return this.bodies.get(id) ?? null;
    }

    async saveBody(id, markdown) {
        this.bodies.set(id, markdown);
    }

    async clear() {
        this.records.clear();
        this.bodies.clear();
        this.token = null;
        this.complete = false;
        this.version = 1;
        this.waiting.clear();
    }
}

function byKey(entries) {
    return entries.sort((a, b) => a.key - b.key);
}
