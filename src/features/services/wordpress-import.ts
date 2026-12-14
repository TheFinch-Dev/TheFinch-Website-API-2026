import { createHash, randomUUID } from "node:crypto";
import { parseDocument } from "htmlparser2";
import { Prisma } from "../../generated/prisma/client.ts";
import { db } from "../../lib/db.ts";
import { AccessError } from "../../lib/errors.ts";
import { requirePermission } from "../../lib/access.ts";
import { messages as m } from "../../lib/messages.ts";
import {
  blogContent,
  safeLink,
  type BlogBlock,
  type BlogContent,
  type BlogSection,
  validCustomSchemaJson,
} from "../blog-posts/blog-validation.ts";
import { cleanContent, inline } from "../blog-posts/blog-render.ts";
import { sanitizeCustomHtml } from "../blog-posts/blog-html.ts";
import { assertResolvedImages } from "../blog-posts/blog-import.ts";
import { publishBlogContent } from "../blog-posts/blog-publication.ts";
import { isImageSource } from "../blog-posts/blog-image-source.ts";

export type WordPressRow = Record<string, string | number | null>;

type Attachment = { url: string; alt: string; title: string };
type AcfBlock = { name: string; data: Prisma.JsonObject; innerHtml: string };
export type WordPressSourceRecord = {
  post: WordPressRow;
  meta: WordPressRow[];
  termIds: number[];
};
export type WordPressImportInput = {
  sourceSite: string;
  records: WordPressSourceRecord[];
  terms: WordPressRow[];
  termTaxonomy: WordPressRow[];
  termMeta: WordPressRow[];
  termRelationships: WordPressRow[];
  posts: WordPressRow[];
  postMeta: WordPressRow[];
  menuLocations: Record<string, number>;
};
type ReviewField = { block: string; key: string; kind: string };
type ConvertedSource = {
  content: BlogContent;
  source: Prisma.InputJsonObject;
  sourceHash: string;
  sourceStatus: string;
  templateAssignment: string;
  pageLinksTo: string | null;
  pageLinksToTarget: string | null;
  unmappedFields: ReviewField[];
};

const str = (value: unknown) =>
  typeof value === "string"
    ? value
    : value === null || value === undefined
      ? ""
      : String(value);
const num = (value: unknown) =>
  typeof value === "number" ? value : Number(value);
const escapeServiceAttribute = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
const metaValue = (items: WordPressRow[], key: string) =>
  items.find((item) => item.meta_key === key)?.meta_value;
const decodeEntities = (value: string) =>
  value
    .replace(/&#x([a-f\d]+);?/gi, (_match, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    )
    .replace(/&#(\d+);?/g, (_match, code: string) =>
      String.fromCodePoint(Number(code)),
    )
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
const stableStringify = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
};
const safeMeta = (items: WordPressRow[]) =>
  items
    .filter(
      (item) =>
        !/(?:password|secret|token|credential|api[_-]?key|private[_-]?key)/i.test(
          str(item.meta_key),
        ),
    )
    .map((item) => ({ key: str(item.meta_key), value: item.meta_value }));
const fieldKind = (value: unknown) =>
  Array.isArray(value) ? "array" : value === null ? "null" : typeof value;

export function parseAcfBlocks(source: string): AcfBlock[] {
  const marker = "<!-- wp:acf/";
  const blocks: AcfBlock[] = [];
  let cursor = 0;
  while (true) {
    const start = source.indexOf(marker, cursor);
    if (start < 0) break;
    const nameStart = start + marker.length;
    const nameEnd = source.indexOf(" ", nameStart);
    const attrsStart = nameEnd < 0 ? -1 : source.indexOf("{", nameEnd);
    if (nameEnd < 0 || attrsStart < 0) {
      cursor = start + marker.length;
      continue;
    }
    let depth = 0,
      quoted = false,
      escaped = false,
      end = attrsStart;
    for (; end < source.length; end++) {
      const code = source.charCodeAt(end);
      if (quoted) {
        if (escaped) escaped = false;
        else if (code === 92) escaped = true;
        else if (code === 34) quoted = false;
      } else if (code === 34) quoted = true;
      else if (code === 123) depth++;
      else if (code === 125 && --depth === 0) {
        end++;
        break;
      }
    }
    if (depth !== 0)
      throw new Error("Unclosed ACF block attributes in WordPress source.");
    const commentEnd = source.indexOf("-->", end);
    if (commentEnd < 0)
      throw new Error("Unclosed ACF block comment in WordPress source.");
    const closeStart = source.indexOf(
      `<!-- /wp:acf/${source.slice(nameStart, nameEnd)}`,
      commentEnd + 3,
    );
    const closeEnd = closeStart < 0 ? -1 : source.indexOf("-->", closeStart);
    const innerHtml = source.slice(
      commentEnd + 3,
      closeStart < 0 ? commentEnd + 3 : closeStart,
    );
    const raw = JSON.parse(source.slice(attrsStart, end)) as { data?: unknown };
    if (raw.data && typeof raw.data === "object" && !Array.isArray(raw.data)) {
      blocks.push({
        name: source.slice(nameStart, nameEnd),
        data: raw.data as Prisma.JsonObject,
        innerHtml,
      });
    }
    cursor = closeEnd < 0 ? commentEnd + 3 : closeEnd + 3;
  }
  return blocks;
}

function sourceUrl(
  value: unknown,
  attachments: Map<number, Attachment>,
): string {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const item = value as Record<string, unknown>;
    const id = num(item.ID ?? item.id ?? item.attachment_id);
    const local = attachments.get(id);
    const candidate =
      normalizeSourceUrl(str(item.url ?? item.src)) || local?.url || "";
    return isImageSource(candidate) ? candidate : "";
  }
  const id = num(value);
  if (Number.isSafeInteger(id) && id > 0) return attachments.get(id)?.url ?? "";
  const candidate = normalizeSourceUrl(str(value));
  return isImageSource(candidate) ? candidate : "";
}

function normalizeSourceUrl(value: string) {
  try {
    const url = new URL(value);
    if (
      ["thefinch.design", "www.thefinch.design"].includes(
        url.hostname.toLowerCase(),
      )
    )
      url.protocol = "https:";
    return url.toString();
  } catch {
    return value;
  }
}

function imageAlt(value: unknown, attachments: Map<number, Attachment>) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const item = value as Record<string, unknown>;
    if (typeof item.alt === "string") return item.alt.slice(0, 300);
    if (typeof item.alt_text === "string") return item.alt_text.slice(0, 300);
    const id = num(item.ID ?? item.id ?? item.attachment_id);
    return (attachments.get(id)?.alt ?? "").slice(0, 300);
  }
  return (attachments.get(num(value))?.alt ?? "").slice(0, 300);
}

function imageBlocksFromHtml(
  html: string,
  attachments: Map<number, Attachment>,
): BlogBlock[] {
  const found: BlogBlock[] = [];
  const pending = [...parseDocument(html).children];
  while (pending.length) {
    const node = pending.shift()!;
    if ("type" in node && node.type === "tag" && node.name === "img") {
      const src = sourceUrl(node.attribs.src, attachments);
      if (src)
        found.push({
          id: randomUUID(),
          type: "image",
          data: { src, alt: str(node.attribs.alt).slice(0, 300), caption: "" },
        });
    }
    if ("children" in node) pending.unshift(...node.children);
  }
  return found;
}

function contentBlocks(
  value: unknown,
  key: string,
  blockName: string,
  attachments: Map<number, Attachment>,
  unmapped: ReviewField[],
  depth = 0,
): BlogBlock[] {
  if (
    depth > 10 ||
    value === null ||
    value === undefined ||
    value === false ||
    value === ""
  )
    return [];
  const normalizedKey = key.toLowerCase();
  const isImage = /(?:image|photo|thumbnail|picture|logo|icon|banner)/i.test(
    normalizedKey,
  );
  const isLink = /(?:button|cta|link)/i.test(normalizedKey);
  if (isImage) {
    const src = sourceUrl(value, attachments);
    if (!src) {
      unmapped.push({ block: blockName, key, kind: fieldKind(value) });
      return [];
    }
    return [
      {
        id: randomUUID(),
        type: "image",
        data: { src, alt: imageAlt(value, attachments), caption: "" },
      },
    ];
  }
  if (Array.isArray(value))
    return value.flatMap((item, index) =>
      contentBlocks(
        item,
        `${key}_${index}`,
        blockName,
        attachments,
        unmapped,
        depth + 1,
      ),
    );
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    const href = str(object.url ?? object.href);
    const label = str(object.title ?? object.label ?? object.text);
    if (isLink && href && label && safeLink.safeParse(href).success) {
      return [
        {
          id: randomUUID(),
          type: "button",
          data: {
            label: decodeEntities(label).slice(0, 100),
            href,
            tone: "primary",
            alignment: "left",
          },
        },
      ];
    }
    return Object.entries(object)
      .filter(([field]) => !field.startsWith("_"))
      .flatMap(([field, item]) =>
        contentBlocks(
          item,
          `${key}_${field}`,
          blockName,
          attachments,
          unmapped,
          depth + 1,
        ),
      );
  }
  if (typeof value !== "string" && typeof value !== "number") {
    unmapped.push({ block: blockName, key, kind: fieldKind(value) });
    return [];
  }
  const text = decodeEntities(str(value)).trim();
  if (
    blockName === "exceptional-result" &&
    /^exceptional_result_card_\d+_data_count$/.test(normalizedKey) &&
    /^\d+(?:\.\d+)?$/.test(text)
  ) {
    return [{ id: randomUUID(), type: "paragraph", data: { text } }];
  }
  if (
    !text ||
    (/^(?:[a-z0-9_-]+)?$/i.test(text) &&
      /(?:select_option|gradient|color|colour|layout|alignment|target|position|order|style|size)/i.test(
        normalizedKey,
      ))
  )
    return [];
  if (
    /^(?:https?:|\/|#|mailto:)/i.test(text) &&
    isLink &&
    safeLink.safeParse(text).success
  ) {
    const labelText =
      key
        .replace(/[_-]+/g, " ")
        .replace(/\b(?:url|href|link)\b/gi, "")
        .trim() || "Learn more";
    return [
      {
        id: randomUUID(),
        type: "button",
        data: {
          label: labelText.slice(0, 100),
          href: text,
          tone: "primary",
          alignment: "left",
        },
      },
    ];
  }
  if (
    !/(?:title|heading|subtitle|content|description|text|answer|question|label|caption|button|link|intro|summary)/i.test(
      normalizedKey,
    )
  ) {
    unmapped.push({ block: blockName, key, kind: fieldKind(value) });
    return [];
  }
  if (text.length > 60000) {
    unmapped.push({ block: blockName, key, kind: "over-limit" });
    return [];
  }
  const html = sanitizeCustomHtml(text).html;
  if (!html.trim()) {
    unmapped.push({ block: blockName, key, kind: "sanitized-empty" });
    return [];
  }
  const inlineMarkup = /<\/?(?:a|b|strong|i|em|u|s|span|br|code)\b/i.test(html);
  const heading = /(?:^|_)(?:title|heading|question)$/i.test(normalizedKey);
  if (heading && !/<(?:p|h[2-6]|ul|ol|table|figure)\b/i.test(html)) {
    const sectionHeading =
      [
        "design-decoding",
        "service-listing",
        "exceptional-result",
        "faq",
      ].includes(blockName) &&
      /^(?:title|design_decoding_title|exceptional_result_title)$/.test(
        normalizedKey,
      );
    return [
      {
        id: randomUUID(),
        type: "header",
        data: { text: html, level: sectionHeading ? 2 : 3 },
      },
    ];
  }
  if (
    !inlineMarkup &&
    !/<(?:p|h[2-6]|ul|ol|table|figure|blockquote)\b/i.test(html)
  ) {
    return [{ id: randomUUID(), type: "paragraph", data: { text: html } }];
  }
  return [
    ...imageBlocksFromHtml(text, attachments),
    { id: randomUUID(), type: "html", data: { html } },
  ];
}

function acfFields(block: AcfBlock) {
  return Object.entries(block.data).filter(([key]) => !key.startsWith("_"));
}

function serviceSection(
  layout: BlogSection["layout"],
  anchor: string,
  columns: BlogSection["columns"],
  background: BlogSection["background"] = "plain",
): BlogSection {
  return {
    id: randomUUID(),
    type: "section",
    layout,
    width: "wide",
    spacing: "comfortable",
    background,
    anchor,
    hidden: false,
    columns,
  };
}

function serviceColumn(blocks: BlogBlock[] = []) {
  return { id: randomUUID(), blocks };
}

function serviceHeading(value: unknown, level = 3): BlogBlock | null {
  const text = decodeEntities(str(value)).trim();
  return text
    ? { id: randomUUID(), type: "header", data: { text, level } }
    : null;
}

function serviceParagraph(value: unknown): BlogBlock | null {
  const text = decodeEntities(str(value)).trim();
  return text ? { id: randomUUID(), type: "paragraph", data: { text } } : null;
}

function serviceButton(
  value: unknown,
  unmapped: ReviewField[],
  block: string,
  key: string,
): BlogBlock | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    if (value) unmapped.push({ block, key, kind: fieldKind(value) });
    return null;
  }
  const link = value as Record<string, unknown>,
    href = str(link.url ?? link.href).trim(),
    label = decodeEntities(str(link.title ?? link.label)).trim();
  if (!href && !label) return null;
  if (
    !href ||
    !label ||
    label.length > 100 ||
    !safeLink.safeParse(href).success
  ) {
    unmapped.push({ block, key, kind: "unsupported-link" });
    return null;
  }
  return {
    id: randomUUID(),
    type: "button",
    data: { label, href, tone: "primary", alignment: "center" },
  };
}

function sourceCount(value: unknown, max: number) {
  const count = num(value);
  return Number.isInteger(count) && count > 0 && count <= max ? count : 0;
}

function reviewUnknownFields(
  block: AcfBlock,
  recognized: RegExp,
  unmapped: ReviewField[],
) {
  for (const [key, value] of acfFields(block)) {
    if (!recognized.test(key))
      unmapped.push({ block: block.name, key, kind: fieldKind(value) });
  }
}

function processSections(
  block: AcfBlock,
  unmapped: ReviewField[],
): BlogSection[] | null {
  const count = sourceCount(block.data.our_design_slider, 8);
  if (block.name !== "our-design" || !count || block.innerHtml.trim())
    return null;
  const sections: BlogSection[] = [];
  const intro = [
    serviceHeading(block.data.our_design_title, 2),
    serviceParagraph(block.data.our_design_content),
  ].filter((item): item is BlogBlock => !!item);
  sections.push(serviceSection("blank", "our-design", [serviceColumn(intro)]));
  for (let offset = 0; offset < count; offset += 4) {
    const columns = Array.from({ length: 4 }, (_, columnIndex) => {
      const sliderIndex = offset + columnIndex;
      if (sliderIndex >= count) return serviceColumn();
      const blocks: BlogBlock[] = [];
      const sliderPrefix = `our_design_slider_${sliderIndex}`;
      const barTitle = serviceHeading(
        block.data[`${sliderPrefix}_slider_bar_title`],
        3,
      );
      if (barTitle) blocks.push(barTitle);
      const sectionCount = sourceCount(
        block.data[`${sliderPrefix}_slider_section`],
        12,
      );
      for (let sectionIndex = 0; sectionIndex < sectionCount; sectionIndex++) {
        const sectionPrefix = `${sliderPrefix}_slider_section_${sectionIndex}_slider_section`;
        const heading = serviceHeading(block.data[`${sectionPrefix}_title`], 4);
        const subtitle = serviceParagraph(
          block.data[`${sectionPrefix}_subtitle`],
        );
        if (heading) blocks.push(heading);
        if (subtitle) blocks.push(subtitle);
        const listCount = sourceCount(
          block.data[`${sectionPrefix}_item_list`],
          30,
        );
        const items: string[] = [];
        for (let itemIndex = 0; itemIndex < listCount; itemIndex++) {
          const key = `${sectionPrefix}_item_list_${itemIndex}_item_url`;
          const raw = block.data[key];
          if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
            if (raw)
              unmapped.push({ block: block.name, key, kind: fieldKind(raw) });
            continue;
          }
          const link = raw as Record<string, unknown>,
            href = str(link.url).trim(),
            label = decodeEntities(str(link.title)).trim();
          if (!href && !label) continue;
          if (!href || !label || !safeLink.safeParse(href).success) {
            unmapped.push({ block: block.name, key, kind: "unsupported-link" });
            continue;
          }
          items.push(`<a href="${escapeServiceAttribute(href)}">${label}</a>`);
        }
        if (items.length)
          blocks.push({
            id: randomUUID(),
            type: "list",
            data: { items, style: "unordered" },
          });
      }
      return serviceColumn(blocks);
    });
    sections.push(
      serviceSection(
        "cards-two",
        `our-design-slides-${offset / 4 + 1}`,
        columns,
      ),
    );
  }
  reviewUnknownFields(
    block,
    /^our_design_(?:title|content|slider|slider_\d+_slider_bar_title|slider_\d+_slider_section|slider_\d+_slider_section_\d+_slider_section_(?:title|subtitle|item_list)|slider_\d+_slider_section_\d+_slider_section_item_list_\d+_item_url)$/,
    unmapped,
  );
  return sections;
}

function imageCardSections(
  block: AcfBlock,
  attachments: Map<number, Attachment>,
  unmapped: ReviewField[],
): BlogSection[] | null {
  const industryCount = sourceCount(block.data.add_section, 40);
  if (block.name === "industries" && industryCount && !block.innerHtml.trim()) {
    const background = str(block.data.light_bg) === "0" ? "dark" : "plain";
    const intro = [
      serviceHeading(block.data.title, 2),
      serviceParagraph(block.data.subtitle),
    ].filter((item): item is BlogBlock => !!item);
    const sections = [
      serviceSection("blank", "industries", [serviceColumn(intro)], background),
    ];
    for (let offset = 0; offset < industryCount; offset += 4) {
      const columns = Array.from({ length: 4 }, (_, columnIndex) => {
        const index = offset + columnIndex;
        if (index >= industryCount) return serviceColumn();
        const prefix = `add_section_${index}_`,
          url = block.data[`${prefix}url`];
        const title = decodeEntities(str(block.data[`${prefix}title`])).trim();
        const link =
          url && typeof url === "object" && !Array.isArray(url)
            ? (url as Record<string, unknown>)
            : null;
        const href = str(link?.url).trim();
        const linkedTitle =
          title && href && safeLink.safeParse(href).success
            ? `<a href="${escapeServiceAttribute(href)}">${title}</a>`
            : title;
        const blocks: BlogBlock[] = [];
        const heading = serviceHeading(linkedTitle, 3);
        if (heading) blocks.push(heading);
        const description = serviceParagraph(block.data[`${prefix}text`]);
        if (description) blocks.push(description);
        blocks.push(
          ...contentBlocks(
            block.data[`${prefix}image`],
            `${prefix}image`,
            block.name,
            attachments,
            unmapped,
          ),
        );
        if (link && (href || str(link.title))) {
          if (!href || !safeLink.safeParse(href).success)
            unmapped.push({
              block: block.name,
              key: `${prefix}url`,
              kind: "unsupported-link",
            });
        } else if (url && !link)
          unmapped.push({
            block: block.name,
            key: `${prefix}url`,
            kind: fieldKind(url),
          });
        return serviceColumn(blocks);
      });
      sections.push(
        serviceSection(
          "cards-two",
          `industries-cards-${offset / 4 + 1}`,
          columns,
          background,
        ),
      );
    }
    const button = serviceButton(
      block.data.cta_button,
      unmapped,
      block.name,
      "cta_button",
    );
    const cta = [serviceHeading(block.data.cta_title, 3), button].filter(
      (item): item is BlogBlock => !!item,
    );
    if (cta.length)
      sections.push(
        serviceSection("cta", "", [serviceColumn(cta)], background),
      );
    reviewUnknownFields(
      block,
      /^(?:title|light_bg|subtitle|cta_title|cta_button|add_section|add_section_\d+_(?:url|text|image|title))$/,
      unmapped,
    );
    return sections;
  }

  const count = sourceCount(block.data.game_changer_card, 24);
  if (block.name === "game-changer" && count && !block.innerHtml.trim()) {
    const intro = [
      serviceHeading(block.data.game_changer_title, 2),
      serviceParagraph(block.data.game_changer_content),
    ].filter((item): item is BlogBlock => !!item);
    const sections = [
      serviceSection("blank", "game-changer", [serviceColumn(intro)]),
    ];
    for (let offset = 0; offset < count; offset += 3) {
      const columns = Array.from({ length: 3 }, (_, columnIndex) => {
        const index = offset + columnIndex;
        if (index >= count) return serviceColumn();
        const prefix = `game_changer_card_${index}_game_changer_card_`,
          blocks: BlogBlock[] = [];
        blocks.push(
          ...contentBlocks(
            block.data[`${prefix}image`],
            `${prefix}image`,
            block.name,
            attachments,
            unmapped,
          ),
        );
        const heading = serviceHeading(block.data[`${prefix}title`], 3);
        if (heading) blocks.push(heading);
        const description = serviceParagraph(block.data[`${prefix}content`]);
        if (description) blocks.push(description);
        return serviceColumn(blocks);
      });
      sections.push(
        serviceSection(
          "cards",
          `game-changer-cards-${offset / 3 + 1}`,
          columns,
        ),
      );
    }
    const cta = [
      serviceHeading(block.data.game_changer_bottom_card_title, 3),
      serviceParagraph(block.data.game_changer_bottom_card_subtitle),
      serviceButton(
        block.data.contact_us_url,
        unmapped,
        block.name,
        "contact_us_url",
      ),
    ].filter((item): item is BlogBlock => !!item);
    if (cta.length)
      sections.push(serviceSection("cta", "", [serviceColumn(cta)]));
    reviewUnknownFields(
      block,
      /^(?:contact_us_url|game_changer_card|game_changer_title|game_changer_content|game_changer_bottom_card_(?:title|subtitle)|game_changer_card_\d+_game_changer_card_(?:image|title|content))$/,
      unmapped,
    );
    return sections;
  }

  const benefitCount = sourceCount(block.data.technology_benefit_card, 24);
  if (
    block.name === "technology-benefit" &&
    benefitCount &&
    !block.innerHtml.trim()
  ) {
    const background =
      str(block.data.dark_background) === "1" ? "dark" : "plain";
    const intro = [
      serviceHeading(block.data.technology_benefit_title, 2),
      serviceParagraph(block.data.technology_benefit_subtitle),
    ].filter((item): item is BlogBlock => !!item);
    const sections = [
      serviceSection(
        "blank",
        "technology-benefit",
        [serviceColumn(intro)],
        background,
      ),
    ];
    for (let offset = 0; offset < benefitCount; offset += 3) {
      const columns = Array.from({ length: 3 }, (_, columnIndex) => {
        const index = offset + columnIndex;
        if (index >= benefitCount) return serviceColumn();
        const prefix = `technology_benefit_card_${index}_card_`,
          blocks: BlogBlock[] = [];
        blocks.push(
          ...contentBlocks(
            block.data[`${prefix}image`],
            `${prefix}image`,
            block.name,
            attachments,
            unmapped,
          ),
        );
        const heading = serviceHeading(block.data[`${prefix}title`], 3);
        if (heading) blocks.push(heading);
        const description = serviceParagraph(block.data[`${prefix}content`]);
        if (description) blocks.push(description);
        return serviceColumn(blocks);
      });
      sections.push(
        serviceSection(
          "cards",
          `technology-benefit-cards-${offset / 3 + 1}`,
          columns,
          background,
        ),
      );
    }
    const cta = [
      serviceHeading(block.data.technology_benefit_contact_title, 3),
      serviceParagraph(block.data.technology_benefit_contact_subtitle),
      serviceButton(
        block.data.technology_benefit_contact_url,
        unmapped,
        block.name,
        "technology_benefit_contact_url",
      ),
    ].filter((item): item is BlogBlock => !!item);
    if (cta.length)
      sections.push(
        serviceSection("cta", "", [serviceColumn(cta)], background),
      );
    reviewUnknownFields(
      block,
      /^(?:dark_background|technology_benefit_(?:card|title|subtitle|contact_url|contact_title|contact_subtitle)|technology_benefit_card_\d+_card_(?:image|title|content))$/,
      unmapped,
    );
    return sections;
  }
  return null;
}

function attachmentMap(posts: WordPressRow[], metadata: WordPressRow[]) {
  const map = new Map<number, Attachment>();
  const metadataByPost = new Map<number, WordPressRow[]>();
  for (const item of metadata) {
    const id = num(item.post_id);
    metadataByPost.set(id, [...(metadataByPost.get(id) ?? []), item]);
  }
  for (const post of posts) {
    if (post.post_type !== "attachment") continue;
    const id = num(post.ID),
      guid = str(post.guid);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    let url = guid;
    try {
      const parsed = new URL(guid);
      if (
        ["thefinch.design", "www.thefinch.design"].includes(
          parsed.hostname.toLowerCase(),
        )
      )
        parsed.protocol = "https:";
      url = parsed.toString();
    } catch {
      url = "";
    }
    if (isImageSource(url))
      map.set(id, {
        url,
        alt: str(
          metaValue(metadataByPost.get(id) ?? [], "_wp_attachment_image_alt"),
        ),
        title: decodeEntities(str(post.post_title)),
      });
  }
  return map;
}

function seoValue(metadata: WordPressRow[], key: string) {
  return decodeEntities(str(metaValue(metadata, `_yoast_wpseo_${key}`))).trim();
}

export function convertWordPressService(
  record: WordPressSourceRecord,
  attachments: Map<number, Attachment>,
): ConvertedSource {
  const post = record.post,
    metadata = record.meta;
  const title =
    decodeEntities(str(post.post_title)).trim().slice(0, 200) ||
    str(post.post_name).slice(0, 160);
  const slug = str(post.post_name).toLowerCase();
  const sourceStatus = str(post.post_status) || "draft";
  const acf = parseAcfBlocks(str(post.post_content));
  const unmappedFields: ReviewField[] = [];
  const sections: BlogSection[] = [];
  const usedAnchors = new Set<string>();
  for (const block of acf) {
    const process = !usedAnchors.has(block.name)
      ? processSections(block, unmappedFields)
      : null;
    const cards = !usedAnchors.has(block.name)
      ? imageCardSections(block, attachments, unmappedFields)
      : null;
    if (process || cards) {
      sections.push(...(process ?? cards!));
      usedAnchors.add(block.name);
      continue;
    }
    const decodingCount = Number(block.data.design_decoding_card);
    if (
      block.name === "design-decoding" &&
      !block.innerHtml.trim() &&
      !usedAnchors.has("design-decoding") &&
      Number.isInteger(decodingCount) &&
      decodingCount > 0 &&
      decodingCount <= 16
    ) {
      usedAnchors.add("design-decoding");
      const intro = acfFields(block)
        .filter(([key]) =>
          [
            "banner_image",
            "design_decoding_title",
            "design_decoding_subtitle",
          ].includes(key),
        )
        .flatMap(([key, value]) =>
          contentBlocks(value, key, block.name, attachments, unmappedFields),
        );
      sections.push({
        id: randomUUID(),
        type: "section",
        layout: "blank",
        width: "wide",
        spacing: "comfortable",
        background: "plain",
        anchor: "design-decoding",
        hidden: false,
        columns: [{ id: randomUUID(), blocks: intro }],
      });
      for (let offset = 0; offset < decodingCount; offset += 2) {
        const columns = Array.from({ length: 2 }, (_, column) => {
          const index = offset + column;
          const blocks: BlogBlock[] = [];
          if (index < decodingCount)
            for (const suffix of [
              "design_decoding_card_title",
              "design_decoding_card_content",
            ]) {
              const key = "design_decoding_card_" + index + "_" + suffix;
              blocks.push(
                ...contentBlocks(
                  block.data[key],
                  key,
                  block.name,
                  attachments,
                  unmappedFields,
                ),
              );
            }
          return { id: randomUUID(), blocks };
        });
        sections.push(
          serviceSection(
            "columns",
            `design-decoding-card-${offset / 2 + 1}`,
            columns,
            "dark",
          ),
        );
      }
      const bottom = contentBlocks(
        block.data.design_decoding_bottom_content,
        "design_decoding_bottom_content",
        block.name,
        attachments,
        unmappedFields,
      );
      const raw = block.data.design_journey_url;
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const link = raw as Record<string, unknown>,
          href = str(link.url),
          label = decodeEntities(str(link.title)).trim();
        if (
          href &&
          label &&
          label.length <= 100 &&
          safeLink.safeParse(href).success
        )
          bottom.push({
            id: randomUUID(),
            type: "button",
            data: { label, href, tone: "primary", alignment: "left" },
          });
        else if (href || label)
          unmappedFields.push({
            block: block.name,
            key: "design_journey_url",
            kind: "unsupported-link",
          });
      } else if (raw)
        unmappedFields.push({
          block: block.name,
          key: "design_journey_url",
          kind: fieldKind(raw),
        });
      if (bottom.length)
        sections.push({
          id: randomUUID(),
          type: "section",
          layout: "cta",
          width: "wide",
          spacing: "comfortable",
          background: "plain",
          anchor: "",
          hidden: false,
          columns: [{ id: randomUUID(), blocks: bottom }],
        });
      for (const [key, value] of acfFields(block))
        if (
          !/^(?:banner_image|design_decoding_title|design_decoding_subtitle|design_decoding_card|design_decoding_card_\d+_design_decoding_card_(?:title|content)|design_decoding_bottom_content|design_journey_url)$/.test(
            key,
          )
        )
          unmappedFields.push({
            block: block.name,
            key,
            kind: fieldKind(value),
          });
      continue;
    }
    const serviceCount = Number(block.data.services);
    if (
      block.name === "service-listing" &&
      !block.innerHtml.trim() &&
      !usedAnchors.has("service-listing") &&
      Number.isInteger(serviceCount) &&
      serviceCount > 0 &&
      serviceCount <= 24
    ) {
      usedAnchors.add("service-listing");
      const intro = acfFields(block)
        .filter(([key]) => key === "title" || key === "content")
        .flatMap(([key, value]) =>
          contentBlocks(value, key, block.name, attachments, unmappedFields),
        );
      sections.push({
        id: randomUUID(),
        type: "section",
        layout: "blank",
        width: "wide",
        spacing: "comfortable",
        background: "plain",
        anchor: "service-listing",
        hidden: false,
        columns: [{ id: randomUUID(), blocks: intro }],
      });
      for (let offset = 0; offset < serviceCount; offset += 3) {
        const columns = Array.from({ length: 3 }, (_, column) => {
          const index = offset + column;
          const blocks: BlogBlock[] = [];
          if (index < serviceCount)
            for (const suffix of ["title", "description"]) {
              const key = "services_" + index + "_" + suffix;
              blocks.push(
                ...contentBlocks(
                  block.data[key],
                  key,
                  block.name,
                  attachments,
                  unmappedFields,
                ),
              );
            }
          return { id: randomUUID(), blocks };
        });
        sections.push(
          serviceSection(
            "cards",
            `service-listing-cards-${offset / 3 + 1}`,
            columns,
          ),
        );
      }
      for (const [key, value] of acfFields(block))
        if (
          !/^(?:title|content|services|services_\d+_(?:title|description))$/.test(
            key,
          )
        )
          unmappedFields.push({
            block: block.name,
            key,
            kind: fieldKind(value),
          });
      continue;
    }
    const faqCount = Number(block.data.faq_content);
    const faqValues =
      Number.isInteger(faqCount) && faqCount > 0 && faqCount <= 30
        ? Array.from({ length: faqCount }, (_, index) => ({
            question: str(block.data["faq_content_" + index + "_title"]),
            answer: str(block.data["faq_content_" + index + "_content"]),
          }))
        : [];
    const supportedFaq =
      block.name === "faq" &&
      !block.innerHtml.trim() &&
      !usedAnchors.has("faq") &&
      faqValues.length > 0 &&
      faqValues.every(
        (item) =>
          item.question.trim().length > 0 &&
          decodeEntities(item.question)
            .replace(/<[^>]*>/g, "")
            .trim().length <= 300 &&
          inline(decodeEntities(item.answer)).length <= 12000 &&
          !/<\/?(?:p|div|ul|ol|li|table|h[1-6]|img|figure|blockquote)\b/i.test(
            item.answer,
          ),
      );
    if (supportedFaq) {
      usedAnchors.add("faq");
      const blocks = acfFields(block)
        .filter(([key]) => key === "title" || key === "content")
        .flatMap(([key, value]) =>
          contentBlocks(value, key, block.name, attachments, unmappedFields),
        );
      for (const item of faqValues)
        blocks.push({
          id: randomUUID(),
          type: "faq",
          data: {
            question: decodeEntities(item.question)
              .replace(/<[^>]*>/g, "")
              .trim(),
            answer: inline(decodeEntities(item.answer)),
          },
        });
      for (const [key, value] of acfFields(block))
        if (
          !/^(?:title|content|faq_content|faq_content_\d+_(?:title|content))$/.test(
            key,
          )
        )
          unmappedFields.push({
            block: block.name,
            key,
            kind: fieldKind(value),
          });
      sections.push({
        id: randomUUID(),
        type: "section",
        layout: "faq",
        width: "wide",
        spacing: "comfortable",
        background: "plain",
        anchor: "faq",
        hidden: false,
        columns: [{ id: randomUUID(), blocks }],
      });
      continue;
    }
    if (
      block.name === "exceptional-result" &&
      !usedAnchors.has("exceptional-result") &&
      Number(block.data.exceptional_result_card) === 4
    ) {
      usedAnchors.add("exceptional-result");
      const introduction = acfFields(block)
        .filter(
          ([key]) =>
            key === "exceptional_result_title" ||
            key === "exceptional_result_subtitle",
        )
        .flatMap(([key, value]) =>
          contentBlocks(value, key, block.name, attachments, unmappedFields),
        );
      const columns = Array.from({ length: 4 }, (_, index) => {
        const prefix = "exceptional_result_card_" + index + "_";
        const value = [
          block.data[prefix + "prefix_text"],
          block.data[prefix + "data_count"],
          block.data[prefix + "suffix_text"],
        ]
          .map(str)
          .join("")
          .trim();
        const blocks: BlogBlock[] = value
          ? [{ id: randomUUID(), type: "paragraph", data: { text: value } }]
          : [];
        for (const suffix of [
          "exceptional_result_card_title",
          "exceptional_result_card_content",
        ]) {
          const key = prefix + suffix;
          blocks.push(
            ...contentBlocks(
              block.data[key],
              key,
              block.name,
              attachments,
              unmappedFields,
            ),
          );
        }
        return { id: randomUUID(), blocks };
      });
      const recognized =
        /^(?:exceptional_result_(?:title|subtitle|card)|exceptional_result_card_[0-3]_(?:prefix_text|data_count|suffix_text|exceptional_result_card_title|exceptional_result_card_content))$/;
      for (const [key, value] of acfFields(block))
        if (!recognized.test(key))
          unmappedFields.push({
            block: block.name,
            key,
            kind: fieldKind(value),
          });
      sections.push({
        id: randomUUID(),
        type: "section",
        layout: "blank",
        width: "wide",
        spacing: "comfortable",
        background: "plain",
        anchor: "exceptional-result",
        hidden: false,
        columns: [{ id: randomUUID(), blocks: introduction }],
      });
      sections.push({
        id: randomUUID(),
        type: "section",
        layout: "facts",
        width: "wide",
        spacing: "comfortable",
        background: "plain",
        anchor: "",
        hidden: false,
        columns,
      });
      continue;
    }
    const blocks = acfFields(block).flatMap(([key, value]) =>
      contentBlocks(value, key, block.name, attachments, unmappedFields),
    );
    if (block.innerHtml.trim()) {
      const html = sanitizeCustomHtml(block.innerHtml).html;
      if (html.trim())
        blocks.push(...imageBlocksFromHtml(block.innerHtml, attachments), {
          id: randomUUID(),
          type: "html",
          data: { html },
        });
    }
    const anchorBase = block.name
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 70)
      .toLowerCase();
    let anchor = anchorBase,
      suffix = 2;
    while (anchor && usedAnchors.has(anchor))
      anchor = `${anchorBase.slice(0, 70 - String(suffix).length)}-${suffix++}`;
    if (anchor) usedAnchors.add(anchor);
    sections.push({
      id: randomUUID(),
      type: "section",
      layout: "blank",
      width: "wide",
      spacing: "comfortable",
      background: "plain",
      anchor,
      hidden: false,
      columns: [{ id: randomUUID(), blocks: blocks.slice(0, 300) }],
    });
  }
  const thumbnailId = num(metaValue(metadata, "_thumbnail_id"));
  const thumbnail = attachments.get(thumbnailId);
  const featuredImage = thumbnail
    ? { src: thumbnail.url, alt: thumbnail.alt, caption: "" }
    : null;
  const schema = str(
    metaValue(metadata, "schema_custom") ??
      metaValue(metadata, "_schema_custom"),
  );
  const rawSeoTitle = seoValue(metadata, "title");
  const rawDescription = seoValue(metadata, "metadesc");
  const content = cleanContent(
    blogContent.parse({
      schemaVersion: 2,
      title,
      slug,
      author: "TheFinch",
      excerpt: decodeEntities(str(post.post_excerpt)).slice(0, 600),
      featuredImage,
      seoTitle: rawSeoTitle.slice(0, 200),
      metaDescription: rawDescription.slice(0, 320),
      focusKeyphrase: seoValue(metadata, "focuskw").slice(0, 200),
      socialTitle: seoValue(metadata, "opengraph-title").slice(0, 200),
      socialDescription: seoValue(metadata, "opengraph-description").slice(
        0,
        320,
      ),
      openGraphTitle: seoValue(metadata, "opengraph-title").slice(0, 200),
      openGraphDescription: seoValue(metadata, "opengraph-description").slice(
        0,
        320,
      ),
      twitterTitle: seoValue(metadata, "twitter-title").slice(0, 200),
      twitterDescription: seoValue(metadata, "twitter-description").slice(
        0,
        320,
      ),
      ...(validCustomSchemaJson(schema)
        ? { customSchemaJson: schema, customSchemaEnabled: false }
        : {}),
      categories: [],
      tags: [],
      templateId: null,
      templateOverrides: [],
      templateOrder: [],
      sections: sections.length
        ? sections
        : [
            {
              id: randomUUID(),
              type: "section",
              layout: "blank",
              width: "wide",
              spacing: "comfortable",
              background: "plain",
              anchor: "",
              hidden: false,
              columns: [
                {
                  id: randomUUID(),
                  blocks: [
                    {
                      id: randomUUID(),
                      type: "paragraph",
                      data: {
                        text: decodeEntities(str(post.post_excerpt)) || title,
                      },
                    },
                  ],
                },
              ],
            },
          ],
    }),
  );
  const pageLinksTo = str(metaValue(metadata, "_links_to")).trim() || null;
  const pageLinksToTarget =
    str(metaValue(metadata, "_links_to_target")).trim() || null;
  const source = {
    post: {
      id: post.ID,
      type: post.post_type,
      status: sourceStatus,
      title: post.post_title,
      slug: post.post_name,
      excerpt: post.post_excerpt,
      date: post.post_date,
      modified: post.post_modified,
      content: post.post_content,
      pageTemplate: metaValue(metadata, "_wp_page_template") ?? null,
      thumbnailId: metaValue(metadata, "_thumbnail_id") ?? null,
    },
    postMeta: safeMeta(metadata),
    termIds: record.termIds,
    acf: acf.map((block) => ({
      name: block.name,
      data: block.data,
      innerHtml: block.innerHtml,
    })),
    review: { unmappedFields },
  } satisfies Prisma.InputJsonObject;
  const sourceHash = createHash("sha256")
    .update(stableStringify(source))
    .digest("hex");
  return {
    content,
    source,
    sourceHash,
    sourceStatus,
    templateAssignment:
      str(metaValue(metadata, "_wp_page_template")).trim() || "service-default",
    pageLinksTo,
    pageLinksToTarget,
    unmappedFields,
  };
}

function postTerms(input: WordPressImportInput, postId: number) {
  const taxonomyIds = new Set(
    input.termTaxonomy
      .filter((term) => term.taxonomy === "service_type")
      .map((term) => num(term.term_taxonomy_id)),
  );
  const termIdByTaxonomy = new Map(
    input.termTaxonomy.map((term) => [
      num(term.term_taxonomy_id),
      num(term.term_id),
    ]),
  );
  return input.termRelationships
    .filter(
      (rel) =>
        num(rel.object_id) === postId &&
        taxonomyIds.has(num(rel.term_taxonomy_id)),
    )
    .map((rel) => termIdByTaxonomy.get(num(rel.term_taxonomy_id)))
    .filter((id): id is number => Number.isSafeInteger(id));
}

function localSource(
  record: WordPressSourceRecord,
  sourceSite: string,
  converted: ConvertedSource,
  importedDraftHash: string,
): Prisma.InputJsonObject {
  const id = num(record.post.ID);
  return {
    ...converted.source,
    sourceSite,
    sourceId: id,
    importedDraftHash,
  } as Prisma.InputJsonObject;
}

export async function importWordPressServices(
  userId: string,
  input: WordPressImportInput,
) {
  const site = input.sourceSite.trim().toLowerCase();
  if (!/^[a-z0-9.-]{1,190}$/.test(site))
    throw new AccessError(m.validation, 400, "SERVICE_IMPORT_SOURCE_INVALID");
  const attachments = attachmentMap(input.posts, input.postMeta);
  const servicePosts = input.records.map((record) => ({
    ...record,
    termIds: postTerms(input, num(record.post.ID)),
  }));
  const typeTaxonomies = input.termTaxonomy.filter(
    (term) => term.taxonomy === "service_type",
  );
  const typeIds = new Set(typeTaxonomies.map((term) => num(term.term_id)));
  const typeTerms = input.terms.filter((term) =>
    typeIds.has(num(term.term_id)),
  );
  const typeMetas = new Map<number, WordPressRow[]>();
  for (const item of input.termMeta) {
    const termId = num(item.term_id);
    typeMetas.set(termId, [...(typeMetas.get(termId) ?? []), item]);
  }
  const typeTaxonomyByTerm = new Map(
    typeTaxonomies.map((item) => [num(item.term_id), item]),
  );
  const typePositions = new Map([
    ["design", 0],
    ["developing", 1],
    ["seo-marketing", 2],
  ]);
  const menuPositions = new Map([
    ["design", 0],
    ["development", 1],
    ["marketing", 2],
  ]);
  const sortedTypes = typeTerms
    .slice()
    .sort(
      (a, b) =>
        (typePositions.get(str(a.slug)) ?? 100) -
        (typePositions.get(str(b.slug)) ?? 100),
    );
  const allIds = new Map<number, string>();
  const listingPosts = servicePosts.filter(
    (record) =>
      record.post.post_type === "service" &&
      record.post.post_status === "publish",
  );
  listingPosts.sort((a, b) => {
    const typeA = Math.min(
      ...a.termIds.map(
        (id) =>
          typePositions.get(
            str(input.terms.find((term) => num(term.term_id) === id)?.slug),
          ) ?? 100,
      ),
    );
    const typeB = Math.min(
      ...b.termIds.map(
        (id) =>
          typePositions.get(
            str(input.terms.find((term) => num(term.term_id) === id)?.slug),
          ) ?? 100,
      ),
    );
    return (
      typeA - typeB ||
      str(a.post.post_date).localeCompare(str(b.post.post_date)) ||
      num(a.post.ID) - num(b.post.ID)
    );
  });
  const listPositions = new Map(
    listingPosts.map((record, index) => [num(record.post.ID), index]),
  );
  const serviceBySlug = new Map(
    servicePosts
      .filter((record) => record.post.post_type === "service")
      .map((record) => [str(record.post.post_name), num(record.post.ID)]),
  );
  const menuRecords = input.posts.filter(
    (post) => post.post_type === "nav_menu_item",
  );
  const metaByPostId = new Map<number, WordPressRow[]>();
  for (const item of input.postMeta) {
    const postId = num(item.post_id);
    metaByPostId.set(postId, [...(metaByPostId.get(postId) ?? []), item]);
  }
  const termById = new Map(
    input.terms.map((term) => [num(term.term_id), term]),
  );
  const menuTerms = input.termTaxonomy
    .filter((term) => term.taxonomy === "nav_menu")
    .map((item) => {
      const termId = num(item.term_id);
      return { taxonomy: item, term: termById.get(termId) };
    })
    .filter((item) => item.term);
  const sourceMenuGroups = menuTerms
    .filter(
      (item) =>
        Number.isSafeInteger(input.menuLocations[str(item.term?.slug)]) &&
        menuPositions.has(str(item.term?.slug)),
    )
    .sort(
      (a, b) =>
        (menuPositions.get(str(a.term?.slug)) ?? 100) -
        (menuPositions.get(str(b.term?.slug)) ?? 100),
    );
  const summary = {
    created: 0,
    updated: 0,
    unchanged: 0,
    published: 0,
    drafts: 0,
    serviceTypes: 0,
    serviceTypesCreated: 0,
    serviceTypesUnchanged: 0,
    assignments: 0,
    headerMenuItems: 0,
    footerMenuItems: 0,
    linkedExistingPilot: false,
  };

  await db.$transaction(
    async (tx) => {
      await requirePermission(tx, userId, "cms.blog.edit");
      if (servicePosts.some((record) => record.post.post_status === "publish"))
        await requirePermission(tx, userId, "cms.blog.publish");
      const sourceTermIds = new Map<number, string>();
      for (const [position, item] of sortedTypes.entries()) {
        const termId = num(item.term_id),
          taxonomy = typeTaxonomyByTerm.get(termId),
          metadata = typeMetas.get(termId) ?? [];
        const frontId = num(metaValue(metadata, "front_image")),
          backId = num(metaValue(metadata, "back_blur_image"));
        const sourceHash = createHash("sha256")
          .update(
            stableStringify({
              term: item,
              taxonomy: taxonomy ?? null,
              meta: safeMeta(metadata),
            }),
          )
          .digest("hex");
        const source = {
          term: item,
          taxonomy: taxonomy ?? null,
          meta: safeMeta(metadata),
          sourceHash,
        } satisfies Prisma.InputJsonObject;
        const existing = await tx.serviceType.findFirst({
          where: { sourceSite: site, sourceId: termId },
        });
        if (
          existing &&
          str(
            (existing.source as Record<string, unknown> | null)?.sourceHash,
          ) === sourceHash
        ) {
          sourceTermIds.set(termId, existing.id);
          summary.serviceTypes++;
          summary.serviceTypesUnchanged++;
          continue;
        }
        const values = {
          name: decodeEntities(str(item.name)).slice(0, 120),
          slug: str(item.slug).slice(0, 120),
          description: decodeEntities(str(taxonomy?.description)).slice(
            0,
            60000,
          ),
          frontImage: attachments.get(frontId)?.url ?? null,
          backImage: attachments.get(backId)?.url ?? null,
          subtitle:
            str(metaValue(metadata, "subtitle")).slice(0, 12000) || null,
          source,
          sourceSite: site,
          sourceId: termId,
          position,
        };
        const saved = existing
          ? await tx.serviceType.update({
              where: { id: existing.id },
              data: values,
            })
          : await tx.serviceType.create({ data: values });
        sourceTermIds.set(termId, saved.id);
        summary.serviceTypes++;
        if (!existing) summary.serviceTypesCreated++;
      }
      for (const item of sortedTypes) {
        const termId = num(item.term_id),
          parentId = num(typeTaxonomyByTerm.get(termId)?.parent);
        const childId = sourceTermIds.get(termId),
          parent = sourceTermIds.get(parentId);
        if (childId)
          await tx.serviceType.update({
            where: { id: childId },
            data: { parentId: parent ?? null },
          });
      }

      for (const [position, record] of servicePosts.entries()) {
        const sourceId = num(record.post.ID);
        const converted = convertWordPressService(record, attachments);
        const existingSource = await tx.wordpressServiceSource.findUnique({
          where: { sourceSite_sourceId: { sourceSite: site, sourceId } },
        });
        const existingTarget = existingSource?.targetServiceId
          ? await tx.servicePage.findUnique({
              where: { id: existingSource.targetServiceId },
            })
          : record.post.post_type === "page" &&
              record.post.post_name === "b2b-website-design"
            ? await tx.servicePage.findUnique({
                where: { slug: "b2b-website-design" },
              })
            : null;
        if (
          existingSource &&
          existingSource.sourceHash === converted.sourceHash &&
          existingTarget
        ) {
          allIds.set(sourceId, existingTarget.id);
          summary.unchanged++;
          if (
            record.post.post_type === "page" &&
            record.post.post_name === "b2b-website-design"
          )
            summary.linkedExistingPilot = true;
          continue;
        }
        if (existingSource && !existingTarget)
          throw new AccessError(
            m.notFound,
            409,
            "SERVICE_SOURCE_TARGET_MISSING",
          );
        if (existingTarget && existingSource) {
          const previousSource = existingSource.source as Record<
            string,
            unknown
          >;
          const expectedDraftHash = str(previousSource.importedDraftHash);
          const currentDraftHash = createHash("sha256")
            .update(stableStringify(existingTarget.draft))
            .digest("hex");
          if (!expectedDraftHash || expectedDraftHash !== currentDraftHash) {
            throw new AccessError(
              m.conflict,
              409,
              "SERVICE_SOURCE_CHANGED_LOCAL_EDIT",
            );
          }
        }
        const collision = !existingTarget
          ? await tx.servicePage.findUnique({
              where: { slug: converted.content.slug },
            })
          : null;
        if (collision)
          throw new AccessError(
            m.duplicate,
            409,
            "SERVICE_IMPORT_SLUG_COLLISION",
          );
        const importedDraftHash = createHash("sha256")
          .update(stableStringify(converted.content))
          .digest("hex");
        const sourceData = localSource(
          record,
          site,
          converted,
          importedDraftHash,
        );
        const id = existingTarget?.id;
        const baseData = {
          title: converted.content.title,
          slug: converted.content.slug,
          draft: converted.content as Prisma.InputJsonValue,
          templateAssignment: converted.templateAssignment,
          pageLinksTo: converted.pageLinksTo,
          pageLinksToTarget: converted.pageLinksToTarget,
          showOnListing:
            record.post.post_type === "service" &&
            record.post.post_status === "publish",
          listingPosition: listPositions.get(sourceId) ?? position,
        };
        const page = existingTarget
          ? await tx.servicePage.update({
              where: { id },
              data: { ...baseData, version: { increment: 1 } },
            })
          : await tx.servicePage.create({
              data: { ...baseData, createdById: userId },
            });
        allIds.set(sourceId, page.id);
        if (
          record.post.post_type === "page" &&
          record.post.post_name === "b2b-website-design"
        )
          summary.linkedExistingPilot = !!existingTarget;

        await tx.serviceTypeAssignment.deleteMany({
          where: { serviceId: page.id },
        });
        for (const [assignmentPosition, termId] of record.termIds.entries()) {
          const serviceTypeId = sourceTermIds.get(termId);
          if (!serviceTypeId) continue;
          await tx.serviceTypeAssignment.create({
            data: {
              serviceId: page.id,
              serviceTypeId,
              position: assignmentPosition,
            },
          });
          summary.assignments++;
        }

        const shouldPublish = converted.sourceStatus === "publish";
        if (
          shouldPublish &&
          (!existingSource ||
            existingSource.sourceStatus !== "publish" ||
            existingSource.sourceHash !== converted.sourceHash)
        ) {
          assertResolvedImages(converted.content.sections);
          publishBlogContent.parse(converted.content);
          const revision = await tx.serviceRevision.create({
            data: {
              serviceId: page.id,
              actorId: null,
              content: converted.content as Prisma.InputJsonValue,
            },
          });
          await tx.servicePage.update({
            where: { id: page.id },
            data: {
              publishedRevisionId: revision.id,
              firstPublishedAt:
                page.firstPublishedAt ??
                new Date(str(record.post.post_date) || Date.now()),
            },
          });
          summary.published++;
        } else if (!shouldPublish && page.publishedRevisionId) {
          await tx.servicePage.update({
            where: { id: page.id },
            data: { publishedRevisionId: null },
          });
          summary.drafts++;
        } else if (!shouldPublish) summary.drafts++;

        const sourceValues = {
          sourceType: str(record.post.post_type),
          sourceStatus: converted.sourceStatus,
          sourceHash: converted.sourceHash,
          targetServiceId: page.id,
          source: sourceData,
        };
        if (existingSource)
          await tx.wordpressServiceSource.update({
            where: { sourceSite_sourceId: { sourceSite: site, sourceId } },
            data: sourceValues,
          });
        else
          await tx.wordpressServiceSource.create({
            data: { sourceSite: site, sourceId, ...sourceValues },
          });
        await tx.auditEvent.create({
          data: {
            actor: userId,
            action: "service.wordpress_imported",
            target: page.id,
            details: {
              sourceSite: site,
              sourceId,
              sourceType: str(record.post.post_type),
              sourceStatus: converted.sourceStatus,
              sourceHash: converted.sourceHash,
            },
          },
        });
        if (existingTarget) summary.updated++;
        else summary.created++;
      }

      for (const menu of sourceMenuGroups) {
        const menuTaxonomyId = num(menu.taxonomy.term_taxonomy_id),
          menuId = num(menu.term?.term_id);
        const sourceLocationKey = str(menu.term?.slug);
        const menuPosition = menuPositions.get(sourceLocationKey) ?? 100;
        if (input.menuLocations[sourceLocationKey] !== menuId) continue;
        const menuItems = input.termRelationships
          .filter((rel) => num(rel.term_taxonomy_id) === menuTaxonomyId)
          .map((rel) =>
            menuRecords.find((post) => num(post.ID) === num(rel.object_id)),
          )
          .filter((post): post is WordPressRow => !!post)
          .sort(
            (a, b) =>
              num(a.menu_order) - num(b.menu_order) || num(a.ID) - num(b.ID),
          );
        for (const location of ["HEADER_SERVICES"]) {
          const groupKey = str(menu.term?.slug);
          const existingGroup = await tx.serviceNavigationGroup.findFirst({
            where: { location, sourceSite: site, sourceMenuId: menuId },
          });
          const group =
            existingGroup ??
            (await tx.serviceNavigationGroup.create({
              data: {
                location,
                sourceSite: site,
                sourceMenuId: menuId,
                sourceLocationKey,
                key: groupKey,
                label: decodeEntities(str(menu.term?.name)).slice(0, 120),
                position: menuPosition,
              },
            }));
          for (const item of menuItems) {
            const itemMeta = metaByPostId.get(num(item.ID)) ?? [];
            const targetType = str(metaValue(itemMeta, "_menu_item_object"));
            const targetId = num(metaValue(itemMeta, "_menu_item_object_id"));
            const targetPost = input.posts.find(
              (post) => num(post.ID) === targetId,
            );
            let serviceSourceId = targetType === "service" ? targetId : 0;
            if (!serviceSourceId && targetPost?.post_type === "page")
              serviceSourceId =
                serviceBySlug.get(str(targetPost.post_name)) ?? 0;
            if (!serviceSourceId && targetType === "custom") {
              const path = (() => {
                try {
                  return (
                    new URL(str(metaValue(itemMeta, "_menu_item_url"))).pathname
                      .split("/")
                      .filter(Boolean)
                      .at(-1) ?? ""
                  );
                } catch {
                  return "";
                }
              })();
              serviceSourceId = serviceBySlug.get(path) ?? 0;
            }
            const serviceId = allIds.get(serviceSourceId);
            if (!serviceId) continue;
            const existingItem = await tx.serviceNavigationItem.findFirst({
              where: { location, serviceId },
            });
            if (existingItem) continue;
            const label =
              decodeEntities(str(item.post_title)).trim() ||
              decodeEntities(str(targetPost?.post_title)).trim() ||
              "Service";
            await tx.serviceNavigationItem.create({
              data: {
                location,
                serviceId,
                groupId: group.id,
                label: label.slice(0, 200),
                position: num(item.menu_order),
                visible: true,
                sourceSite: site,
                sourceMenuItemId: num(item.ID),
                sourceTargetType:
                  targetType || str(targetPost?.post_type) || null,
                sourceTargetId: targetId || null,
                sourceUrl: str(metaValue(itemMeta, "_menu_item_url")) || null,
              },
            });
            summary.headerMenuItems++;
          }
        }
        const footer = menuTerms.find(
          (item) => item.term?.slug === "footer-menu",
        );
        const footerMenuId = input.menuLocations["footer-menu"];
        if (footer && footerMenuId === num(footer.taxonomy.term_id)) {
          const existingFooter = await tx.serviceNavigationGroup.findFirst({
            where: {
              location: "FOOTER_SERVICES",
              sourceSite: site,
              sourceMenuId: footerMenuId,
            },
          });
          if (!existingFooter) {
            await tx.serviceNavigationGroup.create({
              data: {
                location: "FOOTER_SERVICES",
                key: "footer-menu",
                label: decodeEntities(str(footer.term?.name)).slice(0, 120),
                position: 0,
                sourceSite: site,
                sourceLocationKey: "footer-menu",
                sourceMenuId: footerMenuId,
              },
            });
          }
        }
      }
    },
    { maxWait: 10000, timeout: 60000 },
  );

  return {
    ...summary,
    sourceRecords: servicePosts.length,
    sourceStatusCounts: servicePosts.reduce<Record<string, number>>(
      (counts, record) => {
        const status = str(record.post.post_status) || "unknown";
        counts[status] = (counts[status] ?? 0) + 1;
        return counts;
      },
      {},
    ),
    sourceContentTypeCounts: servicePosts.reduce<Record<string, number>>(
      (counts, record) => {
        const type = str(record.post.post_type) || "unknown";
        counts[type] = (counts[type] ?? 0) + 1;
        return counts;
      },
      {},
    ),
    sourceTypes: sortedTypes.map((term) => ({
      id: num(term.term_id),
      name: decodeEntities(str(term.name)),
      slug: str(term.slug),
    })),
  };
}

export function previewWordPressServices(input: WordPressImportInput) {
  const attachments = attachmentMap(input.posts, input.postMeta);
  const records = input.records.map((record) => ({
    ...record,
    termIds: postTerms(input, num(record.post.ID)),
  }));
  const conversions = records.map((record) => {
    const converted = convertWordPressService(record, attachments);
    if (converted.sourceStatus === "publish") {
      assertResolvedImages(converted.content.sections);
      publishBlogContent.parse(converted.content);
    }
    const blocks = converted.content.sections.flatMap((section) =>
      section.columns.flatMap((column) => column.blocks),
    );
    return {
      wordpressId: num(record.post.ID),
      sourceType: str(record.post.post_type),
      status: converted.sourceStatus,
      title: converted.content.title,
      slug: converted.content.slug,
      serviceTypeIds: record.termIds,
      sectionCount: converted.content.sections.length,
      blockCount: blocks.length,
      imageCount: blocks.filter((block) => block.type === "image").length,
      ctaCount: blocks.filter((block) => block.type === "button").length,
      unmappedFieldCount: converted.unmappedFields.length,
      pageLinksTo: converted.pageLinksTo,
    };
  });
  return {
    records: conversions,
    statusCounts: conversions.reduce<Record<string, number>>(
      (counts, record) => {
        counts[record.status] = (counts[record.status] ?? 0) + 1;
        return counts;
      },
      {},
    ),
    contentTypeCounts: conversions.reduce<Record<string, number>>(
      (counts, record) => {
        counts[record.sourceType] = (counts[record.sourceType] ?? 0) + 1;
        return counts;
      },
      {},
    ),
    referencedAttachments: attachments.size,
    menuLocations: input.menuLocations,
  };
}

export function sourceAttachmentCount(
  posts: WordPressRow[],
  metadata: WordPressRow[],
) {
  return attachmentMap(posts, metadata).size;
}
