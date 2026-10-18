import type { SQLiteDatabase } from "expo-sqlite";

import type { ThreadVisitsStorage } from "./thread-visits";

const DATABASE_NAME = "akeru-thread-visits.db";
/** Real keys are `environmentId:threadId`, so a key without a colon cannot collide. */
const BASELINE_KEY = "baseline";

let databasePromise: Promise<SQLiteDatabase> | null = null;

function openDatabase(): Promise<SQLiteDatabase> {
  databasePromise ??= (async () => {
    const SQLite = await import("expo-sqlite");
    const database = await SQLite.openDatabaseAsync(DATABASE_NAME);
    await database.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS thread_visits (
        thread_key TEXT PRIMARY KEY NOT NULL,
        visited_at TEXT NOT NULL
      ) WITHOUT ROWID;
    `);
    return database;
  })().catch((error: unknown) => {
    databasePromise = null;
    throw error;
  });
  return databasePromise;
}

async function upsert(key: string, value: string): Promise<void> {
  const database = await openDatabase();
  await database.runAsync(
    `INSERT INTO thread_visits (thread_key, visited_at) VALUES (?, ?)
     ON CONFLICT (thread_key) DO UPDATE SET visited_at = excluded.visited_at`,
    key,
    value,
  );
}

/**
 * Device-local chat visits in their own SQLite file, one row per chat, so
 * opening a chat writes a single row instead of a preferences blob.
 */
export const expoThreadVisitsStorage: ThreadVisitsStorage = {
  load: async () => {
    const database = await openDatabase();
    const rows = await database.getAllAsync<{
      readonly thread_key: string;
      readonly visited_at: string;
    }>("SELECT thread_key, visited_at FROM thread_visits");
    let baselineAt: string | null = null;
    const visits: Array<readonly [string, string]> = [];
    for (const row of rows) {
      if (row.thread_key === BASELINE_KEY) baselineAt = row.visited_at;
      else visits.push([row.thread_key, row.visited_at]);
    }
    return { baselineAt, visits };
  },
  saveVisit: (key, visitedAt) => upsert(key, visitedAt),
  saveBaseline: (baselineAt) => upsert(BASELINE_KEY, baselineAt),
};
