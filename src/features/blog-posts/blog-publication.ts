import { z } from "zod";
import {
  versionedBlogContent,
  type BlogBlock,
  type BlogSection,
  type BlogSidebar,
} from "./blog-validation.ts";
import { messages as m } from "../../lib/messages.ts";
import { designDocument } from "../../lib/cms-theme.ts";
const present = (value: string) =>
  !!value
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .trim();
export function publishingSectionIssues(
  sections: BlogSection[],
  context: z.RefinementCtx,
  prefix: (string | number)[] = ["sections"],
) {
  sections.forEach((section, s) => {
    if (section.hidden) return;
    section.columns.forEach((column, c) =>
      column.blocks.forEach((block, b) => {
        if (block.hidden) return;
        const path = [...prefix, s, "columns", c, "blocks", b, "data"];
        const required = (value: string, key: string, message: string) => {
          if (!present(value))
            context.addIssue({ code: "custom", path: [...path, key], message });
        };
        if ("text" in block.data && block.type !== "paragraph")
          required(block.data.text, "text", m.textRequired);
        if (block.type === "list")
          block.data.items.forEach((value, index) => {
            if (!present(value))
              context.addIssue({
                code: "custom",
                path: [...path, "items", index],
                message: m.textRequired,
              });
          });
        if (block.type === "checklist")
          block.data.items.forEach((value, index) => {
            if (!present(value.text))
              context.addIssue({
                code: "custom",
                path: [...path, "items", index, "text"],
                message: m.textRequired,
              });
          });
        if (block.type === "faq") {
          required(block.data.question, "question", m.textRequired);
          required(block.data.answer, "answer", m.textRequired);
        }
        if (block.type === "image") {
          required(block.data.alt, "alt", m.imageAlt);
          required(block.data.src, "src", m.imageInvalid);
        }
        if (block.type === "button") {
          required(block.data.label, "label", m.textRequired);
          if (!block.data.href)
            context.addIssue({
              code: "custom",
              path: [...path, "href"],
              message: m.urlInvalid,
            });
        }
        if (block.type === "html" && !block.data.html.trim())
          context.addIssue({
            code: "custom",
            path: [...path, "html"],
            message: m.htmlRequired,
          });
      }),
    );
  });
}
const meaningful = (block: BlogBlock) =>
  !block.hidden &&
  (block.type === "image" ||
    block.type === "table" ||
    (block.type === "html" && !!block.data.html.trim()) ||
    ("text" in block.data && present(block.data.text)) ||
    (block.type === "list" && block.data.items.some(present)) ||
    (block.type === "checklist" &&
      block.data.items.some((item) => present(item.text))) ||
    (block.type === "faq" && present(block.data.answer)) ||
    (block.type === "button" && present(block.data.label)));
function sidebarIssues(
  sidebar: BlogSidebar | undefined,
  context: z.RefinementCtx,
  path: string[],
) {
  if (!sidebar?.visible) return;
  if (sidebar.social.visible)
    sidebar.social.links.forEach((link, index) => {
      if (!link.label.trim())
        context.addIssue({
          code: "custom",
          path: [...path, "social", "links", index, "label"],
          message: m.textRequired,
        });
      if (!link.url)
        context.addIssue({
          code: "custom",
          path: [...path, "social", "links", index, "url"],
          message: m.urlInvalid,
        });
    });
  if (sidebar.cta.visible) {
    for (const key of ["title", "buttonLabel"] as const)
      if (!sidebar.cta[key].trim())
        context.addIssue({
          code: "custom",
          path: [...path, "cta", key],
          message: m.textRequired,
        });
    if (!sidebar.cta.buttonUrl)
      context.addIssue({
        code: "custom",
        path: [...path, "cta", "buttonUrl"],
        message: m.urlInvalid,
      });
  }
}
export const publishBlogContent = versionedBlogContent.superRefine(
  (content, context) => {
    sidebarIssues(content.sidebarOverride ?? content.theme?.sidebar, context, [
      "sidebarOverride",
    ]);
    if (!content.title.trim())
      context.addIssue({
        code: "custom",
        path: ["title"],
        message: m.titleRequired,
      });
    if (!content.slug)
      context.addIssue({
        code: "custom",
        path: ["slug"],
        message: m.slugInvalid,
      });
    if (!content.author.trim())
      context.addIssue({
        code: "custom",
        path: ["author"],
        message: m.authorRequired,
      });
    if (content.featuredImage && !content.featuredImage.alt.trim())
      context.addIssue({
        code: "custom",
        path: ["featuredImage", "alt"],
        message: m.imageAlt,
      });
    if (
      !content.sections.some(
        (section) =>
          !section.hidden &&
          section.columns.some((column) => column.blocks.some(meaningful)),
      )
    )
      context.addIssue({
        code: "custom",
        path: ["sections"],
        message: m.emptyContent,
      });
    publishingSectionIssues(content.sections, context);
    if (content.theme)
      publishingSectionIssues(content.theme.sections, context, [
        "theme",
        "sections",
      ]);
  },
);
export const publishDesignDocument = designDocument.superRefine(
  (document, context) => {
    publishingSectionIssues(document.sections, context);
    sidebarIssues(document.sidebar, context, ["sidebar"]);
  },
);
