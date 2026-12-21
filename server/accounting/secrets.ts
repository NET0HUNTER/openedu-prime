import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * AES-256-GCM encrypted secrets vault stored outside `db.json` (in `server/data/.secrets.json`).
 * Ensures gateway keys, bank API tokens, e-invoicing API keys, and QuickBooks/Xero OAuth tokens
 * are NEVER stored plaintext in `db.json` and NEVER leaked back over REST APIs.
 */

export const MODEL_SECRET_FIELDS: Record<string, string[]> = {
  'payment.provider': ['consumer_key', 'consumer_secret', 'passkey', 'api_key', 'webhook_secret'],
  'account.bank.feed.config': ['api_key', 'client_secret', 'webhook_secret'],
  'account.einvoice.config': ['api_key', 'cmc_key'],
  'account.external.connector': ['client_id', 'client_secret', 'access_token', 'refresh_token', 'api_key', 'webhook_secret'],
};

export const SECRET_MASK = '••••••••';

const DATA_DIR = path.resolve(process.cwd(), 'server', 'data');
const VAULT_FILE = path.join(DATA_DIR, '.secrets.json');
const KEY_FILE = path.join(DATA_DIR, '.vault.key');

interface EncryptedPayload {
  iv: string;
  tag: string;
  data: string;
}

type VaultMap = Record<string, EncryptedPayload>;

let memoryVault: VaultMap = {};
let cachedKey: Buffer | null = null;

function getMasterKey(): Buffer {
  if (cachedKey) return cachedKey;
  const envKey = process.env.SABIEDU_SECRET_KEY;
  if (envKey && envKey.trim().length > 0) {
    cachedKey = crypto.createHash('sha256').update(envKey.trim()).digest();
    return cachedKey;
  }
  if (process.env.VITEST) {
    cachedKey = crypto.createHash('sha256').update('sabiedu-vitest-ephemeral-vault-key').digest();
    return cachedKey;
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(KEY_FILE)) {
      const hex = fs.readFileSync(KEY_FILE, 'utf8').trim();
      if (hex.length === 64) {
        cachedKey = Buffer.from(hex, 'hex');
        return cachedKey;
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(KEY_FILE, generated.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    cachedKey = generated;
    return cachedKey;
  } catch {
    cachedKey = crypto.createHash('sha256').update('sabiedu-local-fallback-vault-key').digest();
    return cachedKey;
  }
}

function loadVault(): VaultMap {
  if (process.env.VITEST) return memoryVault;
  try {
    if (fs.existsSync(VAULT_FILE)) {
      return JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8')) as VaultMap;
    }
  } catch {
    // Corrupted or unreadable vault starts clean
  }
  return {};
}

function saveVault(vault: VaultMap): void {
  if (process.env.VITEST) {
    memoryVault = vault;
    return;
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${VAULT_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(vault, null, 2), { encoding: 'utf8', mode: 0o600 });
  try {
    fs.renameSync(tmp, VAULT_FILE);
  } catch {
    fs.copyFileSync(tmp, VAULT_FILE);
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  }
}

function encryptSecret(plaintext: string): EncryptedPayload {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
}

function decryptSecret(payload: EncryptedPayload): string {
  const key = getMasterKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(payload.data, 'base64')), decipher.final()]);
  return decrypted.toString('utf8');
}

function secretKey(model: string, recordId: number, field: string): string {
  return `${model}:${recordId}:${field}`;
}

export function setRecordSecret(model: string, recordId: number, field: string, value: string): void {
  const vault = loadVault();
  const k = secretKey(model, recordId, field);
  const trimmed = String(value ?? '').trim();
  if (!trimmed) {
    delete vault[k];
  } else {
    vault[k] = encryptSecret(trimmed);
  }
  saveVault(vault);
}

export function getRecordSecret(model: string, recordId: number, field: string): string | undefined {
  const vault = loadVault();
  const entry = vault[secretKey(model, recordId, field)];
  if (!entry) return undefined;
  try {
    return decryptSecret(entry);
  } catch {
    return undefined;
  }
}

export function hasRecordSecret(model: string, recordId: number, field: string): boolean {
  const vault = loadVault();
  return Boolean(vault[secretKey(model, recordId, field)]);
}

/**
 * Extract any secret fields from an incoming create/write payload, encrypt them into the vault,
 * and replace them in `db.json` with a safe boolean/masked indicator so plaintext is NEVER persisted to `db.json`.
 */
export function extractAndVaultSecrets(model: string, recordId: number, vals: Record<string, any>): Record<string, any> {
  const fields = MODEL_SECRET_FIELDS[model];
  if (!fields || !fields.length) return vals;
  const sanitized = { ...vals };
  for (const field of fields) {
    if (!(field in sanitized)) continue;
    const raw = sanitized[field];
    if (raw === SECRET_MASK) {
      // Unchanged masked value sent back from form UI -> preserve existing vault value
      delete sanitized[field];
      continue;
    }
    if (raw === '' || raw === null || raw === undefined) {
      setRecordSecret(model, recordId, field, '');
      sanitized[field] = '';
    } else {
      setRecordSecret(model, recordId, field, String(raw));
      sanitized[field] = SECRET_MASK;
    }
  }
  return sanitized;
}

/**
 * Mask secret fields on read/hydrate so API responses never expose plaintext credentials.
 */
export function maskRecordSecrets(model: string, record: Record<string, any>): Record<string, any> {
  const fields = MODEL_SECRET_FIELDS[model];
  if (!fields || !fields.length) return record;
  const out = { ...record };
  for (const field of fields) {
    const existsInVault = hasRecordSecret(model, Number(record.id), field);
    if (existsInVault) {
      out[field] = SECRET_MASK;
    } else if (out[field] && out[field] !== SECRET_MASK) {
      // Migrate any legacy plaintext value automatically into the encrypted vault
      setRecordSecret(model, Number(record.id), field, String(out[field]));
      out[field] = SECRET_MASK;
    } else {
      out[field] = '';
    }
  }
  return out;
}

/**
 * Retrieve all decrypted secrets for internal server-side HTTP adapter calls only.
 */
export function getAllRecordSecrets(model: string, recordId: number, fallbackRec?: Record<string, any>): Record<string, string> {
  const fields = MODEL_SECRET_FIELDS[model] ?? [];
  const res: Record<string, string> = {};
  for (const field of fields) {
    const val = getRecordSecret(model, recordId, field);
    if (val) {
      res[field] = val;
    } else if (fallbackRec && fallbackRec[field] && fallbackRec[field] !== SECRET_MASK) {
      res[field] = String(fallbackRec[field]);
    }
  }
  return res;
}

export function clearMemoryVaultForTests(): void {
  memoryVault = {};
}
