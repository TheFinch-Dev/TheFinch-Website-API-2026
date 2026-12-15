import sanitize from "sanitize-html";
import { messages } from "../../lib/messages.ts";
import {
  blogContent,
  safeLink,
  safeTextLink,
  type BlogBlock,
  type BlogContent,
  type BlogSection,
} from "./blog-validation.ts";
import { applyTemplate, defaultBlogTemplate } from "../../lib/cms-theme.ts";
import { sanitizeCustomHtml } from "./blog-html.ts";
import { textOnColor, calloutPalette } from "./blog-color.ts";
import { typographyCss } from "./blog-typography.ts";

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
export function isEmptyParagraphText(value: string) {
  return !inline(value)
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:nbsp|#160|#x0*a0);/gi, " ")
    .replace(/[\s\u200b\ufeff]/g, "");
}
export function headingAnchor(value: string) {
  return (
    inline(value)
      .replace(/<[^>]+>/g, "")
      .replace(/&(?:amp|nbsp);/g, (value) => (value === "&nbsp;" ? " " : "-"))
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 160) || "heading"
  );
}
export function headingEntries(content: BlogContent) {
  const used = new Set<string>();
  return content.sections
    .filter((section) => !section.hidden)
    .flatMap((section) =>
      section.columns.flatMap((column) =>
        column.blocks
          .filter(
            (block): block is Extract<BlogBlock, { type: "header" }> =>
              block.type === "header" && !block.hidden,
          )
          .map((block) => {
            const label = block.data.text.replace(/<[^>]+>/g, "").trim();
            const base = headingAnchor(label);
            let anchor = base,
              suffix = 2;
            while (used.has(anchor)) anchor = `${base}-${suffix++}`;
            used.add(anchor);
            return { id: block.id, anchor, label: label || "Heading" };
          }),
      ),
    );
}
const typographyAttribute = (data: unknown) => {
  if (!data || typeof data !== "object" || !("typography" in data)) return "";
  const value = (
      data as { typography?: import("./blog-validation.ts").BlogTypography }
    ).typography,
    style = typographyCss(value);
  return style ? ` style="${escape(style)}"` : "";
};
export function inline(value: string) {
  return sanitize(value, {
    allowedTags: [
      "b",
      "strong",
      "i",
      "em",
      "u",
      "s",
      "strike",
      "span",
      "a",
      "br",
      "code",
    ],
    allowedAttributes: { a: ["href", "rel"], span: ["style"] },
    allowedStyles: { span: { color: [/^#[a-f0-9]{6}$/i] } },
    allowedSchemes: ["https", "mailto"],
    allowProtocolRelative: false,
    transformTags: {
      span: (_tag, attrs) => {
        const match =
          /(?:^|;)\s*color:\s*(#[a-f0-9]{6}|rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\))\s*(?:;|$)/i.exec(
            attrs.style ?? "",
          );
        const color = match
          ? match[1].startsWith("#")
            ? match[1]
            : [match[2], match[3], match[4]].every((n) => Number(n) <= 255)
              ? "#" +
                [match[2], match[3], match[4]]
                  .map((n) => Number(n).toString(16).padStart(2, "0"))
                  .join("")
              : ""
          : "";
        return {
          tagName: "span",
          attribs: (color ? { style: "color:" + color } : {}) as Record<
            string,
            string
          >,
        };
      },
      a: (_tag, attrs) => ({
        tagName: "a",
        attribs: {
          ...(attrs.href && safeTextLink.safeParse(attrs.href).success
            ? { href: attrs.href }
            : {}),
          rel: "noopener noreferrer",
        },
      }),
    },
  });
}
export function cleanContent(content: BlogContent): BlogContent {
  return {
    ...content,
    sections: content.sections.map(cleanSection),
    templateOverrides: content.templateOverrides.map((override) => ({
      ...override,
      ...(override.section ? { section: cleanSection(override.section) } : {}),
    })),
  };
}
export function cleanBlock(block: BlogBlock): BlogBlock {
  if (block.type === "image" && block.data.src) {
    const { unresolvedSource: _source, ...data } = block.data;
    return { ...block, data };
  }
  if (block.type === "html")
    return {
      ...block,
      data: { html: sanitizeCustomHtml(block.data.html).html },
    };
  if (block.type === "checklist")
    return {
      ...block,
      data: {
        items: block.data.items.map((item) => ({
          ...item,
          text: inline(item.text),
        })),
      },
    };
  if (block.type === "table")
    return {
      ...block,
      data: {
        ...block.data,
        rows: block.data.rows.map((row) => row.map(inline)),
      },
    };
  if (
    ["paragraph", "header", "quote", "callout"].includes(block.type) &&
    "text" in block.data
  )
    return {
      ...block,
      data: { ...block.data, text: inline(block.data.text) },
    } as BlogBlock;
  if (block.type === "list")
    return {
      ...block,
      data: { ...block.data, items: block.data.items.map(inline) },
    };
  if (block.type === "faq")
    return {
      ...block,
      data: { ...block.data, answer: inline(block.data.answer) },
    };
  return block;
}
export function cleanSection(section: BlogSection): BlogSection {
  return {
    ...section,
    columns: section.columns.map((column) => ({
      ...column,
      blocks: column.blocks.map(cleanBlock),
    })),
  };
}
function image(
  data: {
    src: string;
    alt: string;
    caption?: string;
    href?: string;
    size?: "small" | "medium" | "large" | "full";
    alignment?: "left" | "center" | "right";
    variants?: { src: string; width: number }[];
  },
  binding = "",
) {
  const attributes = binding ? ` data-blog-binding="${binding}"` : "";
  if (!data.src)
    return `<div class="blog-missing-image blog-image-placeholder"${attributes} role="img" aria-label="Image placeholder">Image placeholder</div>`;
  const srcset = data.variants?.length
    ? ` srcset="${data.variants.map((item) => `${escape(item.src)} ${item.width}w`).join(", ")}" sizes="100vw"`
    : "";
  const img = `<img referrerpolicy="no-referrer" src="${escape(data.src)}" alt="${escape(data.alt)}"${srcset}/>`;
  const imageClasses = `blog-image ${binding ? "blog-featured-image " : ""}image-size-${data.size ?? "full"} align-${data.alignment ?? "center"}`;
  return `<figure class="${imageClasses}"${attributes}>${data.href && safeLink.safeParse(data.href).success ? `<a href="${escape(data.href)}" rel="noopener noreferrer">${img}</a>` : img}${data.caption ? `<figcaption>${escape(data.caption)}</figcaption>` : ""}</figure>`;
}
function renderBlockMarkup(
  block: BlogBlock,
  content?: BlogContent,
  allowBindings = true,
): string {
  if (block.hidden) return "";
  switch (block.type) {
    case "header": {
      const entry = content
        ? headingEntries(content).find((item) => item.id === block.id)
        : undefined;
      const anchor = entry?.anchor ?? headingAnchor(block.data.text);
      return `<h${block.data.level} id="${escape(anchor)}"${typographyAttribute(block.data)}>${inline(block.data.text)}</h${block.data.level}>`;
    }
    case "paragraph":
      return isEmptyParagraphText(block.data.text)
        ? ""
        : `<p${typographyAttribute(block.data)}>${inline(block.data.text)}</p>`;
    case "checklist":
      return `<ul class="blog-checklist">${block.data.items.map((item) => `<li><span aria-label="${item.checked ? "Checked" : "Not checked"}">${item.checked ? "☑" : "☐"}</span> ${inline(item.text)}</li>`).join("")}</ul>`;
    case "table":
      return `<div class="blog-table-scroll"><table>${block.data.rows
        .map(
          (row, index) =>
            `<tr>${row
              .map((cell) => {
                const tag =
                  index === 0 && block.data.withHeadings ? "th" : "td";
                return `<${tag}>${inline(cell)}</${tag}>`;
              })
              .join("")}</tr>`,
        )
        .join("")}</table></div>`;
    case "quote":
      return `<blockquote${typographyAttribute(block.data)}>${inline(block.data.text)}${block.data.caption ? `<cite>${escape(block.data.caption)}</cite>` : ""}</blockquote>`;
    case "list": {
      type ListItem = { text: string; children: ListItem[] };
      const roots: ListItem[] = [],
        stack: ListItem[] = [];
      block.data.items.forEach((text, index) => {
        const level = Math.min(block.data.depth?.[index] ?? 0, 5),
          item = { text, children: [] } as ListItem,
          parent = level ? stack[level - 1] : undefined;
        (parent ? parent.children : roots).push(item);
        stack[level] = item;
        stack.length = level + 1;
      });
      const tag = block.data.style === "ordered" ? "ol" : "ul",
        render = (items: ListItem[]): string =>
          `<${tag}>${items.map((item) => `<li>${inline(item.text)}${item.children.length ? render(item.children) : ""}</li>`).join("")}</${tag}>`;
      return render(roots).replace(
        `<${tag}>`,
        `<${tag}${block.data.style === "badges" ? ' class="blog-tags"' : ""}${typographyAttribute(block.data)}>`,
      );
    }
    case "image":
      return image(block.data);
    case "button":
      return `<div class="blog-button-row align-${block.data.alignment}"><a class="blog-cta ${block.data.tone}" href="${escape(block.data.href)}">${escape(block.data.label)}</a></div>`;
    case "callout": {
      const background =
          block.data.backgroundColor ??
          calloutPalette[block.data.tone].background,
        ribbon =
          block.data.ribbonColor ?? calloutPalette[block.data.tone].ribbon,
        margin = block.data.margin ?? 10,
        padding = block.data.padding ?? 12;
      return `<aside class="blog-callout tone-${block.data.tone}" style="border-left:10px solid ${ribbon};background:${background};color:${textOnColor(background)};margin:${margin}px 0;padding:${padding}px 16px;">${block.data.label ? `<strong class="blog-callout-label">${escape(block.data.label)}</strong>` : ""}<div class="blog-callout-body">${inline(block.data.text)}</div></aside>`;
    }
    case "html":
      return `<div class="blog-custom-html">${sanitizeCustomHtml(block.data.html).html}</div>`;
    case "toc": {
      const entries = content ? headingEntries(content) : [];
      return `<nav class="blog-toc" aria-label="${escape(block.data.title)}"><h2>${escape(block.data.title)}</h2><ul>${entries.map((entry) => `<li><a href="#${escape(entry.anchor)}">${escape(entry.label)}</a></li>`).join("")}</ul></nav>`;
    }
    case "divider":
      return "<hr/>";
    case "faq":
      return `<details class="blog-faq"><summary>${escape(block.data.question)}</summary><div>${inline(block.data.answer)}</div></details>`;
    case "binding": {
      if (!content || !allowBindings) return "";
      switch (block.data.field) {
        case "title":
          return `<h1 data-blog-binding="title">${escape(content.title || messages.untitledPost)}</h1>`;
        case "author":
          return `<p class="blog-byline" data-blog-binding="author">${escape(content.author)}</p>`;
        case "featuredImage":
          return content.featuredImage
            ? image(content.featuredImage, "featured-image")
            : "";
        case "content":
          return `${content.excerpt ? `<p class="blog-excerpt">${escape(content.excerpt)}</p>` : ""}${content.sections.map((section) => renderSection(section, content, false)).join("")}`;
      }
    }
  }
}
export function renderBlock(
  block: BlogBlock,
  content?: BlogContent,
  allowBindings = true,
): string {
  const markup = renderBlockMarkup(block, content, allowBindings);
  const animation = block.animation?.preset && block.animation.preset !== "none"
    ? ` data-animation="${block.animation.preset}" data-animation-delay="${block.animation.delay ?? 0}" data-animation-once="${block.animation.once !== false}" style="--blog-animation-delay:${block.animation.delay ?? 0};"`
    : "";
  return markup && animation ? `<div class="blog-block-animation"${animation}>${markup}</div>` : markup;
}
export function renderSection(
  section: BlogSection,
  content?: BlogContent,
  allowBindings = true,
): string {
  if (section.hidden) return "";
  if (
    section.layout === "blank" &&
    section.background === "plain" &&
    !section.anchor &&
    section.columns.every((column) =>
      column.blocks.every(
        (block) =>
          block.hidden ||
          (block.type === "paragraph" && isEmptyParagraphText(block.data.text)),
      ),
    )
  )
    return "";
  const spacing = `${section.spacingTop !== undefined ? `padding-top:${section.spacingTop}px;` : ""}${section.spacingBottom !== undefined ? `padding-bottom:${section.spacingBottom}px;` : ""}${section.animation?.preset && section.animation.preset !== "none" ? `--blog-animation-delay:${section.animation.delay ?? 0};` : ""}`;
  const featureCards =
    section.layout === "feature-cards"
      ? section.featureCards ?? {
          desktopColumns: 3,
          phoneColumns: 1,
          imageShape: "square",
          imageFit: "cover",
        }
      : undefined;
  const featureAttributes = featureCards
    ? ` data-feature-desktop-columns="${featureCards.desktopColumns}" data-feature-phone-columns="${featureCards.phoneColumns}" data-feature-image-shape="${featureCards.imageShape}" data-feature-image-fit="${featureCards.imageFit}"`
    : "";
  const responsive = section.responsiveOverrides,
    attributes = (["desktop", "tablet", "mobile"] as const)
      .flatMap((device) => {
        const value = responsive?.[device];
        return value
          ? [
              value.visible !== undefined
                ? ` data-${device}-visible="${value.visible}"`
                : "",
              value.stacking
                ? ` data-${device}-stacking="${value.stacking}"`
                : "",
            ]
          : [];
      })
      .join("");
  const animation = section.animation?.preset && section.animation.preset !== "none"
    ? ` data-animation="${section.animation.preset}" data-animation-delay="${section.animation.delay ?? 0}" data-animation-once="${section.animation.once !== false}"`
    : "";
  return `<section${section.anchor ? ` id="${escape(section.anchor)}"` : ""} class="blog-section layout-${section.layout} width-${section.width} spacing-${section.spacing} background-${section.background} image-${section.imagePosition ?? "right"} mobile-${section.mobileOrder ?? "text-first"}"${featureAttributes}${attributes}${animation}${spacing ? ` style="${spacing}"` : ""}><div class="blog-columns" style="--blog-columns:${section.columns.length}">${section.columns.map((column) => `<div class="blog-column">${column.blocks.map((block) => renderBlock(block, content, allowBindings)).join("")}</div>`).join("")}</div></section>`;
}
export function renderBlog(input: BlogContent) {
  const content = blogContent.parse(input);
  const sections =
    content.theme?.sections ?? applyTemplate(content, defaultBlogTemplate());
  return `<article>${sections.map((section) => renderSection(section, content)).join("")}</article>`;
}
