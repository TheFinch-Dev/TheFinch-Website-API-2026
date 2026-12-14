import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseWordPressTables, type SqlRow } from "./wordpress-sql.ts";

const statuses = new Set([
  "publish",
  "draft",
  "private",
  "future",
  "auto-draft",
]);
const secretKey =
  /(?:password|passwd|secret|token|credential|private[_-]?key|api[_-]?key|authorization|session)/i;
export type SourceRecord = {
  id: number;
  status: string;
  hash: string;
  data: object;
};

export function prepareLedger(sql: string): {
  records: SourceRecord[];
  excludedMeta: number;
} {
  const tables = parseWordPressTables(sql, [
    "wp_posts",
    "wp_postmeta",
    "wp_terms",
    "wp_term_taxonomy",
    "wp_term_relationships",
  ]);
  const posts = tables.wp_posts ?? [],
    metadata = tables.wp_postmeta ?? [];
  const selected = posts.filter(
    (post) =>
      post.post_type === "post" && statuses.has(String(post.post_status)),
  );
  const ids = new Set(selected.map((post) => Number(post.ID)));
  assert.equal(ids.size, selected.length, "Duplicate source post ID");
  const metaByPost = new Map<number, SqlRow[]>();
  let excludedMeta = 0;
  for (const row of metadata) {
    const id = Number(row.post_id);
    if (!ids.has(id)) continue;
    if (secretKey.test(String(row.meta_key ?? ""))) {
      excludedMeta++;
      continue;
    }
    const items = metaByPost.get(id) ?? [];
    items.push(row);
    metaByPost.set(id, items);
  }
  const taxonomy = new Map(
    (tables.wp_term_taxonomy ?? []).map((row) => [
      Number(row.term_taxonomy_id),
      row,
    ]),
  );
  const terms = new Map(
    (tables.wp_terms ?? []).map((row) => [Number(row.term_id), row]),
  );
  const relationships = new Map<number, object[]>();
  for (const row of tables.wp_term_relationships ?? []) {
    const id = Number(row.object_id);
    if (!ids.has(id)) continue;
    const tax = taxonomy.get(Number(row.term_taxonomy_id));
    const items = relationships.get(id) ?? [];
    items.push({
      relationship: row,
      taxonomy: tax ?? null,
      term: tax ? (terms.get(Number(tax.term_id)) ?? null) : null,
    });
    relationships.set(id, items);
  }
  const records = selected.map((post) => {
    const id = Number(post.ID);
    assert.ok(Number.isSafeInteger(id) && id > 0, "Invalid source post ID");
    const { post_password: password, ...safePost } = post;
    const data = {
      post: safePost,
      passwordProtected: Boolean(password),
      metadata: metaByPost.get(id) ?? [],
      taxonomy: relationships.get(id) ?? [],
    };
    const hash = createHash("sha256")
      .update(JSON.stringify(data))
      .digest("hex");
    return { id, status: String(post.post_status), hash, data };
  });
  return { records, excludedMeta };
}

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  assert.ok(
    ["localhost", "127.0.0.1"].includes(url.hostname) &&
      url.pathname.endsWith("_test"),
    "A dedicated local _test database is required",
  );
  const source = process.argv[2];
  assert.ok(source, "Provide a local SQL export path");
  const sql = await readFile(source, "utf8");
  const { records, excludedMeta } = prepareLedger(sql);
  assert.ok(records.length, "No Blog records found");
  const { db } = await import("../src/lib/db.ts");
  let inserted = 0,
    unchanged = 0,
    conflicts = 0;
  try {
    for (const record of records) {
      const existing = await db.wordpressBlogSource.findUnique({
        where: {
          sourceSite_sourceId: {
            sourceSite: "thefinch.design",
            sourceId: record.id,
          },
        },
      });
      if (existing) {
        if (existing.sourceHash === record.hash) unchanged++;
        else conflicts++;
        continue;
      }
      await db.wordpressBlogSource.create({
        data: {
          sourceId: record.id,
          sourceStatus: record.status,
          sourceHash: record.hash,
          source: record.data,
        },
      });
      inserted++;
    }
    console.log(
      JSON.stringify({
        records: records.length,
        inserted,
        unchanged,
        conflicts,
        excludedSensitiveMeta: excludedMeta,
      }),
    );
    if (conflicts) process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}
if (
  process.argv[1] &&
  import.meta.url ===
    new URL(`file:///${process.argv[1].replaceAll("\\", "/")}`).href
)
  main().catch(() => {
    console.error(
      "Source staging failed. Check the local export and dedicated test database; no source content was logged.",
    );
    process.exitCode = 1;
  });
