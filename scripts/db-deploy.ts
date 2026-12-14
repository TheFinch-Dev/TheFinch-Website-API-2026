import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { withMigrationPrefix } from "./migration-prefix";
import type { PrismaClient } from "../src/generated/prisma/client";
import { roleDefinitions } from "../src/lib/roles";

class SetupError extends Error {}
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const migrationsPath = join(root, "prisma/migrations");
const prerequisite = "202612040002_complete_lead_flow";
const builderPrerequisite = "202612070002_blog_builder";
const prisma = (...args: string[]) =>
  new Promise<void>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [join(root, "node_modules/prisma/build/index.js"), ...args],
      { cwd: root, env: process.env, stdio: "inherit", windowsHide: true },
    );
    child.once("error", () =>
      reject(new SetupError("Unable to start Prisma.")),
    );
    child.once("exit", (code) =>
      code === 0
        ? resolve()
        : reject(
            new SetupError(
              "Prisma failed. Review migration status before retrying; no migration was marked resolved.",
            ),
          ),
    );
  });

async function deploy(db: PrismaClient) {
  const names = (await readdir(migrationsPath, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const hashes = new Map(
    await Promise.all(
      names.map(
        async (name) =>
          [
            name,
            createHash("sha256")
              .update(
                await readFile(join(migrationsPath, name, "migration.sql")),
              )
              .digest("hex"),
          ] as const,
      ),
    ),
  );
  const [table] = await db.$queryRaw<
    { total: bigint }[]
  >`SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '_prisma_migrations'`;
  const history = Number(table.total)
    ? await db.$queryRaw<
        {
          migration_name: string;
          checksum: string;
          finished_at: Date | null;
          rolled_back_at: Date | null;
        }[]
      >`SELECT migration_name, checksum, finished_at, rolled_back_at FROM _prisma_migrations`
    : [];
  const applied = new Set<string>();
  for (const entry of history) {
    if (entry.rolled_back_at) continue;
    if (!entry.finished_at)
      throw new SetupError(
        "An unfinished migration requires review. This command never automatically resolves failed migrations.",
      );
    if (hashes.get(entry.migration_name) !== entry.checksum)
      throw new SetupError(
        "Applied migration checksum or history mismatch. Restore the original migration files before proceeding.",
      );
    applied.add(entry.migration_name);
  }
  const pending = names.findIndex((name) => !applied.has(name));
  if (pending !== -1 && names.slice(pending).some((name) => applied.has(name)))
    throw new SetupError(
      "Migration history has an applied entry after a gap. Review it before proceeding.",
    );
  for (const dependency of [prerequisite, builderPrerequisite]) {
    const boundary = names.indexOf(dependency);
    if (boundary < 1)
      throw new SetupError("A migration prerequisite is missing.");
    if (applied.has(dependency)) continue;
    const prefix = names.slice(0, boundary);
    if (prefix.some((name) => !applied.has(name)))
      await withMigrationPrefix(prefix, (config) =>
        prisma("migrate", "deploy", "--config", config),
      );
    if (dependency === prerequisite) {
      // Migration 4 references CRM_MANAGER before bootstrap seeds roles.
      await db.role.upsert({
        where: { key: "CRM_MANAGER" },
        create: { key: "CRM_MANAGER", name: roleDefinitions.CRM_MANAGER.name },
        update: {},
      });
    } else {
      // Permission records may be absent in an unbootstrapped or cleaned test database.
      for (const key of ["shell.read", "cms.blog.read"])
        await db.permission.upsert({
          where: { key },
          create: { key },
          update: {},
        });
    }
  }
  await prisma("migrate", "deploy");
}
let db: PrismaClient | undefined;
try {
  db = (await import("../src/lib/db")).db;
  await deploy(db);
} catch (error) {
  console.error(
    error instanceof SetupError
      ? error.message
      : "Database setup failed. Check the private connection configuration and migration status; credentials are not logged.",
  );
  process.exitCode = 1;
} finally {
  await db?.$disconnect();
}
