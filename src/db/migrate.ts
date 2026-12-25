import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pool, closePool } from "./pool.js";
import { logger } from "../observability/logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");
const migrationsDir = path.join(rootDir, "migrations");

export async function migrate(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`
      create table if not exists schema_migrations (
        name text primary key,
        applied_at timestamptz not null default now()
      )
    `);
    await client.query("commit");

    const files = (await fs.readdir(migrationsDir))
      .filter((name) => name.endsWith(".sql"))
      .sort();

    for (const file of files) {
      const alreadyApplied = await client.query(
        "select 1 from schema_migrations where name = $1",
        [file]
      );
      if (alreadyApplied.rowCount && alreadyApplied.rowCount > 0) {
        logger.info({ migration: file }, "migration already applied");
        continue;
      }

      let sql = await fs.readFile(path.join(migrationsDir, file), "utf8");
      // Fresh desktop databases keep legacy values for round trips, but the
      // desktop doesn't query the unversioned HNSW indexes. Don't spend hours
      // building them during a move. Never touch indexes of an existing user.
      if (file === "001_init.sql" && process.env.SAG_PG_BIN &&
          (await client.query("select to_regclass('sources') is null as fresh")).rows[0].fresh) {
        sql = sql.replace(/^create index if not exists \w+_embedding_hnsw on \w+ using hnsw \(\w+ vector_cosine_ops\);$/gm, "");
      }
      await client.query("begin");
      try {
        await client.query(sql);
        await client.query("insert into schema_migrations (name) values ($1)", [file]);
        await client.query("commit");
        logger.info({ migration: file }, "migration applied");
      } catch (error) {
        await client.query("rollback");
        logger.error({ migration: file, error: error instanceof Error ? error.message : String(error) }, "SQL migration failed");
        throw error;
      }
    }
  } finally {
    client.release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  migrate()
    .then(async () => closePool())
    .catch(async (error: unknown) => {
      logger.error({ error }, "migration failed");
      await closePool();
      process.exit(1);
    });
}
