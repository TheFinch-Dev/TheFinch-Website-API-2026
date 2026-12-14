import fs from "node:fs";
import assert from "node:assert/strict";
assert.ok(process.argv[2], "Provide the local WordPress SQL export path");
const sql = fs.readFileSync(process.argv[2], "utf8");
function values(input, start) {
  const rows = [];
  let i = start;
  const skip = () => {
    while (/\s/.test(input[i] ?? "") && i < input.length) i++;
  };
  while (i < input.length) {
    skip();
    if (input[i] !== "(") break;
    i++;
    const row = [];
    while (i < input.length) {
      skip();
      let value;
      if (input[i] === "'") {
        i++;
        let out = "",
          begin = i;
        while (i < input.length) {
          if (input[i] === "\\") {
            out += input.slice(begin, i);
            i++;
            const c = input[i++];
            out +=
              { 0: "\0", b: "\b", n: "\n", r: "\r", t: "\t", Z: "\x1a" }[c] ??
              c;
            begin = i;
          } else if (input[i] === "'") {
            out += input.slice(begin, i);
            i++;
            if (input[i] === "'") {
              out += "'";
              i++;
              begin = i;
            } else break;
          } else i++;
        }
        value = out;
      } else {
        const begin = i;
        while (i < input.length && input[i] !== "," && input[i] !== ")") i++;
        const token = input.slice(begin, i).trim();
        value =
          token === "NULL"
            ? null
            : /^-?\d+(?:\.\d+)?$/.test(token)
              ? Number(token)
              : token;
      }
      row.push(value);
      skip();
      if (input[i] === ",") {
        i++;
        continue;
      }
      assert.equal(input[i], ")", "Unsupported SQL value syntax");
      i++;
      break;
    }
    rows.push(row);
    skip();
    if (input[i] === ",") {
      i++;
      continue;
    }
    assert.equal(input[i], ";", "Unterminated INSERT");
    return rows;
  }
  return rows;
}
assert.deepEqual(values("('a\\'b',NULL,3,'x, y','O''Reilly');", 0), [
  ["a'b", null, 3, "x, y", "O'Reilly"],
]);

const data = {};
const pattern =
  /^INSERT INTO `(wp_posts|wp_postmeta|wp_term_taxonomy|wp_term_relationships)` \(([^\n]+)\) VALUES\s*\n/gm;
let match;
while ((match = pattern.exec(sql))) {
  const columns = [...match[2].matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  for (const row of values(sql, pattern.lastIndex)) {
    assert.equal(row.length, columns.length);
    (data[match[1]] ??= []).push(
      Object.fromEntries(columns.map((name, i) => [name, row[i]])),
    );
  }
}

const posts = data.wp_posts ?? [],
  meta = data.wp_postmeta ?? [];
const published = posts.filter(
  (p) => p.post_type === "post" && p.post_status === "publish",
);
const ids = new Set(published.map((p) => p.ID));
const thumbs = meta.filter(
  (m) => ids.has(m.post_id) && m.meta_key === "_thumbnail_id",
);
const attachmentIds = new Set(thumbs.map((m) => Number(m.meta_value)));
const paths = meta.filter(
  (m) => attachmentIds.has(m.post_id) && m.meta_key === "_wp_attached_file",
);
const media = new Set();
let references = 0;
for (const post of published) {
  for (const match of String(post.post_content ?? "").matchAll(
    /(?:src|href)=["']([^"']*\/wp-content\/uploads\/[^"']+)/gi,
  )) {
    references++;
    media.add(match[1].split("?")[0]);
  }
}
const taxonomy = new Map(
  (data.wp_term_taxonomy ?? []).map((row) => [
    row.term_taxonomy_id,
    row.taxonomy,
  ]),
);
const relations = {};
for (const row of data.wp_term_relationships ?? []) {
  if (!ids.has(row.object_id)) continue;
  const kind = taxonomy.get(row.term_taxonomy_id) ?? "unknown";
  relations[kind] = (relations[kind] ?? 0) + 1;
}
const blocks = {};
for (const post of published)
  for (const match of String(post.post_content ?? "").matchAll(
    /<!--\s*wp:([\w/-]+)/g,
  ))
    blocks[match[1]] = (blocks[match[1]] ?? 0) + 1;
const seo = {};
for (const key of [
  "_yoast_wpseo_title",
  "_yoast_wpseo_metadesc",
  "_yoast_wpseo_focuskw",
])
  seo[key] = meta.filter(
    (row) =>
      ids.has(row.post_id) &&
      row.meta_key === key &&
      String(row.meta_value ?? "").trim(),
  ).length;
console.log(
  JSON.stringify(
    {
      publishedPosts: published.length,
      duplicatePublishedSlugs:
        published.length - new Set(published.map((p) => p.post_name)).size,
      featuredImageReferences: thumbs.length,
      featuredAttachmentsWithPaths: paths.length,
      detectedInlineUploadReferences: references,
      uniqueDetectedInlineUploads: media.size,
      postTaxonomyRelations: relations,
      nonemptySeoFields: seo,
      blockCounts: blocks,
    },
    null,
    2,
  ),
);
if (process.argv.includes("--check-conversion")) {
  const { convertArticle } =
    await import("../src/features/blog-posts/blog-import.ts");
  let converted = 0,
    failed = 0,
    withIssues = 0;
  const codes = {},
    failures = {};
  for (const post of published) {
    try {
      const result = convertArticle({
        format: "html",
        source: String(post.post_content ?? ""),
      });
      converted++;
      if (result.issues.length) withIssues++;
      for (const issue of result.issues) {
        const code = typeof issue.code === "string" ? issue.code : "UNKNOWN";
        codes[code] = (codes[code] ?? 0) + 1;
      }
    } catch (error) {
      failed++;
      const code =
        typeof error?.code === "string"
          ? error.code
          : error?.name === "ZodError"
            ? "INPUT_VALIDATION"
            : "OTHER";
      failures[code] = (failures[code] ?? 0) + 1;
    }
  }
  console.log(
    JSON.stringify(
      {
        conversionDryRun: {
          converted,
          failed,
          withIssues,
          issueCounts: codes,
          failureCounts: failures,
        },
      },
      null,
      2,
    ),
  );
}
