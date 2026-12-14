import { z } from "zod";
import { parseDocument } from "htmlparser2";
import { db } from "../../lib/db.ts";
import { requirePermission } from "../../lib/access.ts";
import { enforceRateLimit } from "../../lib/rate-limit.ts";
import { AccessError } from "../../lib/errors.ts";
import { messages as m } from "../../lib/messages.ts";
import { sanitizeCustomHtml, checkHtmlComplexity } from "./blog-html.ts";
import { blogMedia } from "./blog-media.ts";
import { createBlock, createSection } from "./blog-builder.ts";
import { inline, renderSection } from "./blog-render.ts";
import {
  blogBlock,
  blogImportInput,
  safeLink,
  type BlogBlock,
  type BlogSection,
} from "./blog-validation.ts";

type Node = ReturnType<typeof parseDocument>["children"][number];
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
const text = (node: Node): string =>
  "children" in node
    ? node.children.map(text).join("")
    : "data" in node && node.type === "text"
      ? node.data
      : "";
const outer = (node: Node): string =>
  "attribs" in node
    ? `<${node.name}${Object.entries(node.attribs)
        .map(([key, value]) => ` ${key}="${escape(value)}"`)
        .join("")}>${node.children.map(outer).join("")}</${node.name}>`
    : escape(text(node));
const inner = (node: Node) =>
  "children" in node ? node.children.map(outer).join("") : escape(text(node));
const elements = (nodes: Node[]): Node[] =>
  nodes.flatMap((node) => [
    node,
    ...("children" in node ? elements(node.children) : []),
  ]);
export type ImportResult = {
  blocks: BlogBlock[];
  suggestedTitle: string;
  titleBlockId: string | null;
  html: string;
  htmlWithoutTitle: string;
  fallbackHtml: string;
  fallbackWithoutTitle: string;
  issues: { code: string; message: string; source?: string }[];
  summary: Record<string, number>;
};
export const importInput = blogImportInput;
export function convertArticle(
  raw: unknown,
  options?: {
    resolveLocalImage?: (source: string) => string | undefined;
    preserveEmptyAlt?: boolean;
  },
): ImportResult {
  const input = importInput.parse(raw),
    html =
      input.format === "text"
        ? input.source
            .split(/\n\s*\n/)
            .map((part) => `<p>${escape(part).replaceAll("\n", "<br>")}</p>`)
            .join("")
        : input.source;
  const document = checkHtmlComplexity(html),
    all = elements(document.children);
  const top = document.children.filter(
    (node) => "attribs" in node || (node.type === "text" && node.data.trim()),
  );
  const only = top.length === 1 ? top[0] : undefined;
  const wrapper =
    only && "name" in only && ["article", "body"].includes(only.name)
      ? only
      : only && "name" in only && only.name === "html" && "children" in only
        ? only.children.find((node) => "name" in node && node.name === "body")
        : undefined;
  const roots =
    wrapper && "children" in wrapper ? wrapper.children : document.children;
  const firstH1 = elements(roots).find(
      (node) => "attribs" in node && node.name === "h1",
    ),
    documentTitle = all.find(
      (node) => "attribs" in node && node.name === "title",
    );
  const suggestedTitle = text(firstH1 ?? documentTitle ?? document)
    .trim()
    .slice(0, firstH1 || documentTitle ? 200 : 0);
  const blocks: BlogBlock[] = [],
    issues: ImportResult["issues"] = [],
    summary: Record<string, number> = {};
  let titleBlockId: string | null = null;
  const flag = (code: string, message: string, source?: string) => {
    if (issues.length < 100)
      issues.push({ code, message, ...(source ? { source } : {}) });
  };
  const add = (block: BlogBlock) => {
    if (!blogBlock.safeParse(block).success)
      throw new AccessError(m.importBlockLimit, 400, "IMPORT_BLOCK_LIMIT", {
        source: [m.importBlockLimit],
      });
    blocks.push(block);
    summary[block.type] = (summary[block.type] ?? 0) + 1;
    if (blocks.length > 300)
      throw new AccessError(m.contentInvalid, 400, "IMPORT_BLOCK_LIMIT");
  };
  const image = (node: Node, caption = "", href = "") => {
    if (!("attribs" in node)) return;
    const original = node.attribs.src ?? "";
    let path = "",
      description = "Unresolved image";
    try {
      const url = new URL(original, "https://thefinch.design");
      description = url.hostname + url.pathname;
      path = decodeURIComponent(url.pathname);
      if (!["thefinch.design", "www.thefinch.design"].includes(url.hostname))
        path = "";
    } catch {}
    const media = blogMedia.find(
      (item) =>
        original === item.src ||
        path === item.wordpressPath ||
        path.replace(/-\d+x\d+(?=\.[a-z]+$)/i, "") === item.wordpressPath,
    );
    const mapped = options?.resolveLocalImage?.(original);
    if (
      mapped &&
      !/^\/blog-media\/upload-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
        mapped,
      )
    )
      throw new Error("Invalid mapped local image");
    const src = mapped ?? media?.src ?? "";
    const alt = (node.attribs.alt ?? "").trim().slice(0, 300);
    if (!src || !alt)
      flag("IMAGE_REVIEW", m.importImage, description.slice(0, 500));
    const validHref = href && safeLink.safeParse(href).success ? href : "";
    if (href && !validHref) flag("LINK_REVIEW", m.importLayout, "image link");
    add({
      id: crypto.randomUUID(),
      type: "image",
      data: {
        src,
        alt:
          alt ||
          (options?.preserveEmptyAlt
            ? ""
            : "Imported image — description needs review"),
        caption: caption.slice(0, 500),
        ...(validHref ? { href: validHref } : {}),
        ...(!src ? { unresolvedSource: description.slice(0, 1000) } : {}),
      },
    });
  };
  const visit = (node: Node) => {
    if (!("attribs" in node)) {
      if (node.type === "text" && node.data.trim())
        add({
          ...createBlock("paragraph"),
          type: "paragraph",
          data: { text: inline(escape(node.data)) },
        });
      return;
    }
    const tag = node.name;
    if (
      [
        "script",
        "style",
        "iframe",
        "object",
        "embed",
        "form",
        "input",
        "button",
        "head",
        "title",
        "nav",
        "footer",
        "template",
      ].includes(tag)
    ) {
      flag("REMOVED", m.htmlSanitized, tag);
      return;
    }
    if (tag === "table") {
      const rows = elements(node.children).filter(
          (item) => "name" in item && item.name === "tr",
        ),
        nested = elements(node.children).some(
          (item) => "name" in item && item.name === "table",
        ),
        cells = rows.map((row) =>
          "children" in row
            ? row.children.filter(
                (cell) => "name" in cell && ["th", "td"].includes(cell.name),
              )
            : [],
        ),
        width = cells[0]?.length ?? 0,
        span = elements(node.children).some(
          (item) =>
            "attribs" in item &&
            ("colspan" in item.attribs || "rowspan" in item.attribs),
        );
      if (
        !nested &&
        !span &&
        rows.length > 0 &&
        rows.length <= 30 &&
        width > 0 &&
        width <= 12 &&
        cells.every((row) => row.length === width)
      ) {
        const values = cells.map((row) =>
          row.map((cell) => inline(inner(cell))),
        );
        add({
          id: crypto.randomUUID(),
          type: "table",
          data: {
            rows: values,
            withHeadings: !!cells[0].some(
              (cell) => "name" in cell && cell.name === "th",
            ),
          },
        });
        return;
      }
      const safe = sanitizeCustomHtml(outer(node));
      if (safe.html.trim())
        add({
          id: crypto.randomUUID(),
          type: "html",
          data: { html: safe.html },
        });
      flag("TABLE_HTML", m.importTable);
      return;
    }
    if (tag === "pre" || tag === "dl") {
      const safe = sanitizeCustomHtml(outer(node));
      if (safe.html.trim())
        add({
          id: crypto.randomUUID(),
          type: "html",
          data: { html: safe.html },
        });
      if (safe.removed) flag("SANITIZED", m.htmlSanitized);
      return;
    }
    if (/^h[1-6]$/.test(tag)) {
      if (!text(node).trim()) return;
      const block: BlogBlock = {
        id: crypto.randomUUID(),
        type: "header",
        data: { text: inline(inner(node)), level: Math.max(2, Number(tag[1])) },
      };
      add(block);
      if (node === firstH1) {
        titleBlockId = block.id;
        flag("TITLE", m.importHeading);
      }
      return;
    }
    if (tag === "img") {
      image(node);
      return;
    }
    if (tag === "figure") {
      const descendants = elements(node.children),
        images = descendants.filter(
          (item) => "name" in item && item.name === "img",
        ),
        img = images[0];
      if (images.length > 1) {
        flag("LAYOUT_REVIEW", m.importLayout, "gallery");
        node.children.forEach(visit);
        return;
      }
      if (img) {
        const link = descendants.find(
          (item) =>
            "name" in item &&
            item.name === "a" &&
            "children" in item &&
            elements(item.children).includes(img),
        );
        image(
          img,
          text(
            descendants.find(
              (item) => "name" in item && item.name === "figcaption",
            ) ?? node,
          ).slice(0, 500),
          link && "attribs" in link ? (link.attribs.href ?? "") : "",
        );
        return;
      }
    }
    if (
      tag === "a" &&
      elements(node.children).some(
        (item) => "name" in item && item.name === "img",
      )
    ) {
      flag("LAYOUT_REVIEW", m.importLayout, "linked image");
      node.children.forEach((child) => {
        if ("name" in child && child.name === "img")
          image(child, "", node.attribs.href ?? "");
        else visit(child);
      });
      return;
    }
    if (tag === "ul" || tag === "ol") {
      const items: string[] = [],
        depth: number[] = [];
      const collect = (list: Node, level: number) => {
        if (!("children" in list)) return;
        for (const item of list.children) {
          if (!("name" in item) || item.name !== "li" || !("children" in item))
            continue;
          const nested = item.children.filter(
              (child) => "name" in child && ["ul", "ol"].includes(child.name),
            ),
            content = item.children
              .filter(
                (child) =>
                  !("name" in child) || !["ul", "ol"].includes(child.name),
              )
              .map(outer)
              .join(""),
            hasText = content.replace(/<[^>]*>/g, "").trim().length > 0;
          if (hasText) {
            items.push(inline(content));
            depth.push(Math.min(level, 5));
          }
          nested.forEach((child) => collect(child, level + (hasText ? 1 : 0)));
        }
      };
      collect(node, 0);
      if (items.length > 30 || depth.some((value) => value > 5)) {
        const safe = sanitizeCustomHtml(outer(node));
        add({
          id: crypto.randomUUID(),
          type: "html",
          data: { html: safe.html },
        });
        flag("LIST_REVIEW", m.importLayout, "nested list depth");
        return;
      }
      if (items.length)
        add({
          id: crypto.randomUUID(),
          type: "list",
          data: {
            items,
            style: tag === "ol" ? "ordered" : "unordered",
            ...(depth.some((value) => value > 0) ? { depth } : {}),
          },
        });
      return;
    }
    if (tag === "blockquote") {
      if (text(node).trim())
        add({
          id: crypto.randomUUID(),
          type: "quote",
          data: { text: inline(inner(node)), caption: "" },
        });
      return;
    }
    if (tag === "hr") {
      add(createBlock("divider"));
      return;
    }
    if (tag === "p") {
      if (
        elements(node.children).some(
          (item) => "name" in item && item.name === "img",
        )
      ) {
        flag("LAYOUT_REVIEW", m.importLayout, "inline image");
        node.children.forEach(visit);
        return;
      }
      if (text(node).trim())
        add({
          id: crypto.randomUUID(),
          type: "paragraph",
          data: { text: inline(inner(node)) },
        });
      return;
    }
    if (
      ["div", "section", "main", "article", "header", "figure"].includes(tag)
    ) {
      if (
        node.attribs.style ||
        /columns|grid|elementor|layout/i.test(node.attribs.class ?? "")
      )
        flag("LAYOUT_REVIEW", m.importLayout, tag);
      node.children.forEach(visit);
      return;
    }
    if (text(node).trim()) {
      const safe = sanitizeCustomHtml(outer(node));
      if (safe.html.trim())
        add({
          id: crypto.randomUUID(),
          type: "html",
          data: { html: safe.html },
        });
      if (safe.removed) flag("SANITIZED", m.htmlSanitized);
    }
  };
  roots.forEach(visit);
  if (!blocks.length) throw new AccessError(m.importEmpty, 400, "IMPORT_EMPTY");
  const safe = sanitizeCustomHtml(roots.map(outer).join(""));
  if (safe.removed) flag("SANITIZED", m.htmlSanitized);
  const withoutTitle = (node: Node): string =>
    node === firstH1
      ? ""
      : "attribs" in node
        ? `<${node.name}${Object.entries(node.attribs)
            .map(([key, value]) => ` ${key}="${escape(value)}"`)
            .join(
              "",
            )}>${node.children.map(withoutTitle).join("")}</${node.name}>`
        : escape(text(node));
  const section = {
    ...createSection("blank"),
    columns: [{ id: crypto.randomUUID(), blocks }],
  };
  const withoutTitleSection = {
    ...section,
    columns: [
      {
        ...section.columns[0],
        blocks: blocks.filter((block) => block.id !== titleBlockId),
      },
    ],
  };
  return {
    blocks,
    suggestedTitle,
    titleBlockId,
    html: renderSection(section),
    htmlWithoutTitle: renderSection(withoutTitleSection),
    fallbackHtml: safe.html,
    fallbackWithoutTitle: sanitizeCustomHtml(roots.map(withoutTitle).join(""))
      .html,
    issues,
    summary,
  };
}
export async function previewHtml(userId: string, raw: unknown) {
  await requirePermission(db, userId, "cms.blog.read");
  await enforceRateLimit(db, `html-preview:${userId}`, 120);
  const input = z
    .object({ html: z.string().max(60000, m.htmlLimit) })
    .strict()
    .parse(raw);
  return sanitizeCustomHtml(input.html);
}
export async function previewImport(userId: string, raw: unknown) {
  await requirePermission(db, userId, "cms.blog.edit");
  await enforceRateLimit(db, `blog-import:${userId}`, 30);
  return convertArticle(raw);
}
export function htmlWarnings(sections: BlogSection[]) {
  return sections.some((section) =>
    section.columns.some((column) =>
      column.blocks.some(
        (block) =>
          block.type === "html" && sanitizeCustomHtml(block.data.html).removed,
      ),
    ),
  )
    ? [m.htmlSanitized]
    : [];
}
export function assertResolvedImages(sections: BlogSection[]) {
  if (
    sections.some((section) =>
      section.columns.some((column) =>
        column.blocks.some(
          (block) => block.type === "image" && !block.data.src,
        ),
      ),
    )
  )
    throw new AccessError(m.imageUnresolved, 409, "UNRESOLVED_IMAGES");
}
