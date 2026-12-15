/**
 * File Overview: src/services/atomicFile.ts
 * What: Provides reusable domain logic used by the backend and agent workflows.
 * Why: Keeps business rules and persistence details out of routes, tools, and orchestration code.
 * How: Exposes typed helpers that compose calculations, storage, formatting, and workflow-specific rules around one service concern.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

async function ensureParent(filePath: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
}

function tempPathFor(filePath: string): string {
  // Write into the same directory so the final rename stays atomic on the same filesystem.
  return path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`);
}

export async function readTextIfExists(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown read error.";
    if (message.includes("ENOENT")) {
      return null;
    }
    throw error;
  }
}

export async function writeTextAtomic(filePath: string, content: string): Promise<void> {
  await ensureParent(filePath);
  const tempPath = tempPathFor(filePath);
  await writeFile(tempPath, content, "utf8");
  // Rename is the commit point: readers see either the old file or the complete new file.
  await rename(tempPath, filePath);
}

export async function writeJsonAtomic(filePath: string, payload: unknown): Promise<void> {
  await writeTextAtomic(filePath, JSON.stringify(payload, null, 2));
}
