import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { db } from "../src/lib/db";
test("final schema has direct user grants, transactional tables and unchanged applied migration checksums", async () => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(
    ["localhost", "127.0.0.1"].includes(url.hostname) &&
      url.pathname.endsWith("_test"),
  );
  try {
    const tables = await db.$queryRaw<
      { name: string; engine: string }[]
    >`SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME <> '_prisma_migrations'`;
    const schema = await readFile("prisma/schema.prisma", "utf8");
    const expectedTables = [...schema.matchAll(/^model\s+(\w+)\s*\{/gm)]
      .map((match) => match[1].toLowerCase())
      .sort();
    assert.deepEqual(
      tables.map((table) => table.name.toLowerCase()).sort(),
      expectedTables,
    );
    assert.ok(tables.every((t) => t.engine === "InnoDB"));
    const columns = await db.$queryRaw<
      { name: string }[]
    >`SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()`;
    assert.ok(
      !columns.some((c) =>
        [
          "organisationId",
          "websiteId",
          "workspaceId",
          "membershipId",
          "scopeKey",
        ].includes(c.name),
      ),
    );
    const relations = await db.$queryRaw<
      { parent: string }[]
    >`SELECT REFERENCED_TABLE_NAME AS parent FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='RoleAssignment'`;
    assert.deepEqual(
      new Set(relations.map((r) => r.parent.toLowerCase())),
      new Set(["user", "role"]),
    );
    const migrations = await db.$queryRaw<
      { name: string; checksum: string }[]
    >`SELECT migration_name AS name, checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
    const expected = (
      await readdir("prisma/migrations", { withFileTypes: true })
    )
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    assert.deepEqual(
      migrations.map((migration) => migration.name).sort(),
      expected,
    );
    for (const migration of migrations)
      assert.equal(
        createHash("sha256")
          .update(
            await readFile(`prisma/migrations/${migration.name}/migration.sql`),
          )
          .digest("hex"),
        migration.checksum,
      );
    const index = await db.$queryRaw<{ columnName: string }[]>`
      SELECT COLUMN_NAME AS columnName FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'BlogPost'
        AND INDEX_NAME = 'BlogPost_trashedAt_createdAt_id_idx'
      ORDER BY SEQ_IN_INDEX`;
    assert.deepEqual(
      index.map((column) => column.columnName),
      ["trashedAt", "createdAt", "id"],
    );
  } finally {
    await db.$disconnect();
  }
});
