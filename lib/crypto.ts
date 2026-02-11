import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;

function getKeyFromEnv(envVar: string): Buffer {
  const hex = process.env[envVar];
  if (!hex || hex.length !== 64) {
    throw new Error(`${envVar} must be a 64-char hex string (32 bytes)`);
  }
  return Buffer.from(hex, 'hex');
}

function encryptWithKey(plaintext: string, key: Buffer): { encrypted: string; iv: string } {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);

  let ciphertext = cipher.update(plaintext, 'utf8', 'hex');
  ciphertext += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');

  return {
    encrypted: `${ciphertext}:${authTag}`,
    iv: iv.toString('hex'),
  };
}

function decryptWithKey(encryptedWithTag: string, ivHex: string, key: Buffer): string {
  const [ciphertext, authTagHex] = encryptedWithTag.split(':');
  if (!ciphertext || !authTagHex) {
    throw new Error('Invalid encrypted data format');
  }

  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  let plaintext = decipher.update(ciphertext, 'hex', 'utf8');
  plaintext += decipher.final('utf8');
  return plaintext;
}

// ── API Key encryption (provider API keys) ──────────────────
export function encrypt(plaintext: string): { encrypted: string; iv: string } {
  return encryptWithKey(plaintext, getKeyFromEnv('API_KEY_ENCRYPTION_KEY'));
}

export function decrypt(encryptedWithTag: string, ivHex: string): string {
  return decryptWithKey(encryptedWithTag, ivHex, getKeyFromEnv('API_KEY_ENCRYPTION_KEY'));
}

// ── GitHub token encryption ─────────────────────────────────
export function encryptGithubToken(plaintext: string): { encrypted: string; iv: string } {
  return encryptWithKey(plaintext, getKeyFromEnv('GITHUB_TOKEN_ENCRYPTION_KEY'));
}

export function decryptGithubToken(encryptedWithTag: string, ivHex: string): string {
  return decryptWithKey(encryptedWithTag, ivHex, getKeyFromEnv('GITHUB_TOKEN_ENCRYPTION_KEY'));
}
