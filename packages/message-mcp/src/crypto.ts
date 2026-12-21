// GENERATED from the shared tool definitions; do not edit.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/* Sealing and opening a message.
 *
 * THE SERVER'S FORMAT, BYTE FOR BYTE — the same as the web app's
 * (`webapp/src/lib/message-crypto.ts`) and the server's own test helper: a
 * fresh 256-bit key per message, AES-256-GCM, and
 *
 *   encryptedContent = base64( iv[12] ‖ tag[16] ‖ ciphertext )
 *   perMessageKey    = base64( key[32] )
 *
 * A file is sealed the same way under a key of its own, and its declared size
 * is the SEALED size. The API wraps each key under its master key and hands it
 * back, unwrapped, to whoever may read the message. The server never sees a
 * word or a byte in the clear — which is why this adapter does the sealing,
 * and why two clients must agree on this layout exactly.
 */

const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

/// How many bytes sealing adds: what a file's declared size must include.
export const SEAL_OVERHEAD = IV_BYTES + TAG_BYTES;

export interface SealedText {
  encryptedContent: string;
  perMessageKey: string;
}

/// A message's text, sealed under a new key.
export function sealMessage(text: string): SealedText {
  const key = randomBytes(KEY_BYTES);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return {
    encryptedContent: Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64'),
    perMessageKey: key.toString('base64'),
  };
}

/// A message's text from its ciphertext and the key the server unwrapped — or
/// null when either is missing (a tombstone, a call, a file with no caption)
/// or it does not open. GCM refuses a wrong key or altered bytes outright, so
/// null never hides a garbled message.
export function openMessage(encryptedContent: string | null | undefined, key: string | null | undefined): string | null {
  if (!encryptedContent || !key) return null;
  try {
    const opened = openBytes(Buffer.from(encryptedContent, 'base64'), key);
    return opened === null ? null : opened.toString('utf8');
  } catch {
    return null;
  }
}

/// A file's bytes, sealed under a key of their own.
export function sealBytes(plain: Buffer): { sealed: Buffer; key: string } {
  const key = randomBytes(KEY_BYTES);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { sealed: Buffer.concat([iv, cipher.getAuthTag(), body]), key: key.toString('base64') };
}

/// A file's bytes from what storage holds and the key the server unwrapped —
/// or null when it does not open.
export function openBytes(sealed: Buffer, key: string | null | undefined): Buffer | null {
  if (!key) return null;
  try {
    const keyBytes = Buffer.from(key, 'base64');
    if (keyBytes.length !== KEY_BYTES || sealed.length < SEAL_OVERHEAD) return null;
    const decipher = createDecipheriv('aes-256-gcm', keyBytes, sealed.subarray(0, IV_BYTES));
    decipher.setAuthTag(sealed.subarray(IV_BYTES, SEAL_OVERHEAD));
    return Buffer.concat([decipher.update(sealed.subarray(SEAL_OVERHEAD)), decipher.final()]);
  } catch {
    return null;
  }
}

/// A fresh key for a message that carries only files: the server wants one on
/// every send.
export const freshKey = (): string => randomBytes(KEY_BYTES).toString('base64');

/// The SHA-256 of the stored bytes, in hex: what `finalize` is checked against.
export const contentHash = (sealed: Buffer): string => createHash('sha256').update(sealed).digest('hex');
