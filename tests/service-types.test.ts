import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { db } from "../src/lib/db";
import { seedTestRoles, testUser } from "./data";
import {
  saveServiceType,
  deleteServiceTypes,
} from "../src/features/services/service-types";
import { listServiceTypes } from "../src/features/services/service";

test("Service Types enforce grants, validate hierarchy, and report published assignments", async () => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(
    ["localhost", "127.0.0.1"].includes(url.hostname) &&
      url.pathname.endsWith("_test"),
  );
  await seedTestRoles();
  const editor = await testUser("CMS_EDITOR"),
    viewer = await testUser("SALESPERSON");
  const token = randomUUID().slice(0, 8);
  let parent = "",
    child = "",
    draftId = "",
    publishedId = "";
  const value = {
    name: "Type " + token,
    slug: "test-" + token,
    description: "<p>Original</p>",
    parentId: null,
    frontImage: null,
    backImage: null,
    subtitle: null,
  };
  try {
    await assert.rejects(saveServiceType(viewer.id, undefined, value));
    parent = (await saveServiceType(editor.id, undefined, value)).id;
    child = (
      await saveServiceType(editor.id, undefined, {
        ...value,
        name: "Child",
        slug: "child-" + token,
        parentId: parent,
      })
    ).id;
    await assert.rejects(
      saveServiceType(editor.id, parent, { ...value, parentId: child }),
      /Check|validation/i,
    );
    await saveServiceType(editor.id, parent, {
      ...value,
      name: "Updated type",
      description: "<p>Updated</p><script>alert(1)</script>",
      seo: {
        focusKeyphrase: "design",
        seoTitle: "A title",
        metaDescription: "A description",
        openGraphTitle: "Shared title",
        openGraphDescription: "Shared description",
        openGraphImage: "https://example.com/image.png",
        twitterTitle: "X title",
        twitterDescription: "X description",
        twitterImage: "",
      },
    });
    const draft = await db.servicePage.create({
      data: {
        title: "Draft",
        slug: "draft-" + token,
        draft: {},
        createdById: editor.id,
      },
    });
    draftId = draft.id;
    const published = await db.servicePage.create({
      data: {
        title: "Published",
        slug: "published-" + token,
        draft: {},
        createdById: editor.id,
        publishedRevisionId: "revision-" + token,
      },
    });
    publishedId = published.id;
    await db.serviceTypeAssignment.createMany({
      data: [
        { serviceId: draftId, serviceTypeId: parent },
        { serviceId: publishedId, serviceTypeId: parent },
      ],
    });
    const saved = (await listServiceTypes(editor.id)).items.find(
      (row) => row.id === parent,
    );
    assert.equal(saved?.name, "Updated type");
    assert.ok(!saved?.description.includes("<script"));
    assert.equal(saved?._count.services, 1);
    assert.deepEqual(saved?.seo, {
      focusKeyphrase: "design",
      seoTitle: "A title",
      metaDescription: "A description",
      openGraphTitle: "Shared title",
      openGraphDescription: "Shared description",
      openGraphImage: "https://example.com/image.png",
      twitterTitle: "X title",
      twitterDescription: "X description",
      twitterImage: "",
    });
    await assert.rejects(
      saveServiceType(editor.id, parent, {
        ...value,
        seo: {
          focusKeyphrase: "",
          seoTitle: "",
          metaDescription: "",
          openGraphImage: "javascript:alert(1)",
        },
      }),
    );
    await assert.rejects(deleteServiceTypes(viewer.id, { ids: [child] }));
    await assert.rejects(
      deleteServiceTypes(editor.id, { ids: [parent, child] }),
    );
    assert.ok(await db.serviceType.findUnique({ where: { id: child } }));
    assert.equal(
      (await deleteServiceTypes(editor.id, { ids: [child] })).deleted,
      1,
    );
    child = "";
    await assert.rejects(
      saveServiceType(editor.id, child, {
        ...value,
        slug: "child-" + token,
        frontImage: "javascript:alert(1)",
      }),
    );
  } finally {
    await db.serviceTypeAssignment.deleteMany({
      where: { serviceId: { in: [draftId, publishedId].filter(Boolean) } },
    });
    await db.servicePage.deleteMany({
      where: { id: { in: [draftId, publishedId].filter(Boolean) } },
    });
    if (child) await db.serviceType.delete({ where: { id: child } });
    if (parent) await db.serviceType.delete({ where: { id: parent } });
    await db.auditEvent.deleteMany({
      where: { actor: { in: [editor.id, viewer.id] } },
    });
    await db.roleAssignment.deleteMany({
      where: { userId: { in: [editor.id, viewer.id] } },
    });
    await db.user.deleteMany({ where: { id: { in: [editor.id, viewer.id] } } });
    await db.$disconnect();
  }
});
