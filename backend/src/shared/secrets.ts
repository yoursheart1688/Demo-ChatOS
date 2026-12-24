import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function encryptionKey() {
  const value = String(process.env.CHANNEL_CREDENTIALS_ENCRYPTION_KEY || '').trim();
  if (!value) return null;
  const key = /^[a-f0-9]{64}$/i.test(value) ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('CHANNEL_CREDENTIALS_ENCRYPTION_KEY must be a 32-byte key encoded as Base64 or 64-char hex.');
  return key;
}

export function encryptSecret(value: unknown) {
  if (value == null || value === '') return null;
  const plain = String(value);
  const key = encryptionKey();
  if (!key) {
    if (process.env.NODE_ENV === 'production') throw new Error('Configure CHANNEL_CREDENTIALS_ENCRYPTION_KEY before saving channel credentials.');
    return plain;
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `enc:v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptSecret(value: unknown) {
  if (value == null || value === '') return null;
  const raw = String(value);
  if (!raw.startsWith('enc:v1:')) return raw; // backward compatibility for existing credentials; migrate them via admin rotation.
  const key = encryptionKey();
  if (!key) throw new Error('CHANNEL_CREDENTIALS_ENCRYPTION_KEY is required to read encrypted channel credentials.');
  const [, , ivPart, tagPart, dataPart] = raw.split(':');
  if (!ivPart || !tagPart || !dataPart) throw new Error('Invalid encrypted channel credential format.');
  const iv = Buffer.from(ivPart, 'base64url');
  const tag = Buffer.from(tagPart, 'base64url');
  const data = Buffer.from(dataPart, 'base64url');
  if (iv.length !== 12 || tag.length !== 16 || data.length === 0) throw new Error('Invalid encrypted channel credential payload.');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}
