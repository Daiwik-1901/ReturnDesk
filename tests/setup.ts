import { readFileSync } from "node:fs";
import { loadEnvConfig } from "@next/env";
import { beforeAll, beforeEach } from "vitest";
import { query } from "@/server/db";

// @next/env skips .env.local when NODE_ENV is "test"; .env is still read.
loadEnvConfig(process.cwd());

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("TEST_DATABASE_URL is not set. See .env.example.");
if (testUrl === process.env.DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL must differ from DATABASE_URL, because the tests wipe it.");
}
process.env.DATABASE_URL = testUrl;

beforeAll(async () => {
  await query("DROP SCHEMA public CASCADE");
  await query("CREATE SCHEMA public");
  await query(readFileSync("db/schema.sql", "utf8"));
});

beforeEach(async () => {
  await query("TRUNCATE notes, return_requests");
});
