import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWordPressTablesFiltered } from "../scripts/wordpress-sql.ts";

test("filtered WordPress SQL reads only rows matching the requested table column", () => {
  const sql = [
    "INSERT INTO `wp_posts` (`ID`,`post_content`,`post_type`) VALUES",
    "(1,'unrelated record with commas, parentheses (and text)','fluentform_submission'),",
    "(2,'{\"field\":\"value, with (punctuation)\"}','service');",
    "INSERT INTO `wp_postmeta` (`meta_id`,`post_id`,`meta_key`,`meta_value`) VALUES",
    "(1,1,'private_submission','not selected'),",
    "(2,2,'_thumbnail_id','6276');",
  ].join("\n");
  const result = parseWordPressTablesFiltered(
    sql,
    ["wp_posts", "wp_postmeta"],
    {
      wp_posts: { column: "post_type", values: new Set(["service"]) },
      wp_postmeta: { column: "post_id", values: new Set([2]) },
    },
  );
  assert.deepEqual(
    result.wp_posts?.map((row) => row.ID),
    [2],
  );
  assert.deepEqual(
    result.wp_postmeta?.map((row) => row.meta_key),
    ["_thumbnail_id"],
  );
});
