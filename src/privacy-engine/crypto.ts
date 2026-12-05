// Client-side encryption with Web Crypto. The recovery key is generated on the device and never transmitted.

const enc = new TextEncoder();
const dec = new TextDecoder();
type Bytes = Uint8Array<ArrayBuffer>;

export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(s: string): Bytes {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 256 random bits shown as hex groups. Independent of the account password. */
export function generateRecoveryKey(): string {
  const hex = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
  return hex.match(/.{8}/g)!.join('-');
}

export async function deriveVaultKey(recoveryKey: string): Promise<CryptoKey> {
  const hex = recoveryKey.replace(/[\s-]/g, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('A recovery key is 64 hexadecimal characters.');
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const material = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('data-shadow'), info: enc.encode('vault-v1') },
    material, { name: 'AES-GCM', length: 256 },
    false, // non-extractable: can be stored in IndexedDB but not read back out
    ['encrypt', 'decrypt'],
  );
}

export interface Envelope { v: 1; iv: string; data: string }

/** `context` is authenticated (not encrypted), binding a ciphertext to its owner. */
export async function seal(key: CryptoKey, value: unknown, context: string): Promise<Envelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(context) }, key, enc.encode(JSON.stringify(value)));
  return { v: 1, iv: toBase64(iv), data: toBase64(new Uint8Array(ct)) };
}

export async function open<T>(key: CryptoKey, env: Envelope, context: string): Promise<T> {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(env.iv), additionalData: enc.encode(context) }, key, fromBase64(env.data));
  return JSON.parse(dec.decode(pt)) as T;
}
