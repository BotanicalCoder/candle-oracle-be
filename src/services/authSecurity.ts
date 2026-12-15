import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

import { config } from "../config";
import type { AuthSessionPayload } from "../types/auth";

const scrypt = promisify(scryptCallback);
const SESSION_VERSION = "v1";
const PASSWORD_KEY_LENGTH = 64;

function toBase64Url(value: Buffer | string): string {
  return Buffer.from(value).toString("base64url");
}

function fromBase64Url(value: string): Buffer {
  return Buffer.from(value, "base64url");
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derivedKey = (await scrypt(password, salt, PASSWORD_KEY_LENGTH)) as Buffer;
  return `${salt.toString("hex")}:${derivedKey.toString("hex")}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [saltHex, keyHex] = storedHash.split(":");

  if (!saltHex || !keyHex) {
    return false;
  }

  const salt = Buffer.from(saltHex, "hex");
  const storedKey = Buffer.from(keyHex, "hex");
  const derivedKey = (await scrypt(password, salt, storedKey.length)) as Buffer;

  if (storedKey.length !== derivedKey.length) {
    return false;
  }

  return timingSafeEqual(storedKey, derivedKey);
}

function signPayload(payload: string): string {
  return createHmac("sha256", config.authSessionSecret).update(payload).digest("base64url");
}

export function createSessionToken(payload: AuthSessionPayload): string {
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const unsigned = `${SESSION_VERSION}.${encodedPayload}`;
  const signature = signPayload(unsigned);

  return `${unsigned}.${signature}`;
}

export function parseSessionToken(token: string): AuthSessionPayload | null {
  const [version, encodedPayload, signature] = token.split(".");

  if (version !== SESSION_VERSION || !encodedPayload || !signature) {
    return null;
  }

  const unsigned = `${version}.${encodedPayload}`;
  const expectedSignature = signPayload(unsigned);

  if (expectedSignature.length !== signature.length) {
    return null;
  }

  const signatureBuffer = fromBase64Url(signature);
  const expectedBuffer = fromBase64Url(expectedSignature);
  if (signatureBuffer.length !== expectedBuffer.length) {
    return null;
  }

  if (!timingSafeEqual(signatureBuffer, expectedBuffer)) {
    return null;
  }

  try {
    const parsed = JSON.parse(fromBase64Url(encodedPayload).toString("utf8")) as Partial<AuthSessionPayload>;

    if (
      typeof parsed.userId !== "number"
      || !Number.isInteger(parsed.userId)
      || parsed.userId <= 0
      || typeof parsed.expiresAt !== "number"
      || !Number.isFinite(parsed.expiresAt)
    ) {
      return null;
    }

    if (Date.now() >= parsed.expiresAt) {
      return null;
    }

    return {
      userId: parsed.userId,
      expiresAt: parsed.expiresAt,
    };
  } catch {
    return null;
  }
}
