import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareLedger } from "../scripts/source-ledger.ts";
import { parseWordPressTables } from "../scripts/wordpress-sql.ts";

test("source staging preserves statuses, taxonomy and plugin metadata without credentials", () => {
  const sql = [
    "INSERT INTO `wp_posts` (`ID`, `post_type`, `post_status`, `post_password`, `post_content`) VALUES\n(1,'post','private','secret','Owner\\'s article'),(2,'post','future','','scheduled');",
    "INSERT INTO `wp_postmeta` (`meta_id`, `post_id`, `meta_key`, `meta_value`) VALUES\n(1,1,'schema_custom','raw plugin data'),(2,1,'api_token','must-not-copy');",
    "INSERT INTO `wp_terms` (`term_id`, `name`) VALUES\n(3,'Category');",
    "INSERT INTO `wp_term_taxonomy` (`term_taxonomy_id`, `term_id`, `taxonomy`) VALUES\n(4,3,'category');",
    "INSERT INTO `wp_term_relationships` (`object_id`, `term_taxonomy_id`) VALUES\n(1,4);",
  ].join("\n");
  const first = prepareLedger(sql),
    again = prepareLedger(sql);
  assert.deepEqual(
    first.records.map((record) => record.status),
    ["private", "future"],
  );
  assert.deepEqual(
    first.records.map((record) => record.hash),
    again.records.map((record) => record.hash),
  );
  assert.equal(first.excludedMeta, 1);
  const data = JSON.stringify(first.records);
  assert.ok(
    data.includes("schema_custom") &&
      data.includes("Category") &&
      data.includes("passwordProtected"),
  );
  assert.ok(
    !data.includes("must-not-copy") &&
      !data.includes("secret") &&
      !data.includes("post_password"),
  );
  assert.throws(() =>
    parseWordPressTables(
      "INSERT INTO `wp_posts` (`ID`) VALUES\n('unterminated);",
      ["wp_posts"],
    ),
  );
});
