import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/lib/db";
import { resetTestDatabase, seedTestRoles, testUser } from "./data";
import {
  blogContent,
  flatBlocks,
} from "../src/features/blog-posts/blog-validation";
import {
  createSection,
  copySection,
  createBlock,
} from "../src/features/blog-posts/blog-builder";
import {
  designImpact,
  getDesign,
  publishDesign,
  saveDesign,
  previewBlog,
} from "../src/features/blog-posts/blog-designs";
import {
  saveBlogDraft,
  changeBlog,
  getBlog,
  publicBlog,
  createCategory,
} from "../src/features/blog-posts/service";
const raw = {
  title: "Article A",
  slug: "article-a",
  author: "TheFinch",
  excerpt: "",
  featuredImage: null,
  seoTitle: "",
  metaDescription: "",
  blocks: [{ type: "paragraph", data: { text: "Original article body" } }],
};
test("shared Blog designs require separate grants and publish only inherited public snapshots", async (t) => {
  await resetTestDatabase();
  await seedTestRoles();
  try {
    const editor = await testUser("CMS_EDITOR"),
      publisher = await testUser("CMS_PUBLISHER"),
      designer = await testUser("CMS_DESIGNER"),
      designPublisher = await testUser("CMS_DESIGN_PUBLISHER"),
      admin = await testUser("SUPER_ADMIN");
    const source = createSection("cta");
    let sharedId = "",
      a = "",
      b = "";
    await t.test(
      "ordinary CMS and admin grants cannot edit or publish shared designs",
      async () => {
        const payload = {
          name: "Shared CTA",
          version: 0,
          document: {
            schemaVersion: 1,
            kind: "SECTION",
            contentType: "BLOG",
            makeDefault: false,
            sections: [source],
          },
        };
        for (const user of [editor, publisher, admin])
          await assert.rejects(saveDesign(user.id, undefined, payload));
        sharedId = (await saveDesign(designer.id, undefined, payload)).id;
        const template = await getDesign(designer.id, "blog-default");
        template.draft.sections.push({
          ...copySection(source),
          shared: { designId: "missing-design", mode: "inherit" },
        });
        await assert.rejects(
          saveDesign(designer.id, undefined, {
            name: "Invalid reference",
            version: 0,
            document: template.draft,
          }),
          /design/i,
        );
        const impact = await designImpact(designer.id, sharedId);
        await assert.rejects(
          publishDesign(publisher.id, sharedId, {
            version: impact.version,
            impactToken: impact.impactToken,
          }),
        );
        await assert.rejects(
          publishDesign(designer.id, sharedId, {
            version: impact.version,
            impactToken: impact.impactToken,
          }),
        );
        await assert.rejects(
          saveBlogDraft(designer.id, undefined, { content: raw, version: 0 }),
        );
      },
    );
    await t.test(
      "two linked drafts follow shared changes; page publication cannot leak unpublished shared designs",
      async () => {
        const content = blogContent.parse(raw);
        const linked = {
          ...copySection(source),
          shared: { designId: sharedId, mode: "inherit" as const },
        };
        content.sections.push(linked);
        a = (await saveBlogDraft(editor.id, undefined, { content, version: 0 }))
          .id;
        b = (
          await saveBlogDraft(editor.id, undefined, {
            content: { ...content, title: "Article B", slug: "article-b" },
            version: 0,
          })
        ).id;
        await assert.rejects(
          changeBlog(publisher.id, a, "publish", { version: 0 }),
          /Publish the shared design/,
        );
        let impact = await designImpact(designPublisher.id, sharedId);
        assert.equal(impact.items.length, 2);
        await publishDesign(designPublisher.id, sharedId, {
          version: impact.version,
          impactToken: impact.impactToken,
        });
        await changeBlog(publisher.id, a, "publish", { version: 0 });
        await changeBlog(publisher.id, b, "publish", { version: 0 });
        const design = await getDesign(designer.id, sharedId);
        design.draft.sections[0].columns[0].blocks[0] = {
          ...design.draft.sections[0].columns[0].blocks[0],
          type: "button",
          data: {
            label: "Updated shared CTA",
            href: "/blog",
            tone: "primary",
            alignment: "center",
          },
        };
        await saveDesign(designer.id, sharedId, {
          name: design.name,
          document: design.draft,
          version: design.version,
        });
        for (const id of [a, b])
          assert.ok(
            JSON.stringify((await getBlog(editor.id, id)).draft).includes(
              "Updated shared CTA",
            ),
          );
        assert.ok(
          !JSON.stringify(await publicBlog("article-a")).includes(
            "Updated shared CTA",
          ),
        );
        let page = await getBlog(editor.id, a);
        await changeBlog(publisher.id, a, "publish", { version: page.version });
        assert.ok(
          !JSON.stringify(await publicBlog("article-a")).includes(
            "Updated shared CTA",
          ),
        );
        page = await getBlog(editor.id, a);
        await saveBlogDraft(editor.id, a, {
          content: { ...page.draft, title: "PRIVATE unpublished title" },
          version: page.version,
        });
        impact = await designImpact(designPublisher.id, sharedId);
        assert.equal(impact.items.filter((item) => item.changes).length, 2);
        await publishDesign(designPublisher.id, sharedId, {
          version: impact.version,
          impactToken: impact.impactToken,
        });
        assert.ok(
          JSON.stringify(await publicBlog("article-a")).includes(
            "Updated shared CTA",
          ),
        );
        assert.ok(
          JSON.stringify(await publicBlog("article-b")).includes(
            "Updated shared CTA",
          ),
        );
        assert.ok(
          !JSON.stringify(await publicBlog("article-a")).includes(
            "PRIVATE unpublished title",
          ),
        );
        assert.equal(
          (await getBlog(editor.id, a)).draft.title,
          "PRIVATE unpublished title",
        );
      },
    );
    await t.test(
      "independent FAQ copies stay independent, categories use edit permission and unknown IDs fail",
      async () => {
        const faq = createSection("faq");
        faq.columns[0].blocks[0] = {
          ...faq.columns[0].blocks[0],
          type: "faq",
          data: { question: "Original question", answer: "Original answer" },
        };
        const shared = (
          await saveDesign(designer.id, undefined, {
            name: "Shared FAQ",
            version: 0,
            document: {
              schemaVersion: 1,
              kind: "SECTION",
              contentType: "BLOG",
              makeDefault: false,
              sections: [faq],
            },
          })
        ).id;
        let page = await getBlog(editor.id, a);
        const copy = copySection(faq);
        delete copy.shared;
        page.draft.sections.push(copy);
        const category = await createCategory(editor.id, {
          name: "Design insights",
        });
        page.draft.categories = [category];
        await saveBlogDraft(editor.id, a, {
          content: page.draft,
          version: page.version,
        });
        const design = await getDesign(designer.id, shared);
        design.draft.sections[0].columns[0].blocks[0] = {
          ...design.draft.sections[0].columns[0].blocks[0],
          type: "faq",
          data: {
            question: "Changed source question",
            answer: "Changed source answer",
          },
        };
        await saveDesign(designer.id, shared, {
          name: design.name,
          document: design.draft,
          version: design.version,
        });
        page = await getBlog(editor.id, a);
        assert.ok(JSON.stringify(page.draft).includes("Original question"));
        assert.ok(
          !JSON.stringify(page.draft).includes("Changed source question"),
        );
        await assert.rejects(
          createCategory(publisher.id, { name: "Denied category" }),
        );
        await assert.rejects(
          saveBlogDraft(editor.id, a, {
            content: {
              ...page.draft,
              categories: [{ id: "unknown", name: "Fake", slug: "fake" }],
            },
            version: page.version,
          }),
          /category/i,
        );
        assert.equal(
          flatBlocks(page.draft).filter((block) => block.type === "faq").length,
          1,
        );
      },
    );
    await t.test(
      "page-level template overrides survive shared publication; private edits are never auto-published",
      async () => {
        let template = await getDesign(designer.id, "blog-default");
        const templateCTA = createSection("cta");
        templateCTA.id = "template-cta";
        template.draft.sections.push(templateCTA);
        await saveDesign(designer.id, template.id, {
          name: template.name,
          document: template.draft,
          version: template.version,
        });
        let impact = await designImpact(designPublisher.id, template.id);
        await publishDesign(designPublisher.id, template.id, {
          version: impact.version,
          impactToken: impact.impactToken,
        });
        let page = await getBlog(editor.id, a);
        const local = structuredClone(templateCTA);
        local.columns[0].blocks[0] = {
          ...local.columns[0].blocks[0],
          type: "button",
          data: {
            label: "Only Article A",
            href: "/blog",
            tone: "outline",
            alignment: "left",
          },
        };
        page.draft.templateOverrides = [
          { sectionId: local.id, section: local },
        ];
        const extra = createSection("blank");
        extra.columns[0].blocks = [
          {
            ...createBlock("paragraph"),
            type: "paragraph",
            data: { text: "Page A only section" },
          },
        ];
        page.draft.sections.push(extra);
        await saveBlogDraft(editor.id, a, {
          content: page.draft,
          version: page.version,
        });
        page = await getBlog(editor.id, a);
        await changeBlog(publisher.id, a, "publish", { version: page.version });
        assert.ok(
          JSON.stringify(await publicBlog("article-a")).includes(
            "Only Article A",
          ),
        );
        assert.ok(
          !JSON.stringify(await publicBlog("article-b")).includes(
            "Only Article A",
          ),
        );
        page = await getBlog(editor.id, a);
        await saveBlogDraft(editor.id, a, {
          content: { ...page.draft, excerpt: "PRIVATE excerpt" },
          version: page.version,
        });
        template = await getDesign(designer.id, "blog-default");
        template.draft.sections[0].background = "brand";
        const last = template.draft.sections.at(-1)!;
        last.columns[0].blocks[0] = {
          ...last.columns[0].blocks[0],
          type: "button",
          data: {
            label: "Shared template CTA update",
            href: "/blog",
            tone: "primary",
            alignment: "right",
          },
        };
        await saveDesign(designer.id, template.id, {
          name: template.name,
          document: template.draft,
          version: template.version,
        });
        impact = await designImpact(designPublisher.id, template.id);
        assert.equal(impact.items.filter((item) => item.changes).length, 2);
        const stale = structuredClone(impact);
        page = await getBlog(editor.id, b);
        await saveBlogDraft(editor.id, b, {
          content: page.draft,
          version: page.version,
        });
        await assert.rejects(
          publishDesign(designPublisher.id, template.id, {
            version: stale.version,
            impactToken: stale.impactToken,
          }),
          /Review the impact/i,
        );
        impact = await designImpact(designPublisher.id, template.id);
        await publishDesign(designPublisher.id, template.id, {
          version: impact.version,
          impactToken: impact.impactToken,
        });
        const liveA = JSON.stringify(await publicBlog("article-a")),
          liveB = JSON.stringify(await publicBlog("article-b"));
        assert.ok(
          liveA.includes("Only Article A") &&
            liveA.includes("Page A only section"),
        );
        assert.ok(!liveA.includes("PRIVATE excerpt"));
        assert.ok(liveB.includes("Shared template CTA update"));
        assert.equal(
          (await getBlog(editor.id, a)).draft.excerpt,
          "PRIVATE excerpt",
        );
        assert.equal(
          await db.cmsDesign.count({ where: { defaultFor: "BLOG" } }),
          1,
        );
      },
    );
    await t.test(
      "role revocation and suspension deny shared design writes immediately",
      async () => {
        const design = await getDesign(designer.id, sharedId);
        await db.rolePermission.delete({
          where: {
            roleKey_permissionKey: {
              roleKey: "CMS_DESIGNER",
              permissionKey: "cms.blog.design.edit",
            },
          },
        });
        await assert.rejects(
          saveDesign(designer.id, sharedId, {
            name: design.name,
            document: design.draft,
            version: design.version,
          }),
        );
        await db.user.update({
          where: { id: designPublisher.id },
          data: { status: "SUSPENDED" },
        });
        const impact = await designImpact(editor.id, sharedId);
        await assert.rejects(
          publishDesign(designPublisher.id, sharedId, {
            version: impact.version,
            impactToken: impact.impactToken,
          }),
        );
        const preview = await previewBlog(editor.id, {
          content: (await getBlog(editor.id, a)).draft,
        });
        assert.ok(preview.html.includes("PRIVATE excerpt"));
      },
    );
  } finally {
    await resetTestDatabase();
    await db.$disconnect();
  }
});
