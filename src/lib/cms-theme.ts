import { z } from "zod";
import {
  blogSection,
  blogSidebar,
  type BlogContent,
  type BlogSection,
} from "../features/blog-posts/blog-validation.ts";
import { messages } from "./messages.ts";

export const designDocument = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.enum(["TEMPLATE", "SECTION"]),
    contentType: z.enum([
      "BLOG",
      "PAGE",
      "SERVICE",
      "CASE_STUDY",
      "HEADER",
      "FOOTER",
    ]),
    sections: z.array(blogSection).min(1).max(40),
    sidebar: blogSidebar.optional(),
    makeDefault: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, context) => {
    const ids = new Set<string>();
    let contentBindings = 0;
    let blockCount = 0;
    for (const section of value.sections) {
      for (const current of [
        section.id,
        ...section.columns.flatMap((column) => [
          column.id,
          ...column.blocks.map((block) => block.id),
        ]),
      ]) {
        if (ids.has(current))
          context.addIssue({
            code: "custom",
            path: ["sections"],
            message: messages.sectionInvalid,
          });
        ids.add(current);
        if (
          current.length >
          (value.kind === "SECTION" || current === section.id ? 64 : 192)
        )
          context.addIssue({
            code: "custom",
            path: ["sections"],
            message: messages.sectionInvalid,
          });
      }
      contentBindings += section.columns
        .flatMap((column) => column.blocks)
        .filter(
          (block) => block.type === "binding" && block.data.field === "content",
        ).length;
      blockCount += section.columns.reduce(
        (sum, column) => sum + column.blocks.length,
        0,
      );
    }
    if (
      value.kind === "SECTION" &&
      (value.sections.length !== 1 ||
        value.sections.some((section) => section.shared) ||
        contentBindings)
    )
      context.addIssue({
        code: "custom",
        path: ["sections"],
        message: messages.sectionInvalid,
      });
    if (blockCount > 150)
      context.addIssue({
        code: "custom",
        path: ["sections"],
        message: messages.contentInvalid,
      });
    if (
      value.kind === "TEMPLATE" &&
      !["HEADER", "FOOTER"].includes(value.contentType) &&
      contentBindings !== 1
    )
      context.addIssue({
        code: "custom",
        path: ["sections"],
        message: messages.templateContentRequired,
      });
    if (["HEADER", "FOOTER"].includes(value.contentType) && contentBindings)
      context.addIssue({
        code: "custom",
        path: ["sections"],
        message: messages.sectionInvalid,
      });
  });
export type DesignDocument = z.infer<typeof designDocument>;
export function defaultBlogTemplate(): DesignDocument {
  const section = (
    id: string,
    fields: ("title" | "featuredImage" | "author" | "content")[],
  ): BlogSection => ({
    id,
    type: "section",
    layout: "blank",
    width: "article",
    spacing: "comfortable",
    background: "plain",
    anchor: "",
    hidden: false,
    columns: [
      {
        id: `${id}-column`,
        blocks: fields.map((field) => ({
          id: `${id}-${field}`,
          type: "binding",
          data: { field },
        })),
      },
    ],
  });
  return {
    schemaVersion: 1,
    kind: "TEMPLATE",
    contentType: "BLOG",
    makeDefault: true,
    sections: [
      section("post-heading", ["title", "author", "featuredImage"]),
      section("post-article", ["content"]),
    ],
  };
}
export function materializeShared(
  instance: BlogSection,
  source: BlogSection,
): BlogSection {
  if (instance.shared?.mode !== "inherit") return structuredClone(instance);
  return {
    ...structuredClone(source),
    id: instance.id,
    hidden: instance.hidden || source.hidden,
    shared: instance.shared,
    columns: source.columns.map((column) => ({
      id: `${instance.id}__${column.id}`,
      blocks: column.blocks.map((block) => ({
        ...structuredClone(block),
        id: `${instance.id}__${block.id}`,
      })),
    })),
  };
}
// Page overrides are kept separately; newly introduced template sections still inherit.
export function applyTemplate(
  content: BlogContent,
  template: DesignDocument,
): BlogSection[] {
  const overrides = new Map(
    content.templateOverrides.map((override) => [override.sectionId, override]),
  );
  const sections = template.sections.map((section) => {
    const override = overrides.get(section.id);
    return {
      ...structuredClone(override?.section ?? section),
      ...(override?.hidden !== undefined ? { hidden: override.hidden } : {}),
    };
  });
  for (const override of content.templateOverrides)
    if (
      override.section &&
      !sections.some((section) => section.id === override.sectionId)
    )
      sections.push(structuredClone(override.section));
  const order = [
    ...new Set([
      ...content.templateOrder,
      ...sections.map((section) => section.id),
    ]),
  ];
  return order.flatMap((id) => {
    const section = sections.find((section) => section.id === id);
    return section ? [section] : [];
  });
}
