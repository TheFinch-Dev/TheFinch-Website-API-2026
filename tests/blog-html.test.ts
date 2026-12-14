import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { sanitizeCustomHtml } from "../src/features/blog-posts/blog-html";
import { convertArticle } from "../src/features/blog-posts/blog-import";
import {
  createSection,
  sectionLibrary,
  emptyBlog,
} from "../src/features/blog-posts/blog-builder";
import {
  versionedBlogContent,
  blogContent,
} from "../src/features/blog-posts/blog-validation";
import { renderBlog } from "../src/features/blog-posts/blog-render";
import { db } from "../src/lib/db";
import { resetTestDatabase, seedTestRoles, testUser } from "./data";
import { createApiServer } from "../src/app/server";
import { sessionCookie } from "./sessions";
import { parseDocument, DomUtils } from "htmlparser2";

const countH1 = (html: string) =>
  DomUtils.findAll((node) => node.name === "h1", parseDocument(html).children)
    .length;

test("Custom HTML preserves approved tables and strips executable markup, CSS and unsafe destinations", () => {
  const input =
    '<h1>Body title</h1><table onclick="alert(1)"><caption>Costs</caption><tr><th scope="col">Item</th><td colspan="2"><strong>Design</strong></td></tr></table><script>alert(1)</script><style>body{display:none}</style><svg onload="alert(1)"></svg><iframe srcdoc="<script>alert(1)</script>"></iframe><a href="javascript&#58;alert(1)" style="color:red">Unsafe</a><a href="https://example.com/path">Safe</a>';
  const result = sanitizeCustomHtml(input);
  assert.equal(result.removed, true);
  assert.ok(result.warnings.length);
  assert.ok(result.html.includes("<table>"));
  assert.ok(result.html.includes('colspan="2"'));
  assert.ok(result.html.includes("<strong>Design</strong>"));
  assert.ok(result.html.includes("<h2>Body title</h2>"));
  assert.ok(
    !/<script|<style|<svg|<iframe|onclick|style=|javascript:|srcdoc/i.test(
      result.html,
    ),
  );
  assert.ok(result.html.includes('href="https://example.com/path"'));
  assert.equal(sanitizeCustomHtml(result.html).html, result.html);
  assert.ok(
    !sanitizeCustomHtml(
      '<img src="https://untrusted.example/private.png" onerror="alert(1)">',
    ).html.includes("<img"),
  );
});
test("imports preview titles, editable blocks and unresolved media without executing or discarding structured tables", () => {
  const result = convertArticle({
    source:
      '<html><head><title>Document title</title></head><body><article><h1>WordPress title</h1><h1>Body heading</h1><p>Hello <strong>reader</strong> <a href="https://example.com">link</a></p><ul><li>One</li><li>Two</li></ul><img src="https://untrusted.example/image.png?secret=redact" alt="Source image"><table><tr><th>Plan</th><td>Basic</td></tr></table><script>bad()</script></article></body></html>',
    format: "html",
  });
  assert.equal(result.suggestedTitle, "WordPress title");
  assert.ok(result.titleBlockId);
  assert.deepEqual(
    result.blocks.map((block) => block.type),
    ["header", "header", "paragraph", "list", "image", "table"],
  );
  assert.ok(
    result.blocks.some(
      (block) => block.type === "table" && block.data.rows[0][0] === "Plan",
    ),
  );
  assert.ok(result.issues.some((issue) => issue.code === "IMAGE_REVIEW"));
  assert.ok(!JSON.stringify(result.issues).includes("secret="));
  assert.ok(!result.fallbackHtml.includes("<h1>"));
  assert.ok(!result.fallbackWithoutTitle.includes("WordPress title"));
  const content = {
    ...emptyBlog(),
    title: result.suggestedTitle,
    slug: "wordpress-title",
    sections: [
      {
        ...createSection("blank"),
        columns: [
          {
            id: randomUUID(),
            blocks: result.blocks.filter(
              (block) => block.id !== result.titleBlockId,
            ),
          },
        ],
      },
    ],
  };
  assert.ok(versionedBlogContent.safeParse(content).success);
  assert.equal(countH1(renderBlog(content)), 1);
  assert.throws(
    () =>
      convertArticle({
        source: "<div>".repeat(42) + "x" + "</div>".repeat(42),
        format: "html",
      }),
    /nesting|elements|characters/,
  );
  assert.ok(
    convertArticle({
      source: "Plain text <not executable>\n\nSecond paragraph",
      format: "text",
    }).blocks.every((block) => block.type === "paragraph"),
  );
  const gallery = convertArticle({
    source:
      '<figure><figure><img src="/blog-media/pwa-featured" alt="One"></figure><figure><img src="https://example.com/unresolved.jpg" alt="Two"></figure></figure><ul><li>Outer<ul><li>Inner</li></ul></li></ul>',
    format: "html",
  });
  assert.equal(
    gallery.blocks.filter((block) => block.type === "image").length,
    2,
  );
  assert.ok(
    gallery.blocks.some(
      (block) =>
        block.type === "list" &&
        block.data.items.length === 2 &&
        block.data.depth?.[1] === 1,
    ),
  );
  assert.ok(gallery.issues.some((issue) => issue.code === "LAYOUT_REVIEW"));
});
test("every reference preset uses the shared section schema; callout ribbon settings stay local", () => {
  for (const preset of sectionLibrary) {
    const section = createSection(preset.layout);
    if (
      preset.layout === "blank" ||
      preset.layout === "columns" ||
      preset.layout === "showcase"
    )
      section.columns[0].blocks = [
        { id: randomUUID(), type: "paragraph", data: { text: "Test" } },
      ];
    if (preset.layout === "faq")
      section.columns[0].blocks = [
        {
          id: randomUUID(),
          type: "faq",
          data: { question: "Question", answer: "Answer" },
        },
      ];
    const content = {
      ...emptyBlog(),
      title: "Preset",
      slug: "preset",
      sections: [section],
    };
    assert.ok(versionedBlogContent.safeParse(content).success, preset.layout);
  }
  const a = createSection("callouts"),
    b = createSection("callouts");
  if (a.columns[0].blocks[1].type === "callout")
    a.columns[0].blocks[1].data.ribbonColor = "#dc2626";
  assert.ok(!JSON.stringify(b).includes("#dc2626"));
  assert.ok(
    renderBlog({
      ...emptyBlog(),
      title: "Callouts",
      slug: "callouts",
      sections: [a],
    }).includes("border-left:10px solid #dc2626"),
  );
  const rows = b.columns[0].blocks.filter((block) => block.type === "callout");
  assert.deepEqual(
    rows.map((block) =>
      block.type === "callout"
        ? [block.data.ribbonColor, block.data.backgroundColor]
        : [],
    ),
    [
      ["#0726ED", "#ECF1FF"],
      ["#6FD6B3", "#E8FFF8"],
      ["#F6EB17", "#FFFEEF"],
    ],
  );
  a.anchor = "details-section";
  a.columns[0].blocks.unshift({
    id: randomUUID(),
    type: "header",
    data: { text: "Details", level: 4 },
  });
  const linked = renderBlog({
    ...emptyBlog(),
    title: "Anchors",
    slug: "anchors",
    sections: [createSection("toc"), a],
  });
  assert.ok(linked.includes('href="#details"'));
  assert.ok(linked.includes('<h4 id="details">'));
  assert.ok(linked.includes('id="details-section"'));
  const responsive = {
    ...a,
    responsiveOverrides: {
      mobile: { visible: false, stacking: "front" as const },
    },
  };
  const responsiveHtml = renderBlog({
    ...emptyBlog(),
    title: "Responsive",
    slug: "responsive",
    sections: [responsive],
  });
  assert.match(
    responsiveHtml,
    /data-mobile-visible="false" data-mobile-stacking="front"/,
  );
});
test("safe HTML and import endpoints enforce post actions, report cleanup and block unresolved-image publication", async () => {
  await resetTestDatabase();
  await seedTestRoles();
  const editor = await testUser("CMS_EDITOR"),
    publisher = await testUser("CMS_PUBLISHER"),
    admin = await testUser("SUPER_ADMIN"),
    cookies: Record<string, string> = {};
  for (const user of [editor, publisher, admin]) {
    const token = randomUUID();
    await db.authSession.create({
      data: {
        userId: user.id,
        token,
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    cookies[user.id] = await sessionCookie(token);
  }
  const server = createApiServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/v1/blog`;
  const request = (
    path: string,
    user?: string,
    data?: unknown,
    method = "POST",
  ) =>
    fetch(base + path, {
      method: data === undefined ? "GET" : method,
      headers: {
        ...(user ? { Cookie: cookies[user] } : {}),
        ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
  try {
    assert.equal(
      (await request("/html-preview", undefined, { html: "<p>Denied</p>" }))
        .status,
      401,
    );
    assert.equal(
      (await request("/html-preview", admin.id, { html: "<p>Denied</p>" }))
        .status,
      403,
    );
    assert.equal(
      (
        await request("/import-preview", publisher.id, {
          source: "<p>Denied</p>",
          format: "html",
        })
      ).status,
      403,
    );
    const preview = await request("/html-preview", editor.id, {
      html: "<table><tr><td>Safe</td></tr></table><script>bad()</script>",
    });
    assert.equal(preview.status, 200);
    assert.match(preview.headers.get("cache-control")!, /no-store/);
    const clean = await preview.json();
    assert.ok(clean.warnings.length);
    assert.ok(!clean.html.includes("<script"));
    const imported = await (
      await request("/import-preview", editor.id, {
        source:
          '<h1>Imported</h1><p>Text</p><img src="https://example.com/missing.png" alt="Needs mapping">',
        format: "html",
      })
    ).json();
    assert.equal(await db.blogPost.count(), 0);
    const content = {
      ...emptyBlog(),
      title: "Imported",
      slug: "imported",
      sections: [
        {
          ...createSection("blank"),
          columns: [
            {
              id: randomUUID(),
              blocks: [
                ...imported.blocks.filter(
                  (block: { id: string }) => block.id !== imported.titleBlockId,
                ),
                {
                  id: randomUUID(),
                  type: "html",
                  data: {
                    html: "<table><tr><td>Retain me</td></tr></table><script>bad()</script>",
                  },
                },
              ],
            },
          ],
        },
      ],
    };
    const saved = await request("", editor.id, { content, version: 0 });
    assert.equal(saved.status, 201);
    const post = await saved.json();
    assert.ok(post.warnings.length);
    const detail = await (await request("/" + post.id, editor.id)).json();
    assert.ok(!JSON.stringify(detail.draft).includes("<script"));
    assert.equal(
      (await request("/" + post.id + "/publish", publisher.id, { version: 0 }))
        .status,
      409,
    );
    const resolved = blogContent.parse(detail.draft);
    for (const section of resolved.sections)
      for (const column of section.columns)
        for (const block of column.blocks)
          if (block.type === "image")
            block.data.src = "/blog-media/pwa-featured";
    assert.equal(
      (
        await request(
          "/" + post.id,
          editor.id,
          { content: resolved, version: detail.version },
          "PUT",
        )
      ).status,
      200,
    );
    assert.equal(
      (await request("/" + post.id + "/publish", publisher.id, { version: 1 }))
        .status,
      200,
    );
    const live = await (
      await fetch(base.replace(/\/blog$/, "/public-blog") + "/imported")
    ).json();
    assert.ok(live.html.includes("<table>") && live.html.includes("Retain me"));
    assert.ok(!live.html.includes("<script"));
    assert.equal(countH1(live.html), 1);
    const invalid = await request("/import-preview", editor.id, {
      source: "x".repeat(100001),
      format: "html",
    });
    assert.equal(invalid.status, 400);
    assert.ok((await invalid.json()).validation.source);
  } finally {
    server.close();
    await once(server, "close");
    await resetTestDatabase();
    await db.$disconnect();
  }
});
