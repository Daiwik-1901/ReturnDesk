// npm run db:setup  create the tables in an empty database
// npm run db:seed   create the tables if needed, then fill them with sample data
// npm run db:reset  DROP everything ReturnDesk owns, then setup + seed
import { readFileSync } from "node:fs";
import path from "node:path";
import { loadEnvConfig } from "@next/env";
import { Client } from "pg";
import { insertSeedData } from "./seed-data";

const DROP_ALL = `
  DROP TABLE IF EXISTS notes, return_requests;
  DROP FUNCTION IF EXISTS forbid_change;
  DROP TYPE IF EXISTS request_status, return_reason, resolution_type;
`;

async function createTablesIfMissing(client: Client) {
  const { rows } = await client.query("SELECT to_regclass('return_requests') IS NOT NULL AS present");
  if (rows[0].present) {
    console.log("Tables already exist.");
    return;
  }
  await client.query(readFileSync(path.join(__dirname, "schema.sql"), "utf8"));
  console.log("Tables created.");
}

async function seed(client: Client) {
  const { rows } = await client.query("SELECT EXISTS (SELECT 1 FROM return_requests) AS has_data");
  if (rows[0].has_data) {
    throw new Error("The database already has requests. Use `npm run db:reset` to wipe it and start again.");
  }
  console.log(`Seeded ${await insertSeedData(client)} requests.`);
}

async function run(command: string | undefined) {
  if (command !== "setup" && command !== "seed" && command !== "reset") {
    throw new Error("Usage: tsx db/cli.ts setup|seed|reset");
  }
  loadEnvConfig(process.cwd());
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env first.");
  }

  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    // One transaction: a failure half way leaves the database as it was.
    await client.query("BEGIN");
    if (command === "reset") await client.query(DROP_ALL);
    await createTablesIfMissing(client);
    if (command !== "setup") await seed(client);
    await client.query("COMMIT");
  } finally {
    await client.end(); // an uncommitted transaction is rolled back here
  }
}

run(process.argv[2]).catch((error) => {
  console.error(error instanceof Error && error.message ? error.message : error);
  process.exitCode = 1;
});
