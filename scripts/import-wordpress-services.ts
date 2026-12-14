import { readFile } from "node:fs/promises";
import {
  parseWordPressTables,
  parseWordPressTablesFiltered,
  type SqlRow,
} from "./wordpress-sql.ts";
import { db } from "../src/lib/db.ts";
import {
  importWordPressServices,
  parseAcfBlocks,
  previewWordPressServices,
  type WordPressImportInput,
} from "../src/features/services/wordpress-import.ts";

const args = new Map<string, string>();
for (let index = 2; index < process.argv.length;) {
  const key = process.argv[index];
  if (key === "--dry-run") {
    args.set(key, "true");
    index++;
    continue;
  }
  if (!key?.startsWith("--") || !process.argv[index + 1])
    throw new Error(
      "Use --file <path> --user-id <id> [--source-site <host>] [--dry-run].",
    );
  args.set(key, process.argv[index + 1]);
  index += 2;
}
const file = args.get("--file");
const userId = args.get("--user-id") ?? process.env.WP_IMPORT_USER_ID;
const sourceSite =
  args.get("--source-site") ??
  process.env.WORDPRESS_SOURCE_SITE ??
  "thefinch.design";
const dryRun = args.has("--dry-run");
if (!file || (!dryRun && !userId))
  throw new Error(
    "WordPress import requires --file and --user-id unless --dry-run is set.",
  );

function optionRow(sql: string, prefix: string, optionName: string): SqlRow {
  const marker = `'${optionName}'`;
  const valueOffset = sql.indexOf(marker);
  if (valueOffset < 0)
    throw new Error(`Missing source theme option ${optionName}.`);
  const insertStart = sql.lastIndexOf(
    `INSERT INTO \`${prefix}options\``,
    valueOffset,
  );
  const columnsEnd = sql.indexOf(") VALUES", insertStart);
  const columnsStart = sql.indexOf("(", insertStart);
  if (
    insertStart < 0 ||
    columnsStart < 0 ||
    columnsEnd < 0 ||
    columnsEnd > valueOffset
  )
    throw new Error("Could not locate the source theme option row.");
  const columns = sql.slice(columnsStart, columnsEnd + 1);
  const rowStart = sql.lastIndexOf("(", valueOffset);
  let quoted = false,
    escaped = false,
    depth = 0,
    rowEnd = -1;
  for (let cursor = rowStart; cursor < sql.length; cursor++) {
    const char = sql[cursor];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "'") {
        if (sql[cursor + 1] === "'") cursor++;
        else quoted = false;
      }
    } else if (char === "'") quoted = true;
    else if (char === "(") depth++;
    else if (char === ")" && --depth === 0) {
      rowEnd = cursor + 1;
      break;
    }
  }
  if (rowStart < columnsEnd || rowEnd < 0)
    throw new Error("Could not safely parse the source theme option row.");
  const parsed = parseWordPressTables(
    `INSERT INTO \`${prefix}options\` ${columns} VALUES\n${sql.slice(rowStart, rowEnd)};`,
    [`${prefix}options`],
  );
  const row = parsed[`${prefix}options`]?.[0];
  if (!row || row.option_name !== optionName)
    throw new Error(`Could not parse source theme option ${optionName}.`);
  return row;
}

function parseMenuLocations(value: string) {
  const match = value.match(/s:18:"nav_menu_locations";a:\d+:\{([^{}]*)\}/);
  if (!match)
    throw new Error(
      "The active WordPress theme has no serialized menu-location configuration.",
    );
  const locations: Record<string, number> = {};
  for (const entry of match[1].matchAll(/s:\d+:"([^"]+)";i:(\d+);/g)) {
    const key = entry[1],
      menuId = Number(entry[2]);
    if (Number.isSafeInteger(menuId) && menuId > 0) locations[key] = menuId;
  }
  return locations;
}

function referencedAttachmentIds(
  posts: SqlRow[],
  baseMeta: SqlRow[],
  termMeta: SqlRow[],
) {
  const ids = new Set<number>();
  const add = (value: unknown) => {
    const id = typeof value === "number" ? value : Number(value);
    if (Number.isSafeInteger(id) && id > 0) ids.add(id);
  };
  const visit = (value: unknown, key = "") => {
    if (/(?:image|photo|thumbnail|picture|logo|icon|banner)/i.test(key)) {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const item = value as Record<string, unknown>;
        add(item.ID ?? item.id ?? item.attachment_id);
      } else if (typeof value === "number" || typeof value === "string")
        add(value);
    }
    if (Array.isArray(value))
      value.forEach((item, index) => visit(item, `${key}_${index}`));
    else if (value && typeof value === "object") {
      for (const [field, item] of Object.entries(
        value as Record<string, unknown>,
      ))
        visit(item, `${key}_${field}`);
    }
  };
  for (const row of baseMeta)
    if (row.meta_key === "_thumbnail_id") add(row.meta_value);
  for (const row of termMeta)
    if (row.meta_key === "front_image" || row.meta_key === "back_blur_image")
      add(row.meta_value);
  for (const post of posts) {
    if (
      !["service", "page"].includes(String(post.post_type)) ||
      (post.post_type === "page" && Number(post.ID) !== 12007)
    )
      continue;
    for (const block of parseAcfBlocks(String(post.post_content ?? "")))
      visit(block.data);
  }
  return ids;
}

try {
  const sql = await readFile(file, "utf8");
  if (!sql.includes("INSERT INTO `wp_posts`"))
    throw new Error(
      "Only the supplied wp_ WordPress table prefix is supported.",
    );
  const prefix = "wp_";
  const postsTable = `${prefix}posts`,
    postMetaTable = `${prefix}postmeta`,
    termsTable = `${prefix}terms`;
  const taxonomyTable = `${prefix}term_taxonomy`,
    relationshipsTable = `${prefix}term_relationships`,
    termMetaTable = `${prefix}termmeta`;
  const posts =
    parseWordPressTablesFiltered(sql, [postsTable], {
      [postsTable]: {
        column: "post_type",
        values: new Set(["service", "page", "nav_menu_item"]),
      },
    })[postsTable] ?? [];
  const termTaxonomy =
    parseWordPressTablesFiltered(sql, [taxonomyTable], {
      [taxonomyTable]: {
        column: "taxonomy",
        values: new Set(["service_type", "nav_menu"]),
      },
    })[taxonomyTable] ?? [];
  const terms =
    parseWordPressTablesFiltered(sql, [termsTable], {
      [termsTable]: {
        column: "term_id",
        values: new Set(termTaxonomy.map((row) => Number(row.term_id))),
      },
    })[termsTable] ?? [];
  const relevantTaxonomyIds = new Set(
    termTaxonomy.map((row) => Number(row.term_taxonomy_id)),
  );
  const termRelationships =
    parseWordPressTablesFiltered(sql, [relationshipsTable], {
      [relationshipsTable]: {
        column: "term_taxonomy_id",
        values: relevantTaxonomyIds,
      },
    })[relationshipsTable] ?? [];
  const serviceTermIds = new Set(
    termTaxonomy
      .filter((row) => row.taxonomy === "service_type")
      .map((row) => Number(row.term_id)),
  );
  const termMeta =
    parseWordPressTablesFiltered(sql, [termMetaTable], {
      [termMetaTable]: { column: "term_id", values: serviceTermIds },
    })[termMetaTable] ?? [];
  const services = posts.filter((post) => post.post_type === "service");
  const pilot = posts.find(
    (post) => Number(post.ID) === 12007 && post.post_type === "page",
  );
  if (!pilot)
    throw new Error(
      "WordPress page 12007 (the existing B2B pilot source) was not found.",
    );
  const menuItems = posts.filter((post) => post.post_type === "nav_menu_item");
  const basePostIds = new Set([
    ...services.map((post) => Number(post.ID)),
    12007,
    ...menuItems.map((post) => Number(post.ID)),
  ]);
  const baseMeta =
    parseWordPressTablesFiltered(sql, [postMetaTable], {
      [postMetaTable]: { column: "post_id", values: basePostIds },
    })[postMetaTable] ?? [];
  const mediaIds = referencedAttachmentIds(
    [...services, pilot],
    baseMeta,
    termMeta,
  );
  const attachmentPosts = mediaIds.size
    ? (parseWordPressTablesFiltered(sql, [postsTable], {
        [postsTable]: { column: "ID", values: mediaIds },
      })[postsTable] ?? [])
    : [];
  const attachmentMeta = mediaIds.size
    ? (parseWordPressTablesFiltered(sql, [postMetaTable], {
        [postMetaTable]: { column: "post_id", values: mediaIds },
      })[postMetaTable] ?? [])
    : [];
  const postMeta = [...baseMeta, ...attachmentMeta];
  const allPosts = [...posts, ...attachmentPosts];
  const byPostMeta = new Map<number, SqlRow[]>();
  for (const item of postMeta) {
    const id = Number(item.post_id);
    byPostMeta.set(id, [...(byPostMeta.get(id) ?? []), item]);
  }
  const records: WordPressImportInput["records"] = [...services, pilot].map(
    (post) => ({
      post,
      meta: byPostMeta.get(Number(post.ID)) ?? [],
      termIds: [],
    }),
  );
  const themeOption = optionRow(sql, prefix, "theme_mods_gp-starter");
  const menuLocations = parseMenuLocations(
    String(themeOption.option_value ?? ""),
  );
  const input: WordPressImportInput = {
    sourceSite,
    records,
    terms,
    termTaxonomy,
    termMeta,
    termRelationships,
    posts: allPosts,
    postMeta,
    menuLocations,
  };
  const result = dryRun
    ? previewWordPressServices(input)
    : await importWordPressServices(userId!, input);
  console.log(
    JSON.stringify(
      {
        mode: dryRun ? "dry-run" : "import",
        file,
        activeTheme: "gp-starter",
        ...result,
      },
      null,
      2,
    ),
  );
} finally {
  await db.$disconnect();
}
