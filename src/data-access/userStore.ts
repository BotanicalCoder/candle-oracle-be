import { DataTypes, Op } from "sequelize";

import { ensureDatabaseConnection, getDatabase } from "./database";
import { UserModel } from "../entities/sequelize/userEntity";
import type { AuthenticatedUser } from "../types/auth";

type CreateUserInput = {
  username: string;
  email: string;
  passwordHash: string;
};

let initialized = false;
let syncPromise: Promise<void> | null = null;

function toAuthenticatedUser(record: UserModel): AuthenticatedUser {
  return {
    id: record.id,
    username: record.username,
    email: record.email,
    createdAt: record.createdAt.toISOString(),
  };
}

async function ensureStoreReady(): Promise<void> {
  await ensureDatabaseConnection();

  if (!initialized) {
    UserModel.init(
      {
        id: {
          type: DataTypes.INTEGER,
          autoIncrement: true,
          primaryKey: true,
        },
        createdAt: {
          type: DataTypes.DATE,
          allowNull: false,
          defaultValue: DataTypes.NOW,
          field: "created_at",
        },
        updatedAt: {
          type: DataTypes.DATE,
          allowNull: false,
          defaultValue: DataTypes.NOW,
          field: "updated_at",
        },
        username: {
          type: DataTypes.STRING,
          allowNull: false,
          unique: true,
        },
        email: {
          type: DataTypes.STRING,
          allowNull: false,
          unique: true,
        },
        passwordHash: {
          type: DataTypes.TEXT,
          allowNull: false,
          field: "password_hash",
        },
      },
      {
        sequelize: getDatabase(),
        modelName: "User",
        tableName: "users",
        timestamps: false,
        indexes: [
          { unique: true, fields: ["username"] },
          { unique: true, fields: ["email"] },
          { fields: ["created_at"] },
        ],
      },
    );

    initialized = true;
  }

  if (!syncPromise) {
    syncPromise = UserModel.sync().then(() => undefined);
  }

  await syncPromise;
}

export async function ensureUserStoreReady(): Promise<void> {
  await ensureStoreReady();
}

export async function createUserRecord(input: CreateUserInput): Promise<AuthenticatedUser> {
  await ensureStoreReady();

  const created = await UserModel.create({
    username: input.username,
    email: input.email,
    passwordHash: input.passwordHash,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  return toAuthenticatedUser(created);
}

export async function findUserRecordById(userId: number): Promise<(AuthenticatedUser & { passwordHash: string }) | null> {
  await ensureStoreReady();
  const record = await UserModel.findByPk(userId);

  if (!record) {
    return null;
  }

  return {
    ...toAuthenticatedUser(record),
    passwordHash: record.passwordHash,
  };
}

export async function findUserRecordByEmail(email: string): Promise<(AuthenticatedUser & { passwordHash: string }) | null> {
  await ensureStoreReady();
  const record = await UserModel.findOne({
    where: {
      email: email.trim().toLowerCase(),
    },
  });

  if (!record) {
    return null;
  }

  return {
    ...toAuthenticatedUser(record),
    passwordHash: record.passwordHash,
  };
}

export async function findExistingUserByUsernameOrEmail(input: {
  username: string;
  email: string;
}): Promise<"username" | "email" | null> {
  await ensureStoreReady();
  const record = await UserModel.findOne({
    where: {
      [Op.or]: [
        { username: input.username },
        { email: input.email },
      ],
    },
  });

  if (!record) {
    return null;
  }

  if (record.username === input.username) {
    return "username";
  }

  return "email";
}
