const encoder = new TextEncoder();
const IDENTIFIER_HASH_VERSION = "v1";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  if (normalized.length < 3 || normalized.length > 320) {
    return false;
  }
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

export async function createOpaqueToken(bytes = 32): Promise<string> {
  const token = new Uint8Array(bytes);
  crypto.getRandomValues(token);
  return bytesToBase64Url(token);
}

export async function hashToken(token: string): Promise<string> {
  return sha256Hex(token);
}

export async function hashIdentifier(
  input: string,
  keyMaterial: string,
): Promise<string> {
  const key = await importHmacKey(keyMaterial);
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(input));
  return `${IDENTIFIER_HASH_VERSION}:${bytesToHex(new Uint8Array(digest))}`;
}

export async function encryptEmail(
  email: string,
  keyMaterial: string,
): Promise<string> {
  const key = await importAesKey(keyMaterial);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
    },
    key,
    encoder.encode(email),
  );

  return `v1.${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(ciphertext))}`;
}

async function importAesKey(keyMaterial: string): Promise<CryptoKey> {
  const decoded = parseKeyMaterial(keyMaterial, "EMAIL_ENCRYPTION_KEY");
  const rawKey =
    decoded.length === 32 ? decoded : await normalizeKeyLength(decoded);
  return crypto.subtle.importKey(
    "raw",
    toArrayBuffer(rawKey),
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

async function importHmacKey(keyMaterial: string): Promise<CryptoKey> {
  const rawKey = parseKeyMaterial(keyMaterial, "EMAIL_HASH_KEY");
  return crypto.subtle.importKey(
    "raw",
    toArrayBuffer(rawKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

function parseKeyMaterial(keyMaterial: string, keyName: string): Uint8Array {
  const trimmed = keyMaterial.trim();
  if (!trimmed) {
    throw new Error(`${keyName} is required`);
  }

  const maybeBase64 = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const padding = maybeBase64.length % 4;
  const normalized =
    maybeBase64 + (padding === 0 ? "" : "=".repeat(4 - padding));

  try {
    const decoded = atob(normalized);
    if (decoded.length > 0) {
      return stringToBytes(decoded);
    }
  } catch {
    // Fallback below.
  }

  return encoder.encode(trimmed);
}

async function normalizeKeyLength(raw: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", toArrayBuffer(raw));
  return new Uint8Array(digest);
}

function toArrayBuffer(input: Uint8Array): ArrayBuffer {
  return input.buffer.slice(
    input.byteOffset,
    input.byteOffset + input.byteLength,
  ) as ArrayBuffer;
}

function stringToBytes(input: string): Uint8Array {
  const out = new Uint8Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    out[i] = input.charCodeAt(i);
  }
  return out;
}

export function bytesToHex(input: Uint8Array): string {
  return Array.from(input)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function bytesToBase64Url(input: Uint8Array): string {
  let binary = "";
  for (const byte of input) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function base64UrlToBytes(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const decoded = atob(padded);
  return stringToBytes(decoded);
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
