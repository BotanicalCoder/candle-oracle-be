import {
  createUserRecord,
  ensureUserStoreReady,
  findExistingUserByUsernameOrEmail,
  findUserRecordByEmail,
  findUserRecordById,
  setUserPasswordHash,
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

function toAuthenticatedUser<T extends AuthenticatedUser & { passwordHash: string; accessEnabled?: boolean }>(
  record: T,
): AuthenticatedUser {
  const { passwordHash: _passwordHash, accessEnabled: _accessEnabled, ...user } = record;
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

export async function createAdminUserAccess(input: { email?: unknown; password?: unknown }): Promise<AuthenticatedUser> {
  await ensureUserStoreReady();
  const email = parseEmail(input.email);
  const password = parsePassword(input.password);
  const localPart = email.split('@')[0];
  const base = localPart.replace(/[^A-Za-z0-9_]/g, '').slice(0, 24) || 'member';
  let username = base.length >= 3 ? base : `user_${base}`;
  let suffix = 1;
  while (true) {
    const existing = await findExistingUserByUsernameOrEmail({ username, email });
    if (existing === 'email') throw new Error('That email is already registered.');
    if (!existing) break;
    const tail = `_${suffix++}`;
    username = `${base.slice(0, 30 - tail.length)}${tail}`;
  }
  return createUserRecord({ username, email, passwordHash: await hashPassword(password) });
}

export async function authenticateUser(input: LoginInput): Promise<AuthenticatedUser> {
  await ensureUserStoreReady();

  const email = parseEmail(input.email);
  const password = parsePassword(input.password);
  const record = await findUserRecordByEmail(email);

  if (!record || !record.accessEnabled) {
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
  if (!record || !record.accessEnabled) {
    return null;
  }

  return toAuthenticatedUser(record);
}

export async function changeAuthenticatedUserPassword(userId: number, input: { currentPassword?: unknown; newPassword?: unknown }): Promise<void> {
  await ensureUserStoreReady();
  const currentPassword = parsePassword(input.currentPassword);
  const newPassword = parsePassword(input.newPassword);
  const record = await findUserRecordById(userId);
  if (!record || !record.accessEnabled || !(await verifyPassword(currentPassword, record.passwordHash))) {
    throw new Error("Current password is incorrect.");
  }
  await setUserPasswordHash(userId, await hashPassword(newPassword));
}
