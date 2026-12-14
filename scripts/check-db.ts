import assert from "node:assert/strict";
import { db } from "../src/lib/db";
try {
  const rows = await db.$queryRaw<
    { version: string; databaseName: string }[]
  >`SELECT VERSION() AS version, DATABASE() AS databaseName`;
  assert.equal(
    rows[0].databaseName,
    decodeURIComponent(new URL(process.env.DATABASE_URL!).pathname.slice(1)),
  );
  console.table(rows);
  const tables = await db.$queryRaw<
    { tableName: string; engine: string }[]
  >`SELECT TABLE_NAME AS tableName, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME <> '_prisma_migrations'`;
  assert.ok(
    tables.length > 0 && tables.every((table) => table.engine === "InnoDB"),
    "Application tables must use InnoDB for transactions and foreign keys",
  );
  console.log(`${tables.length} application tables verified as InnoDB.`);
} catch (error) {
  console.error(
    "Database connection check failed",
    error instanceof Error ? error.name : "UnknownError",
  );
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
