import sanitize from "sanitize-html";
import { parseDocument } from "htmlparser2";
import { safeTextLink } from "./blog-validation.ts";
import { blogMedia } from "./blog-media.ts";
import { AccessError } from "../../lib/errors.ts";
import { messages } from "../../lib/messages.ts";

export const approvedHtmlTags = [
  "p",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "div",
  "span",
  "section",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "caption",
  "colgroup",
  "col",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "a",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "code",
  "pre",
  "blockquote",
  "br",
  "hr",
  "figure",
  "figcaption",
  "img",
  "details",
  "summary",
  "sup",
  "sub",
  "mark",
];
export function checkHtmlComplexity(input: string) {
  const document = parseDocument(input),
    pending = document.children.map((node) => ({ node, depth: 0 }));
  let count = 0;
  while (pending.length) {
    const { node, depth } = pending.pop()!;
    if (++count > 5000 || depth > 40)
      throw new AccessError(messages.importLimit, 400, "HTML_LIMIT");
    if ("children" in node)
      pending.push(
        ...node.children.map((node) => ({ node, depth: depth + 1 })),
      );
  }
  return document;
}
export function sanitizeCustomHtml(input: string) {
  const document = checkHtmlComplexity(input);
  let removed = false;
  const pending = [...document.children];
  while (pending.length) {
    const node = pending.pop()!;
    if ("children" in node) pending.push(...node.children);
    if ("attribs" in node) {
      if (!approvedHtmlTags.includes(node.name)) removed = true;
      for (const key of Object.keys(node.attribs)) {
        if (
          !(
            {
              a: ["href", "rel"],
              img: ["src", "alt"],
              td: ["colspan", "rowspan"],
              th: ["colspan", "rowspan", "scope"],
              ol: ["start"],
              details: ["open"],
            } as Record<string, string[]>
          )[node.name]?.includes(key)
        )
          removed = true;
      }
    }
  }
  const html = sanitize(input, {
    allowedTags: approvedHtmlTags,
    allowedAttributes: {
      a: ["href", "rel"],
      img: ["src", "alt"],
      td: ["colspan", "rowspan"],
      th: ["colspan", "rowspan", "scope"],
      ol: ["start"],
      details: ["open"],
    },
    allowedSchemes: ["https", "mailto"],
    allowProtocolRelative: false,
    nonTextTags: [
      "script",
      "style",
      "textarea",
      "option",
      "iframe",
      "object",
      "embed",
      "template",
    ],
    transformTags: {
      h1: () => {
        removed = true;
        return { tagName: "h2", attribs: {} };
      },
      a: (_tag, attrs) => {
        const href =
          attrs.href && safeTextLink.safeParse(attrs.href).success
            ? attrs.href
            : undefined;
        if (attrs.href && !href) removed = true;
        return {
          tagName: "a",
          attribs: { ...(href ? { href } : {}), rel: "noopener noreferrer" },
        };
      },
      "*": (tag, attrs) => {
        const next = { ...attrs };
        for (const key of ["colspan", "rowspan", "start"])
          if (next[key] && !/^(?:[1-9]|1[0-9]|20)$/.test(next[key])) {
            delete next[key];
            removed = true;
          }
        if (
          next.scope &&
          !["row", "col", "rowgroup", "colgroup"].includes(next.scope)
        ) {
          delete next.scope;
          removed = true;
        }
        return { tagName: tag, attribs: next };
      },
    },
    exclusiveFilter: (frame) => {
      if (
        frame.tag === "img" &&
        !blogMedia.some((media) => media.src === frame.attribs.src)
      ) {
        removed = true;
        return true;
      }
      return false;
    },
  });
  return { html, removed, warnings: removed ? [messages.htmlSanitized] : [] };
}
