import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  blogContent,
  validCustomSchemaJson,
  type BlogContent,
} from "../src/features/blog-posts/blog-validation.ts";
import { isImageSource } from "../src/features/blog-posts/blog-image-source.ts";

type SocialTextField =
  | "openGraphTitle"
  | "openGraphDescription"
  | "twitterTitle"
  | "twitterDescription";
type PluginFields = Partial<
  Pick<
    BlogContent,
    | SocialTextField
    | "openGraphImage"
    | "twitterImage"
    | "customSchemaJson"
    | "customSchemaEnabled"
  >
>;
const textMappings: { source: string; target: SocialTextField; max: number }[] =
  [
    {
      source: "_yoast_wpseo_opengraph-title",
      target: "openGraphTitle",
      max: 200,
    },
    {
      source: "_yoast_wpseo_opengraph-description",
      target: "openGraphDescription",
      max: 320,
    },
    { source: "_yoast_wpseo_twitter-title", target: "twitterTitle", max: 200 },
    {
      source: "_yoast_wpseo_twitter-description",
      target: "twitterDescription",
      max: 320,
    },
  ];
type SourceMetadata = { meta_key?: unknown; meta_value?: unknown };
function metadataValues(source: unknown) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return [];
  const metadata = (source as Record<string, unknown>).metadata;
  return Array.isArray(metadata)
    ? metadata.filter(
        (item): item is SourceMetadata =>
          !!item && typeof item === "object" && !Array.isArray(item),
      )
    : [];
}

function sourceValue(metadata: SourceMetadata[], key: string) {
  const values = metadata
    .filter(
      (item) =>
        item.meta_key === key &&
        typeof item.meta_value === "string" &&
        item.meta_value.trim(),
    )
    .map((item) => item.meta_value as string);
  return { value: values.at(-1), duplicate: new Set(values).size > 1 };
}

export function mergePluginMetadata(rawDraft: unknown, rawSource: unknown) {
  const draft = blogContent.parse(rawDraft),
    metadata = metadataValues(rawSource),
    fields: PluginFields = {};
  let duplicateMetadata = 0,
    rejectedValues = 0,
    invalidSchemaValues = 0,
    imported = 0;
  for (const mapping of textMappings) {
    const { value, duplicate } = sourceValue(metadata, mapping.source);
    if (duplicate) duplicateMetadata++;
    if (!value) continue;
    if (value.length > mapping.max) {
      rejectedValues++;
      continue;
    }
    if (draft[mapping.target] !== undefined && draft[mapping.target] !== "")
      continue;
    fields[mapping.target] = value;
  }
  for (const mapping of [
    {
      source: "_yoast_wpseo_opengraph-image",
      target: "openGraphImage" as const,
    },
    { source: "_yoast_wpseo_twitter-image", target: "twitterImage" as const },
  ]) {
    const { value, duplicate } = sourceValue(metadata, mapping.source);
    if (duplicate) duplicateMetadata++;
    if (!value) continue;
    if (value.length > 1000 || !isImageSource(value.trim())) {
      rejectedValues++;
      continue;
    }
    if (draft[mapping.target] !== undefined) continue;
    fields[mapping.target] = { src: value.trim(), alt: "" };
  }
  const custom = sourceValue(metadata, "schema_custom");
  if (custom.duplicate) duplicateMetadata++;
  if (custom.value && draft.customSchemaJson === undefined) {
    if (custom.value.length > 20000) rejectedValues++;
    else {
      fields.customSchemaJson = custom.value;
      fields.customSchemaEnabled = false;
      if (!validCustomSchemaJson(custom.value)) invalidSchemaValues++;
    }
  }
  imported = Object.keys(fields).filter(
    (key) => key !== "customSchemaEnabled",
  ).length;
  return {
    draft: { ...draft, ...fields },
    fields,
    imported,
    duplicateMetadata,
    rejectedValues,
    invalidSchemaValues,
  };
}

async function main() {
  const apply = process.argv.slice(2);
  assert.ok(
    apply.length === 0 || (apply.length === 1 && apply[0] === "--apply"),
    "Use no argument for a dry run or --apply to write local changes",
  );
  const database = new URL(process.env.DATABASE_URL ?? "");
  assert.ok(
    ["127.0.0.1", "localhost"].includes(database.hostname) &&
      decodeURIComponent(database.pathname.slice(1)) === "thefinch_dev",
    "The plugin import is restricted to local thefinch_dev",
  );
  const { db } = await import("../src/lib/db.ts");
  try {
    const rows = await db.wordpressBlogSource.findMany({
      where: { sourceSite: "thefinch.design" },
      select: {
        sourceId: true,
        source: true,
        targetPost: {
          select: {
            id: true,
            draft: true,
            scheduledAt: true,
            scheduledContent: true,
            publishedRevisionId: true,
            trashedAt: true,
            version: true,
            createdById: true,
          },
        },
      },
      orderBy: { sourceId: "asc" },
    });
    const plans = rows.flatMap((row) => {
      const post = row.targetPost;
      if (!post || post.publishedRevisionId || post.trashedAt) return [];
      const result = mergePluginMetadata(post.draft, row.source);
      if (!result.imported) return [];
      const scheduled = post.scheduledAt !== null;
      if (scheduled && !post.scheduledContent)
        throw new Error(
          "A scheduled post has no saved schedule snapshot; import stopped.",
        );
      const scheduledDraft = scheduled
        ? mergePluginMetadata(post.scheduledContent, row.source)
        : null;
      return [
        {
          sourceId: row.sourceId,
          source: row.source,
          post,
          result,
          scheduledDraft,
        },
      ];
    });
    const fields = Object.fromEntries(
      [
        ...new Set(plans.flatMap((plan) => Object.keys(plan.result.fields))),
      ].map((key) => [
        key,
        plans.reduce(
          (count, plan) =>
            count +
            Number(
              Object.prototype.hasOwnProperty.call(plan.result.fields, key),
            ),
          0,
        ),
      ]),
    );
    const totals = {
      sourceRecords: rows.length,
      mappedDrafts: rows.filter(
        (row) =>
          row.targetPost &&
          !row.targetPost.publishedRevisionId &&
          !row.targetPost.trashedAt,
      ).length,
      recordsToUpdate: plans.length,
      scheduledSnapshotsToPreserve: plans.filter(
        (plan) => plan.scheduledDraft?.imported,
      ).length,
      importedFields: fields,
      duplicateMetadata: plans.reduce(
        (sum, plan) => sum + plan.result.duplicateMetadata,
        0,
      ),
      rejectedValues: plans.reduce(
        (sum, plan) => sum + plan.result.rejectedValues,
        0,
      ),
      invalidSchemaValues: plans.reduce(
        (sum, plan) => sum + plan.result.invalidSchemaValues,
        0,
      ),
      mode: apply.length ? "apply" : "dry-run",
    };
    if (!apply.length) {
      console.log(JSON.stringify(totals));
      return;
    }
    const backupRoot = resolve(".local", "blog-migration-2026-12-10");
    await mkdir(backupRoot, { recursive: true });
    const backupPath = resolve(
      backupRoot,
      `plugin-metadata-before-${Date.now()}.json`,
    );
    await writeFile(
      backupPath,
      JSON.stringify(
        plans.map((plan) => ({
          sourceId: plan.sourceId,
          postId: plan.post.id,
          version: plan.post.version,
          scheduledAt: plan.post.scheduledAt,
          draft: plan.post.draft,
          scheduledContent: plan.post.scheduledContent,
        })),
        null,
        2,
      ),
      { flag: "wx", mode: 0o600 },
    );
    let updated = 0,
      conflicts = 0;
    for (const plan of plans) {
      const changed = await db.$transaction(async (tx) => {
        const fresh = await tx.blogPost.findUnique({
          where: { id: plan.post.id },
        });
        if (
          !fresh ||
          fresh.version !== plan.post.version ||
          fresh.scheduledAt?.getTime() !== plan.post.scheduledAt?.getTime()
        )
          return false;
        const result = mergePluginMetadata(fresh.draft, plan.source);
        if (!result.imported) return true;
        const schedule = fresh.scheduledAt
          ? mergePluginMetadata(fresh.scheduledContent, plan.source)
          : null;
        if (fresh.scheduledAt && !fresh.scheduledContent) return false;
        const saved = await tx.blogPost.updateMany({
          where: {
            id: fresh.id,
            version: fresh.version,
            scheduledAt: fresh.scheduledAt,
          },
          data: {
            draft: result.draft,
            ...(schedule?.imported ? { scheduledContent: schedule.draft } : {}),
            version: { increment: 1 },
          },
        });
        if (saved.count !== 1) return false;
        await tx.auditEvent.create({
          data: {
            actor: fresh.createdById,
            action: "blog.plugin_metadata_imported",
            target: fresh.id,
            details: {
              fields: result.imported,
              scheduledSnapshotUpdated: !!schedule?.imported,
            },
          },
        });
        return true;
      });
      if (changed) updated++;
      else conflicts++;
    }
    console.log(
      JSON.stringify({ ...totals, updated, conflicts, backup: backupPath }),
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
) {
  main().catch(() => {
    console.error(
      "Plugin metadata import failed. Review the local database and migration state; source values and credentials were not logged.",
    );
    process.exitCode = 1;
  });
}
