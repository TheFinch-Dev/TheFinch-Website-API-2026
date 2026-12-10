import assert from "node:assert/strict";
import { test } from "node:test";
import { headingAnchor, headingEntries, cleanContent, renderBlog } from "../src/features/blog-posts/blog-render.ts";
import { blogContent } from "../src/features/blog-posts/blog-validation.ts";
import { createSection, emptyBlog } from "../src/features/blog-posts/blog-builder.ts";

test("heading-derived TOC anchors stay unique and match public heading IDs", () => {
  assert.equal(headingAnchor("Clear & Current!"), "clear-current");
  const first = createSection("blank");
  first.columns[0].blocks = [{ id: "heading-a", type: "header", data: { text: "Current view", level: 2 } }];
  const second = createSection("blank");
  second.columns[0].blocks = [
    { id: "heading-b", type: "header", data: { text: "Current view", level: 3 } },
    { id: "toc-a", type: "toc", data: { title: "On this page" } },
  ];
  const content = blogContent.parse({ ...emptyBlog(), title: "TOC", slug: "toc", sections: [first, second] });
  const entries = headingEntries(content);
  const html = renderBlog(cleanContent(content));
  assert.deepEqual(entries.map(entry => entry.anchor), ["current-view", "current-view-2"]);
  assert.ok(html.includes('href="#current-view"'));
  assert.ok(html.includes('href="#current-view-2"'));
  assert.ok(html.includes('<h2 id="current-view">'));
  assert.ok(html.includes('<h3 id="current-view-2">'));
});

test("optional SEO fields preserve old drafts and reject invalid values", () => {
  const legacy = emptyBlog();
  assert.equal(blogContent.safeParse(legacy).success, true);
  const updated = { ...legacy, focusKeyphrase: "guide", socialTitle: "Social title", socialDescription: "Summary", schemaEnabled: true };
  const parsed = blogContent.parse(updated);
  assert.equal(parsed.focusKeyphrase, "guide");
  assert.equal(parsed.socialTitle, "Social title");
  assert.equal(parsed.schemaEnabled, true);
  assert.equal(blogContent.safeParse({ ...updated, focusKeyphrase: "x".repeat(121) }).success, false);
  assert.equal(blogContent.safeParse({ ...updated, schemaEnabled: "yes" }).success, false);
});

import { resolveBlogContent } from "../src/features/blog-posts/blog-designs.ts";
import { defaultBlogTemplate } from "../src/lib/cms-theme.ts";
import { defaultBlogSidebar } from "../src/features/blog-posts/blog-validation.ts";

test("shared sidebar follows the default template even on a custom template and preserves local overrides", async () => {
  const sharedDraft = structuredClone(defaultBlogSidebar); sharedDraft.cta.title = "Draft shared CTA";
  const sharedPublished = structuredClone(defaultBlogSidebar); sharedPublished.cta.title = "Published shared CTA";
  const base = defaultBlogTemplate();
  const records = {
    shared: { id: "shared", kind: "TEMPLATE", contentType: "BLOG", draft: {...base, sidebar: sharedDraft}, publishedRevisionId: "shared-rev" },
    custom: { id: "custom", kind: "TEMPLATE", contentType: "BLOG", draft: base, publishedRevisionId: "custom-rev" },
  };
  const tx = {
    cmsDesign: { findUnique: async ({where}: {where: {id?: string; defaultFor?: string}}) => where.defaultFor ? {id:"shared"} : records[where.id as keyof typeof records] },
    cmsDesignRevision: { findUnique: async ({where}: {where: {id: string}}) => where.id === "shared-rev" ? {id:where.id, content:{...base, sidebar:sharedPublished}} : {id:where.id, content:base} },
  } as unknown as Parameters<typeof resolveBlogContent>[0];
  const page = {...emptyBlog(), templateId:"custom"};
  const draft = await resolveBlogContent(tx,page,"draft");
  const published = await resolveBlogContent(tx,page,"published");
  assert.equal(draft.theme?.sidebar?.cta.title,"Draft shared CTA");
  assert.equal(published.theme?.sidebar?.cta.title,"Published shared CTA");
  const override = {...defaultBlogSidebar,visible:false};
  const local = await resolveBlogContent(tx,{...page,sidebarOverride:override},"published");
  assert.equal(local.sidebarOverride?.visible,false);
  assert.equal(local.theme?.sidebar?.cta.title,"Published shared CTA");
});
