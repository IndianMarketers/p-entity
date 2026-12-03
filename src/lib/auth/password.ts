import { scrypt, randomBytes, timingSafeEqual, createHmac } from "node:crypto";

const KEYLEN = 64;

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, KEYLEN, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 10) throw new Error("Password must be at least 10 characters.");
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) return false;
  const [algo, saltB64, keyB64] = stored.split("$");
  if (algo !== "scrypt" || !saltB64 || !keyB64) return false;
  const key = await scryptAsync(password, Buffer.from(saltB64, "base64"));
  const expected = Buffer.from(keyB64, "base64");
  return expected.length === key.length && timingSafeEqual(expected, key);
}

const DEV_SECRET = "dev-only-insecure-secret-do-not-use-in-production";

export function authSecret(): string {
  const s = process.env.AUTH_SECRET;
  const insecure = !s || s.length < 32 || s === "replace-with-a-long-random-string";
  if (process.env.NODE_ENV === "production" && insecure)
    throw new Error("AUTH_SECRET must be set to a random string of at least 32 characters in production.");
  return insecure ? DEV_SECRET : s!;
}

export function hashSessionToken(token: string): string {
  return createHmac("sha256", authSecret()).update(token).digest("hex");
}
