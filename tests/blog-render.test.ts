import assert from "node:assert/strict";
import { test } from "node:test";
import {
  headingAnchor,
  headingEntries,
  cleanContent,
  renderBlog,
} from "../src/features/blog-posts/blog-render.ts";
import {
  blogContent,
  validCustomSchemaJson,
} from "../src/features/blog-posts/blog-validation.ts";
import {
  createSection,
  emptyBlog,
} from "../src/features/blog-posts/blog-builder.ts";
import { mergePluginMetadata } from "../scripts/import-blog-plugin-metadata.ts";

test("source tag and keyphrase lengths fit within bounded fields", () => {
  const tags = Array.from({ length: 25 }, (_, i) => `tag ${i}`);
  assert.equal(
    blogContent.safeParse({
      ...emptyBlog(),
      tags,
      focusKeyphrase: "x".repeat(188),
    }).success,
    true,
  );
  assert.equal(
    blogContent.safeParse({
      ...emptyBlog(),
      tags: Array.from({ length: 31 }, (_, i) => `tag ${i}`),
    }).success,
    false,
  );
});

test("heading-derived TOC anchors stay unique and match public heading IDs", () => {
  assert.equal(headingAnchor("Clear & Current!"), "clear-current");
  const first = createSection("blank");
  first.columns[0].blocks = [
    {
      id: "heading-a",
      type: "header",
      data: { text: "Current view", level: 2 },
    },
  ];
  const second = createSection("blank");
  second.columns[0].blocks = [
    {
      id: "heading-b",
      type: "header",
      data: { text: "Current view", level: 3 },
    },
    { id: "toc-a", type: "toc", data: { title: "On this page" } },
  ];
  const content = blogContent.parse({
    ...emptyBlog(),
    title: "TOC",
    slug: "toc",
    sections: [first, second],
  });
  const entries = headingEntries(content);
  const html = renderBlog(cleanContent(content));
  assert.deepEqual(
    entries.map((entry) => entry.anchor),
    ["current-view", "current-view-2"],
  );
  assert.ok(html.includes('href="#current-view"'));
  assert.ok(html.includes('href="#current-view-2"'));
  assert.ok(html.includes('<h2 id="current-view">'));
  assert.ok(html.includes('<h3 id="current-view-2">'));
});

test("full-size image markup avoids Tailwind's size-full utility", () => {
  const section = createSection("blank");
  section.columns[0].blocks = [
    {
      id: "card-image",
      type: "image",
      data: { src: "https://thefinch.design/card.jpg", alt: "Card image" },
    },
  ];
  const content = blogContent.parse({
    ...emptyBlog(),
    title: "Image sizing",
    slug: "image-sizing",
    sections: [section],
  });
  const html = renderBlog(content);
  assert.ok(html.includes('class="blog-image image-size-full align-center"'));
});

test("Feature cards settings are validated and serialized for responsive rendering", () => {
  const section = createSection("feature-cards");
  assert.deepEqual(section.featureCards, {
    desktopColumns: 3,
    phoneColumns: 1,
    imageShape: "square",
    imageFit: "cover",
  });
  section.featureCards = {
    desktopColumns: 4,
    phoneColumns: 2,
    imageShape: "portrait",
    imageFit: "contain",
  };
  const content = blogContent.parse({
    ...emptyBlog(),
    title: "Feature cards",
    slug: "feature-cards",
    sections: [section],
  });
  const html = renderBlog(content);
  assert.match(html, /data-feature-desktop-columns="4"/);
  assert.match(html, /data-feature-phone-columns="2"/);
  assert.match(html, /data-feature-image-shape="portrait"/);
  assert.match(html, /data-feature-image-fit="contain"/);
  assert.equal(
    blogContent.safeParse({
      ...content,
      sections: [
        {
          ...section,
          featureCards: { ...section.featureCards, desktopColumns: 5 },
        },
      ],
    }).success,
    false,
  );
  assert.equal(
    blogContent.safeParse({
      ...content,
      sections: [{ ...section, layout: "cards" }],
    }).success,
    false,
  );
});

test("default post bindings are marked for a separate site article masthead", () => {
  const content = blogContent.parse({
    ...emptyBlog(),
    title: "Article title",
    author: "TheFinch",
    featuredImage: {
      src: "https://thefinch.design/featured.jpg",
      alt: "Featured image",
    },
  });
  const html = renderBlog(cleanContent(content));
  assert.ok(html.includes('<h1 data-blog-binding="title">Article title</h1>'));
  assert.ok(
    html.includes(
      '<p class="blog-byline" data-blog-binding="author">TheFinch</p>',
    ),
  );
  assert.ok(
    html.includes(
      '<figure class="blog-featured-image" data-blog-binding="featured-image">',
    ),
  );
});

test("optional SEO fields preserve old drafts and reject invalid values", () => {
  const legacy = emptyBlog();
  assert.equal(blogContent.safeParse(legacy).success, true);
  const updated = {
    ...legacy,
    focusKeyphrase: "guide",
    socialTitle: "Social title",
    socialDescription: "Summary",
    schemaEnabled: true,
  };
  const parsed = blogContent.parse(updated);
  assert.equal(parsed.focusKeyphrase, "guide");
  assert.equal(parsed.socialTitle, "Social title");
  assert.equal(parsed.schemaEnabled, true);
  assert.equal(
    blogContent.safeParse({ ...updated, focusKeyphrase: "x".repeat(201) })
      .success,
    false,
  );
  assert.equal(
    blogContent.safeParse({ ...updated, schemaEnabled: "yes" }).success,
    false,
  );
});

test("separate social overrides persist and custom JSON-LD is validated only when enabled", () => {
  const custom =
    '{"@context":"https://schema.org","@type":"Thing","name":"Reviewed"}';
  const content = {
    ...emptyBlog(),
    openGraphTitle: "Open Graph",
    openGraphDescription: "Facebook summary",
    openGraphImage: {
      src: "https://thefinch.design/wp-content/uploads/og.jpg",
      alt: "",
    },
    twitterTitle: "Twitter",
    twitterDescription: "X summary",
    customSchemaJson: custom,
    customSchemaEnabled: true,
  };
  const parsed = blogContent.parse(content);
  assert.equal(parsed.openGraphTitle, "Open Graph");
  assert.equal(parsed.twitterTitle, "Twitter");
  assert.equal(parsed.customSchemaJson, custom);
  assert.equal(validCustomSchemaJson(custom), true);
  assert.equal(
    validCustomSchemaJson(
      '{"@context":"https://evil.example","@type":"Thing"}',
    ),
    false,
  );
  assert.equal(
    validCustomSchemaJson(
      '{"@context":"https://schema.org","@type":[],"url":"javascript:alert(1)"}',
    ),
    false,
  );
  assert.equal(
    blogContent.safeParse({ ...content, customSchemaJson: "not json" }).success,
    false,
  );
  assert.equal(
    blogContent.safeParse({
      ...content,
      customSchemaJson: "not json",
      customSchemaEnabled: false,
    }).success,
    true,
  );
});

test("plugin metadata maps into independent fields without replacing edits or enabling invalid schema", () => {
  const rawSchema = "{invalid source schema";
  const source = {
    metadata: [
      {
        meta_key: "_yoast_wpseo_opengraph-title",
        meta_value: "Source Open Graph",
      },
      { meta_key: "_yoast_wpseo_twitter-title", meta_value: "Source Twitter" },
      {
        meta_key: "_yoast_wpseo_opengraph-image",
        meta_value: "https://thefinch.design/wp-content/uploads/og.jpg",
      },
      { meta_key: "schema_custom", meta_value: rawSchema },
    ],
  };
  const result = mergePluginMetadata(
    { ...emptyBlog(), twitterTitle: "Existing CMS title" },
    source,
  );
  assert.equal(result.draft.openGraphTitle, "Source Open Graph");
  assert.equal(result.draft.twitterTitle, "Existing CMS title");
  assert.equal(
    result.draft.openGraphImage?.src,
    "https://thefinch.design/wp-content/uploads/og.jpg",
  );
  assert.equal(result.draft.customSchemaJson, rawSchema);
  assert.equal(result.draft.customSchemaEnabled, false);
  assert.equal(result.invalidSchemaValues, 1);
  assert.equal(result.imported, 3);
});

import { resolveBlogContent } from "../src/features/blog-posts/blog-designs.ts";
import { defaultBlogTemplate } from "../src/lib/cms-theme.ts";
import { defaultBlogSidebar } from "../src/features/blog-posts/blog-validation.ts";

test("shared sidebar follows the default template even on a custom template and preserves local overrides", async () => {
  const sharedDraft = structuredClone(defaultBlogSidebar);
  sharedDraft.cta.title = "Draft shared CTA";
  const sharedPublished = structuredClone(defaultBlogSidebar);
  sharedPublished.cta.title = "Published shared CTA";
  const base = defaultBlogTemplate();
  const records = {
    shared: {
      id: "shared",
      kind: "TEMPLATE",
      contentType: "BLOG",
      draft: { ...base, sidebar: sharedDraft },
      publishedRevisionId: "shared-rev",
      publishedRevision: {
        id: "shared-rev",
        content: { ...base, sidebar: sharedPublished },
      },
    },
    custom: {
      id: "custom",
      kind: "TEMPLATE",
      contentType: "BLOG",
      draft: base,
      publishedRevisionId: "custom-rev",
      publishedRevision: { id: "custom-rev", content: base },
    },
  };
  const tx = {
    cmsDesign: {
      findUnique: async ({
        where,
      }: {
        where: { id?: string; defaultFor?: string };
      }) =>
        where.defaultFor
          ? { id: "shared" }
          : records[where.id as keyof typeof records],
    },
  } as unknown as Parameters<typeof resolveBlogContent>[0];
  const page = { ...emptyBlog(), templateId: "custom" };
  const draft = await resolveBlogContent(tx, page, "draft");
  const published = await resolveBlogContent(tx, page, "published");
  assert.equal(draft.theme?.sidebar?.cta.title, "Draft shared CTA");
  assert.equal(published.theme?.sidebar?.cta.title, "Published shared CTA");
  const override = { ...defaultBlogSidebar, visible: false };
  const local = await resolveBlogContent(
    tx,
    { ...page, sidebarOverride: override },
    "published",
  );
  assert.equal(local.sidebarOverride?.visible, false);
  assert.equal(local.theme?.sidebar?.cta.title, "Published shared CTA");
});

test("responsive variants use only local media and render width descriptors", () => {
  const src = "/blog-media/upload-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    small = "/blog-media/upload-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const section = createSection("blank");
  section.columns[0].blocks = [
    {
      id: "responsive",
      type: "image",
      data: {
        src,
        alt: "Example",
        caption: "",
        variants: [
          { src: small, width: 400 },
          { src, width: 1200 },
        ],
      },
    },
  ];
  const content = blogContent.parse({ ...emptyBlog(), sections: [section] });
  const html = renderBlog(content);
  assert.ok(html.includes('srcset="' + small + " 400w, " + src + ' 1200w"'));
  assert.equal(
    blogContent.safeParse({
      ...emptyBlog(),
      sections: [
        {
          ...section,
          columns: [
            {
              ...section.columns[0],
              blocks: [
                {
                  ...section.columns[0].blocks[0],
                  data: {
                    src,
                    alt: "Example",
                    caption: "",
                    variants: [{ src: "https://evil.example/x", width: 400 }],
                  },
                },
              ],
            },
          ],
        },
      ],
    }).success,
    false,
  );
});
