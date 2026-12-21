import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

export interface PersistedDbState {
  seq: Record<string, number>;
  tables: Record<string, Record<string, any>[]>;
}

export interface StorageAdapter {
  readonly driver: 'json' | 'sqlite';
  readonly location: string;
  load(): PersistedDbState | null;
  save(state: PersistedDbState): void;
  health(): { driver: string; location: string; walMode?: boolean; tableCount?: number };
}

/**
 * Atomic JSON file persistence adapter (Windows NTFS EPERM-safe write-ahead temp + rename).
 */
export class JsonFileStorageAdapter implements StorageAdapter {
  readonly driver = 'json' as const;
  readonly location: string;

  constructor(filePath: string) {
    this.location = filePath;
  }

  load(): PersistedDbState | null {
    if (!fs.existsSync(this.location)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(this.location, 'utf8'));
      if (raw && typeof raw === 'object' && raw.tables) {
        return { seq: raw.seq ?? {}, tables: raw.tables ?? {} };
      }
    } catch {
      // Fallback to fresh seed if unreadable
    }
    return null;
  }

  save(state: PersistedDbState): void {
    fs.mkdirSync(path.dirname(this.location), { recursive: true });
    const payload = JSON.stringify(state);
    const tmp = `${this.location}.tmp`;
    fs.writeFileSync(tmp, payload, 'utf8');
    try {
      fs.renameSync(tmp, this.location);
    } catch {
      fs.writeFileSync(this.location, payload, 'utf8');
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
  }

  health() {
    return { driver: this.driver, location: this.location };
  }
}

/**
 * ACID WAL-Mode SQLite Storage Adapter powered by Node's built-in `node:sqlite` (`DatabaseSync`).
 * Activates automatically when `SABIEDU_STORAGE_DRIVER=sqlite` (zero external native dependencies).
 * Stores every ERP model record individually in `erp_records(model, id, payload)` and sequences in `erp_sequences(model, next_val)`
 * inside an explicit `BEGIN IMMEDIATE ... COMMIT` transaction for multi-bursar crash safety.
 */
export class SqliteWalStorageAdapter implements StorageAdapter {
  readonly driver = 'sqlite' as const;
  readonly location: string;
  private db: any = null;

  constructor(dbPath: string) {
    this.location = dbPath;
  }

  private open(): any {
    if (this.db) return this.db;
    fs.mkdirSync(path.dirname(this.location), { recursive: true });
    const req = createRequire(import.meta.url);
    const sqlite = req('node:sqlite');
    const db = new sqlite.DatabaseSync(this.location);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
    db.exec(`
      CREATE TABLE IF NOT EXISTS erp_sequences (
        model TEXT PRIMARY KEY,
        next_val INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS erp_records (
        model TEXT NOT NULL,
        id INTEGER NOT NULL,
        payload TEXT NOT NULL,
        PRIMARY KEY (model, id)
      );
      CREATE INDEX IF NOT EXISTS idx_erp_records_model ON erp_records(model);
    `);
    this.db = db;
    return db;
  }

  load(): PersistedDbState | null {
    if (!fs.existsSync(this.location)) return null;
    try {
      const db = this.open();
      const seqRows = db.prepare('SELECT model, next_val FROM erp_sequences').all() as { model: string; next_val: number }[];
      const recRows = db.prepare('SELECT model, payload FROM erp_records ORDER BY model, id').all() as { model: string; payload: string }[];
      if (seqRows.length === 0 && recRows.length === 0) return null;
      const seq: Record<string, number> = {};
      for (const r of seqRows) seq[r.model] = Number(r.next_val);
      const tables: Record<string, Record<string, any>[]> = {};
      for (const r of recRows) {
        if (!tables[r.model]) tables[r.model] = [];
        tables[r.model].push(JSON.parse(r.payload));
      }
      return { seq, tables };
    } catch {
      return null;
    }
  }

  save(state: PersistedDbState): void {
    const db = this.open();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('DELETE FROM erp_sequences; DELETE FROM erp_records;');
      const insSeq = db.prepare('INSERT INTO erp_sequences(model, next_val) VALUES (?, ?)');
      for (const [model, val] of Object.entries(state.seq)) {
        insSeq.run(model, Number(val));
      }
      const insRec = db.prepare('INSERT INTO erp_records(model, id, payload) VALUES (?, ?, ?)');
      for (const [model, rows] of Object.entries(state.tables)) {
        for (const row of rows) {
          insRec.run(model, Number(row.id), JSON.stringify(row));
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  close(): void {
    if (this.db) {
      try { this.db.close(); } catch { /* ignore */ }
      this.db = null;
    }
  }

  health() {
    const db = this.open();
    const row = db.prepare('SELECT COUNT(DISTINCT model) AS cnt FROM erp_records').get() as { cnt: number };
    return { driver: this.driver, location: this.location, walMode: true, tableCount: Number(row?.cnt ?? 0) };
  }
}

export function createStorageAdapter(dataDir: string): StorageAdapter {
  const driver = String(process.env.SABIEDU_STORAGE_DRIVER || 'json').toLowerCase();
  if (driver === 'sqlite') {
    return new SqliteWalStorageAdapter(path.join(dataDir, 'sabiedu.sqlite'));
  }
  return new JsonFileStorageAdapter(path.join(dataDir, 'db.json'));
}

export const POSTGRES_SCHEMA_DDL = `-- SabiEdu Production PostgreSQL ACID Ledger Storage Schema
CREATE TABLE IF NOT EXISTS erp_sequences (
  model TEXT PRIMARY KEY,
  next_val BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS erp_records (
  model TEXT NOT NULL,
  id BIGINT NOT NULL,
  company_id BIGINT,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (model, id)
);
CREATE INDEX IF NOT EXISTS idx_erp_records_model_company ON erp_records (model, company_id);
CREATE INDEX IF NOT EXISTS idx_erp_records_payload_gin ON erp_records USING GIN (payload);
`;
