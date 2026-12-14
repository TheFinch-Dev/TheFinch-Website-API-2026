import assert from "node:assert/strict";
import { test } from "node:test";
import { convertArticle } from "../src/features/blog-posts/blog-import.ts";
import {
  blogContent,
  safeTextLink,
} from "../src/features/blog-posts/blog-validation.ts";
import {
  createSection,
  emptyBlog,
} from "../src/features/blog-posts/blog-builder.ts";
import { renderBlog } from "../src/features/blog-posts/blog-render.ts";

test("trusted migration image mappings preserve source descriptions and reject unsafe targets", () => {
  const source =
    '<figure><a href="https://example.com/info"><img src="https://thefinch.design/wp-content/uploads/example.jpg" alt=""></a><figcaption>Original caption</figcaption></figure>';
  const target = "/blog-media/upload-01234567-89ab-4cde-8fab-0123456789ab";
  const result = convertArticle(
    { source, format: "html" },
    { resolveLocalImage: () => target, preserveEmptyAlt: true },
  );
  const block = result.blocks[0];
  assert.equal(block.type, "image");
  if (block.type !== "image") throw Error("Expected image");
  assert.equal(block.data.src, target);
  assert.equal(block.data.alt, "");
  assert.equal(block.data.caption, "Original caption");
  assert.equal(block.data.href, "https://example.com/info");
  assert.ok(result.issues.some((issue) => issue.code === "IMAGE_REVIEW"));
  assert.throws(
    () =>
      convertArticle(
        { source, format: "html" },
        { resolveLocalImage: () => "/etc/passwd" },
      ),
    /Invalid mapped local image/,
  );
  const ordinary = convertArticle({ source, format: "html" });
  assert.ok(ordinary.issues.some((issue) => issue.code === "IMAGE_REVIEW"));
});

test("long articles retain ordered content while the 300-block bound remains enforced", () => {
  const html = (count: number) =>
    Array.from(
      { length: count },
      (_, index) => `<p>Paragraph ${index + 1}</p>`,
    ).join("");
  const result = convertArticle({ source: html(254), format: "html" });
  assert.equal(result.blocks.length, 254);
  assert.match(JSON.stringify(result.blocks[0].data), /Paragraph 1/);
  assert.match(JSON.stringify(result.blocks[253].data), /Paragraph 254/);
  const section = createSection("blank");
  section.columns[0].blocks = result.blocks;
  assert.ok(
    blogContent.safeParse({ ...emptyBlog(), sections: [section] }).success,
  );
  assert.throws(
    () => convertArticle({ source: html(301), format: "html" }),
    /too many blocks/i,
  );
});

test("rendered Blog images retain their natural aspect ratio", () => {
  const section = createSection("blank");
  section.columns[0].blocks = [
    {
      id: "image",
      type: "image",
      data: {
        src: "https://example.com/image.png",
        alt: "Original image",
        caption: "",
      },
    },
  ];
  const html = renderBlog(
    blogContent.parse({ ...emptyBlog(), sections: [section] }),
  );
  assert.match(html, /alt="Original image"/);
  assert.doesNotMatch(html, /width="1200"|height="675"/);
});

test("linked images retain safe destinations and reject unsafe ones", () => {
  const html =
    '<figure><a href="https://example.com/read"><img src="/blog-media/pwa-featured" alt="Artwork"></a><figcaption>Caption</figcaption></figure>';
  const result = convertArticle({ source: html, format: "html" }),
    block = result.blocks[0];
  assert.equal(block.type, "image");
  if (block.type !== "image") throw Error("Expected image");
  assert.equal(block.data.href, "https://example.com/read");
  assert.match(result.html, /href="https:\/\/example.com\/read"/);
  const unsafe = convertArticle({
    source: html.replace("https://example.com/read", "javascript:alert(1)"),
    format: "html",
  });
  assert.ok(unsafe.issues.some((issue) => issue.code === "LINK_REVIEW"));
  assert.doesNotMatch(unsafe.html, /javascript:/i);
});

test("embedded HTML bodies do not discard surrounding article content", () => {
  const source =
    '<p>Before embedded HTML.</p><html><body><p>Inside embedded HTML.</p></body></html><p>After <a href="https://example.com/read">linked text</a>.</p>';
  const result = convertArticle({ source, format: "html" });
  assert.match(result.html, /Before embedded HTML/);
  assert.match(result.html, /Inside embedded HTML/);
  assert.match(result.html, /After/);
  assert.match(result.html, /href="https:\/\/example.com\/read"/);
  const full = convertArticle({
    source:
      "<html><head><title>Document</title></head><body><p>Whole document body.</p></body></html>",
    format: "html",
  });
  assert.match(full.html, /Whole document body/);
});

test("simple email links survive conversion and dangerous link forms are rejected", () => {
  const result = convertArticle({
    source: '<p><a href="mailto:hello@example.com">Email us</a></p>',
    format: "html",
  });
  assert.match(result.html, /href="mailto:hello@example.com"/);
  assert.equal(
    safeTextLink.safeParse("mailto:hello@example.com").success,
    true,
  );
  for (const value of [
    "javascript:alert(1)",
    "mailto:hello@example.com?subject=%0d%0aBcc:test@example.com",
    "mailto:hello@example.com\nBcc:x@example.com",
  ])
    assert.equal(safeTextLink.safeParse(value).success, false);
});
