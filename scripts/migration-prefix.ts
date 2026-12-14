import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = dirname(dirname(fileURLToPath(import.meta.url)));

export async function withMigrationPrefix(
  names: string[],
  run: (config: string) => Promise<void>,
) {
  await mkdir(join(root, ".local"), { recursive: true });
  const temporary = await mkdtemp(join(root, ".local/migration-prefix-"));
  try {
    const staged = join(temporary, "migrations");
    await mkdir(staged);
    await copyFile(
      join(root, "prisma/migrations/migration_lock.toml"),
      join(staged, "migration_lock.toml"),
    );
    for (const name of names) {
      await mkdir(join(staged, name));
      await copyFile(
        join(root, "prisma/migrations", name, "migration.sql"),
        join(staged, name, "migration.sql"),
      );
    }
    const config = join(temporary, "prisma.config.ts");
    await writeFile(
      config,
      `import { defineConfig } from "prisma/config";\nexport default defineConfig({ schema: ${JSON.stringify(join(root, "prisma/schema.prisma"))}, migrations: { path: ${JSON.stringify(staged)} }, datasource: { url: process.env.DATABASE_URL! } });\n`,
    );
    await run(config);
  } finally {
    // Remove only the directory returned by mkdtemp, never the authoritative history.
    await rm(temporary, { recursive: true, force: true });
  }
}
