import {
  createUserRecord,
  ensureUserStoreReady,
  findExistingUserByUsernameOrEmail,
  findUserRecordByEmail,
  findUserRecordById,
} from "../data-access/userStore";
import { hashPassword, verifyPassword } from "./authSecurity";
import type { AuthenticatedUser } from "../types/auth";

type RegisterInput = {
  username?: unknown;
  email?: unknown;
  password?: unknown;
};

type LoginInput = {
  email?: unknown;
  password?: unknown;
};

function toAuthenticatedUser<T extends AuthenticatedUser & { passwordHash: string }>(
  record: T,
): AuthenticatedUser {
  const { passwordHash: _passwordHash, ...user } = record;
  return user;
}

function parseUsername(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("username is required.");
  }

  const normalized = value.trim();
  if (!/^[A-Za-z0-9_]{3,30}$/.test(normalized)) {
    throw new Error("username must be 3-30 characters and use only letters, numbers, or underscores.");
  }

  return normalized;
}

function parseEmail(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("email is required.");
  }

  const normalized = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new Error("email must be a valid email address.");
  }

  return normalized;
}

function parsePassword(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("password is required.");
  }

  if (value.length < 8) {
    throw new Error("password must be at least 8 characters.");
  }

  if (value.length > 128) {
    throw new Error("password must be at most 128 characters.");
  }

  return value;
}

export async function registerUser(input: RegisterInput): Promise<AuthenticatedUser> {
  await ensureUserStoreReady();

  const username = parseUsername(input.username);
  const email = parseEmail(input.email);
  const password = parsePassword(input.password);

  const existing = await findExistingUserByUsernameOrEmail({
    username,
    email,
  });

  if (existing === "username") {
    throw new Error("That username is already in use.");
  }

  if (existing === "email") {
    throw new Error("That email is already registered.");
  }

  const passwordHash = await hashPassword(password);

  return createUserRecord({
    username,
    email,
    passwordHash,
  });
}

export async function authenticateUser(input: LoginInput): Promise<AuthenticatedUser> {
  await ensureUserStoreReady();

  const email = parseEmail(input.email);
  const password = parsePassword(input.password);
  const record = await findUserRecordByEmail(email);

  if (!record) {
    throw new Error("Invalid email or password.");
  }

  const matches = await verifyPassword(password, record.passwordHash);
  if (!matches) {
    throw new Error("Invalid email or password.");
  }

  return toAuthenticatedUser(record);
}

export async function findAuthenticatedUserById(userId: number): Promise<AuthenticatedUser | null> {
  const record = await findUserRecordById(userId);
  if (!record) {
    return null;
  }

  return toAuthenticatedUser(record);
}
