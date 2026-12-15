import { z } from "zod";
import { messages as m } from "../../lib/messages.ts";
import { isImageSource } from "./blog-image-source.ts";

export const safeLink = z
  .string()
  .max(1000)
  .refine((value) => {
    if (/^\/(?!\/)[^\\\s]*$/.test(value) || /^#[a-z][a-z0-9-]*$/.test(value))
      return true;
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !/[\s\\]/.test(value)
      );
    } catch {
      return false;
    }
  }, m.urlInvalid);
export const safeTextLink = z
  .string()
  .max(1000)
  .refine(
    (value) =>
      safeLink.safeParse(value).success ||
      /^mailto:[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value),
    m.textLinkInvalid,
  );
export const blogSidebar = z
  .object({
    visible: z.boolean(),
    social: z
      .object({
        visible: z.boolean(),
        links: z
          .array(
            z
              .object({
                label: z.string().max(50),
                url: z.union([z.literal(""), safeLink]),
              })
              .strict(),
          )
          .max(12),
      })
      .strict(),
    cta: z
      .object({
        visible: z.boolean(),
        title: z.string().max(120),
        description: z.string().max(400),
        buttonLabel: z.string().max(80),
        buttonUrl: z.union([z.literal(""), safeLink]),
      })
      .strict(),
  })
  .strict();
export type BlogSidebar = z.infer<typeof blogSidebar>;
export const defaultBlogSidebar: BlogSidebar = {
  visible: true,
  social: {
    visible: true,
    links: [
      { label: "Behance", url: "https://www.behance.net/rrbthe1" },
      { label: "Dribbble", url: "https://dribbble.com/thefinchdesign" },
      {
        label: "LinkedIn",
        url: "https://www.linkedin.com/company/thefinch-design-studio",
      },
      { label: "Instagram", url: "https://www.instagram.com/thefinchdesign" },
    ],
  },
  cta: {
    visible: true,
    title: "Have a project in mind?",
    description: "Let’s create something great together.",
    buttonLabel: "Let’s talk",
    buttonUrl: "https://thefinch.design/contact-us/",
  },
};
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,192}$/);
const text = z.string().max(12000, m.textRequired);
const imageVariant = z
  .object({
    src: z
      .string()
      .regex(
        /^\/blog-media\/upload-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,
      ),
    width: z.number().int().min(1).max(12000),
  })
  .strict();
const image = z
  .object({
    src: z.string().max(1000).refine(isImageSource, m.imageInvalid),
    alt: z.string().max(300, m.imageAlt),
    caption: z.string().max(500).default(""),
    href: z.union([z.literal(""), safeLink]).optional(),
    size: z.enum(["small", "medium", "large", "full"]).optional(),
    alignment: z.enum(["left", "center", "right"]).optional(),
    unresolvedSource: z.string().max(1000).optional(),
    variants: z.array(imageVariant).max(20).optional(),
  })
  .strict();
const socialImage = z
  .object({
    src: z.string().max(1000).refine(isImageSource, m.imageInvalid),
    alt: z.string().max(300, m.imageAlt),
  })
  .strict();
export function validCustomSchemaJson(value: string) {
  if (!value || value.length > 20000) return false;
  try {
    const root: unknown = JSON.parse(value);
    if (!root || typeof root !== "object" || Array.isArray(root)) return false;
    const fields = root as Record<string, unknown>,
      type = fields["@type"],
      hasType = Object.prototype.hasOwnProperty.call(fields, "@type");
    if (fields["@context"] !== "https://schema.org") return false;
    if (
      !hasType &&
      (!Array.isArray(fields["@graph"]) || !fields["@graph"].length)
    )
      return false;
    if (
      hasType &&
      !(
        (typeof type === "string" && type.length > 0) ||
        (Array.isArray(type) &&
          type.length > 0 &&
          type.every((item) => typeof item === "string" && item.length > 0))
      )
    )
      return false;
    let nodes = 0;
    const safe = (item: unknown, depth: number): boolean => {
      if (++nodes > 2000 || depth > 12) return false;
      if (
        item === null ||
        typeof item === "boolean" ||
        typeof item === "number"
      )
        return typeof item !== "number" || Number.isFinite(item);
      if (typeof item === "string")
        return !/^\s*(?:javascript|data):/i.test(item);
      if (Array.isArray(item))
        return (
          item.length <= 500 && item.every((value) => safe(value, depth + 1))
        );
      if (typeof item !== "object") return false;
      return Object.entries(item).every(
        ([key, child]) =>
          !["__proto__", "constructor", "prototype"].includes(key) &&
          (key !== "@context" || child === "https://schema.org") &&
          safe(child, depth + 1),
      );
    };
    return safe(root, 0);
  } catch {
    return false;
  }
}
const paragraph = z.object({
  type: z.literal("paragraph"),
  data: z.object({ text }).strict(),
});
const header = z.object({
  type: z.literal("header"),
  data: z.object({ text, level: z.number().int().min(2).max(6) }).strict(),
});
const quote = z.object({
  type: z.literal("quote"),
  data: z.object({ text, caption: z.string().max(300).default("") }).strict(),
});
const listData = z.object({
  items: z.array(text).min(1).max(30),
  style: z.enum(["ordered", "unordered", "badges"]),
  depth: z.array(z.number().int().min(0).max(5)).min(1).max(30).optional(),
});
const list = z.object({
  type: z.literal("list"),
  data: listData
    .strict()
    .refine(
      (value) => !value.depth || value.depth.length === value.items.length,
      m.contentInvalid,
    ),
});
const imageBlock = z.object({ type: z.literal("image"), data: image });
const cta = z.object({
  type: z.literal("cta"),
  data: z
    .object({
      label: z.string().max(100),
      href: z.union([z.literal(""), safeLink]),
      tone: z.enum(["primary", "outline"]),
    })
    .strict(),
});
export const blogTypography = z
  .object({
    font: z.enum(["brand", "serif", "mono"]).optional(),
    size: z.number().int().min(10).max(72).optional(),
    weight: z.enum(["regular", "medium", "semibold", "bold"]).optional(),
    lineHeight: z.number().min(0.8).max(3).optional(),
    letterSpacing: z.number().min(-2).max(10).optional(),
    alignment: z.enum(["left", "center", "right"]).optional(),
    textColor: z
      .string()
      .regex(/^#[a-fA-F0-9]{6}$/, m.colorInvalid)
      .optional(),
    backgroundColor: z
      .string()
      .regex(/^#[a-fA-F0-9]{6}$/, m.colorInvalid)
      .optional(),
    margin: z.number().int().min(0).max(80).optional(),
    padding: z.number().int().min(0).max(80).optional(),
  })
  .strict();
const typographyField = { typography: blogTypography.optional() };
const legacyBlock = z.discriminatedUnion("type", [
  paragraph,
  header,
  quote,
  list,
  imageBlock,
  cta,
]);
const animation = z
  .object({
    preset: z.enum(["none", "fade-up", "fade-in", "slide-left", "slide-right", "scale-in"]),
    delay: z.number().int().min(0).max(2000).optional(),
    once: z.boolean().optional(),
  })
  .strict();
const leaf = { id, hidden: z.boolean().optional(), animation: animation.optional() };
export const blogBlock = z.discriminatedUnion("type", [
  paragraph
    .extend(leaf)
    .extend({ data: paragraph.shape.data.extend(typographyField) }),
  header
    .extend(leaf)
    .extend({ data: header.shape.data.extend(typographyField) }),
  quote.extend(leaf).extend({ data: quote.shape.data.extend(typographyField) }),
  list.extend(leaf).extend({
    data: listData
      .extend(typographyField)
      .strict()
      .refine(
        (value) => !value.depth || value.depth.length === value.items.length,
        m.contentInvalid,
      ),
  }),
  imageBlock.extend(leaf),
  z.object({
    ...leaf,
    type: z.literal("checklist"),
    data: z
      .object({
        items: z
          .array(z.object({ text, checked: z.boolean() }).strict())
          .min(1)
          .max(30),
      })
      .strict(),
  }),
  z.object({
    ...leaf,
    type: z.literal("table"),
    data: z
      .object({
        rows: z
          .array(z.array(z.string().max(4000)).min(1).max(12))
          .min(1)
          .max(30),
        withHeadings: z.boolean(),
      })
      .strict()
      .refine(
        (value) =>
          value.rows.every((row) => row.length === value.rows[0].length),
        m.tableInvalid,
      ),
  }),
  z.object({
    ...leaf,
    type: z.literal("button"),
    data: cta.shape.data
      .extend({ alignment: z.enum(["left", "center", "right"]) })
      .strict(),
  }),
  z.object({
    ...leaf,
    type: z.literal("callout"),
    data: z
      .object({
        text,
        tone: z.enum(["info", "success", "warning"]),
        label: z.string().max(80).optional(),
        ribbonColor: z
          .string()
          .regex(/^#[a-fA-F0-9]{6}$/, m.colorInvalid)
          .optional(),
        backgroundColor: z
          .string()
          .regex(/^#[a-fA-F0-9]{6}$/, m.colorInvalid)
          .optional(),
        margin: z.number().int().min(0).max(64).optional(),
        padding: z.number().int().min(0).max(64).optional(),
      })
      .strict(),
  }),
  z.object({
    ...leaf,
    type: z.literal("html"),
    data: z.object({ html: z.string().max(60000, m.htmlLimit) }).strict(),
  }),
  z.object({
    ...leaf,
    type: z.literal("toc"),
    data: z.object({ title: z.string().trim().min(1).max(100) }).strict(),
  }),
  z.object({
    ...leaf,
    type: z.literal("divider"),
    data: z.object({}).strict(),
  }),
  z.object({
    ...leaf,
    type: z.literal("faq"),
    data: z.object({ question: z.string().max(300), answer: text }).strict(),
  }),
  z.object({
    ...leaf,
    type: z.literal("binding"),
    data: z
      .object({
        field: z.enum(["title", "featuredImage", "author", "content"]),
      })
      .strict(),
  }),
]);
export const sectionLayouts = [
  "blank",
  "columns",
  "cards",
  "feature-cards",
  "gallery",
  "faq",
  "cta",
  "image-text",
  "callouts",
  "solution",
  "facts",
  "process",
  "cards-two",
  "hero",
  "showcase",
  "banner",
  "banner-cta",
  "outcomes",
  "toc",
] as const;
export const sectionColumns = (layout: string) =>
  layout === "process"
    ? 5
    : ["facts", "cards-two", "showcase"].includes(layout)
      ? 4
      : ["columns", "image-text"].includes(layout)
        ? 2
        : ["cards", "feature-cards", "gallery"].includes(layout)
          ? 3
          : 1;
const featureCardsOptions = z
  .object({
    desktopColumns: z.number().int().min(2).max(4),
    phoneColumns: z.number().int().min(1).max(2),
    imageShape: z.enum(["square", "landscape", "portrait"]),
    imageFit: z.enum(["cover", "contain"]),
  })
  .strict();
export const blogSection = z
  .object({
    id,
    type: z.literal("section"),
    layout: z.enum(sectionLayouts),
    width: z.enum(["article", "wide", "full"]),
    spacing: z.enum(["compact", "comfortable", "spacious"]),
    background: z.enum(["plain", "muted", "brand", "dark"]),
    featureCards: featureCardsOptions.optional(),
    imagePosition: z.enum(["left", "right"]).optional(),
    mobileOrder: z.enum(["text-first", "image-first"]).optional(),
    spacingTop: z.number().int().min(0).max(160).optional(),
    spacingBottom: z.number().int().min(0).max(160).optional(),
    animation: animation.optional(),
    responsiveOverrides: z
      .object({
        desktop: z
          .object({
            visible: z.boolean().optional(),
            stacking: z.enum(["default", "front", "back"]).optional(),
          })
          .strict()
          .optional(),
        tablet: z
          .object({
            visible: z.boolean().optional(),
            stacking: z.enum(["default", "front", "back"]).optional(),
          })
          .strict()
          .optional(),
        mobile: z
          .object({
            visible: z.boolean().optional(),
            stacking: z.enum(["default", "front", "back"]).optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    anchor: z
      .string()
      .max(80)
      .regex(/^(?:[a-z][a-z0-9]*(?:-[a-z0-9]+)*)?$/, m.sectionInvalid),
    hidden: z.boolean().default(false),
    shared: z
      .object({
        designId: z.string().min(1).max(40),
        mode: z.enum(["inherit", "custom"]),
      })
      .strict()
      .optional(),
    columns: z
      .array(z.object({ id, blocks: z.array(blogBlock).max(300) }).strict())
      .min(1)
      .max(5),
  })
  .strict();
export const categoryReference = z
  .object({
    id: z.string().min(1).max(40),
    name: z.string().max(80),
    slug: z.string().max(100),
  })
  .strict();
const metadata = z.object({
  title: z.string().max(200, m.titleRequired),
  slug: z
    .string()
    .max(160, m.slugInvalid)
    .regex(/^(?:[a-z0-9]+(?:-[a-z0-9]+)*)?$/, m.slugInvalid),
  excerpt: z.string().max(600),
  author: z.string().max(120, m.authorRequired),
  featuredImage: z.union([image, z.null()]),
  seoTitle: z.string().max(200),
  metaDescription: z.string().max(320),
  focusKeyphrase: z.string().max(200).optional(),
  socialTitle: z.string().max(200).optional(),
  socialDescription: z.string().max(320).optional(),
  schemaEnabled: z.boolean().optional(),
  openGraphTitle: z.string().max(200).optional(),
  openGraphDescription: z.string().max(320).optional(),
  openGraphImage: z.union([socialImage, z.null()]).optional(),
  twitterTitle: z.string().max(200).optional(),
  twitterDescription: z.string().max(320).optional(),
  twitterImage: z.union([socialImage, z.null()]).optional(),
  customSchemaJson: z.string().max(20000).optional(),
  customSchemaEnabled: z.boolean().optional(),
  sidebarOverride: blogSidebar.optional(),
  categories: z.array(categoryReference).max(20).default([]),
  tags: z.array(z.string().trim().min(1).max(50)).max(30).default([]),
  templateId: z.string().min(1).max(40).nullable().default(null),
  templateOverrides: z
    .array(
      z
        .object({
          sectionId: z.string().min(1).max(192),
          section: blogSection.optional(),
          hidden: z.boolean().optional(),
        })
        .strict(),
    )
    .max(40)
    .default([]),
  templateOrder: z.array(z.string().min(1).max(192)).max(80).default([]),
  theme: z
    .object({
      templateId: z.string(),
      revisionId: z.string().nullable(),
      sections: z.array(blogSection).max(80),
      sidebar: blogSidebar.optional(),
    })
    .strict()
    .optional(),
});
export const versionedBlogContent = metadata
  .extend({
    schemaVersion: z.literal(2),
    sections: z.array(blogSection).max(40),
  })
  .strict()
  .superRefine((content, context) => {
    const ids = new Set<string>(),
      anchors = new Set<string>();
    let count = 0;
    for (const section of content.sections) {
      if (section.shared && section.id.length > 64)
        context.addIssue({
          code: "custom",
          path: ["sections"],
          message: m.sectionInvalid,
        });
      for (const value of [
        section.id,
        ...section.columns.flatMap((column) => [
          column.id,
          ...column.blocks.map((block) => block.id),
        ]),
      ]) {
        if (ids.has(value))
          context.addIssue({
            code: "custom",
            path: ["sections"],
            message: m.sectionInvalid,
          });
        ids.add(value);
      }
      if (section.anchor && anchors.has(section.anchor))
        context.addIssue({
          code: "custom",
          path: ["sections"],
          message: m.sectionInvalid,
        });
      if (section.anchor) anchors.add(section.anchor);
      const expected = sectionColumns(section.layout);
      if (section.columns.length !== expected)
        context.addIssue({
          code: "custom",
          path: ["sections"],
          message: m.sectionInvalid,
        });
      if (section.layout !== "feature-cards" && section.featureCards)
        context.addIssue({
          code: "custom",
          path: ["sections"],
          message: m.sectionInvalid,
        });
      count += section.columns.reduce(
        (sum, column) => sum + column.blocks.length,
        0,
      );
      if (
        section.columns.some((column) =>
          column.blocks.some((block) => block.type === "binding"),
        )
      )
        context.addIssue({
          code: "custom",
          path: ["sections"],
          message: m.sectionInvalid,
        });
    }
    if (count > 300)
      context.addIssue({
        code: "custom",
        path: ["sections"],
        message: m.contentInvalid,
      });
    if (
      new Set(content.categories.map((category) => category.id)).size !==
      content.categories.length
    )
      context.addIssue({
        code: "custom",
        path: ["categories"],
        message: m.categoryMissing,
      });
    if (
      content.customSchemaEnabled &&
      !validCustomSchemaJson(content.customSchemaJson ?? "")
    )
      context.addIssue({
        code: "custom",
        path: ["customSchemaJson"],
        message: m.schemaJsonInvalid,
      });
  });
const legacyContent = metadata
  .extend({
    schemaVersion: z.literal(1),
    blocks: z.array(legacyBlock).min(1).max(300),
  })
  .strict()
  .superRefine((content, context) => {
    if (
      content.customSchemaEnabled &&
      !validCustomSchemaJson(content.customSchemaJson ?? "")
    )
      context.addIssue({
        code: "custom",
        path: ["customSchemaJson"],
        message: m.schemaJsonInvalid,
      });
  });
export const blogContent = z
  .preprocess(
    (value) =>
      typeof value === "object" && value && !("schemaVersion" in value)
        ? { ...value, schemaVersion: 1 }
        : value,
    z.discriminatedUnion("schemaVersion", [
      versionedBlogContent,
      legacyContent,
    ]),
  )
  .transform((content): z.output<typeof versionedBlogContent> => {
    if (content.schemaVersion === 2) return content;
    const { blocks, schemaVersion: _schemaVersion, ...fields } = content;
    return {
      ...fields,
      schemaVersion: 2 as const,
      sections: [
        {
          id: "legacy-section",
          type: "section" as const,
          layout: "blank" as const,
          width: "article" as const,
          spacing: "comfortable" as const,
          background: "plain" as const,
          anchor: "",
          hidden: false,
          columns: [
            {
              id: "legacy-column",
              blocks: blocks.map((block, index) =>
                block.type === "cta"
                  ? {
                      id: `legacy-block-${index}`,
                      type: "button" as const,
                      data: { ...block.data, alignment: "left" as const },
                    }
                  : { ...block, id: `legacy-block-${index}` },
              ),
            },
          ],
        },
      ],
    };
  });
export const saveBlog = z
  .object({ content: blogContent, version: z.number().int().min(0) })
  .strict();
export const blogAction = z
  .object({
    version: z.number().int().min(0),
    revisionId: z.string().min(1).max(40).optional(),
    scheduledAt: z.string().datetime().optional(),
  })
  .strict();
export const blogQuery = z
  .object({
    q: z.string().trim().max(100).default(""),
    status: z
      .enum(["all", "draft", "published", "scheduled", "trash"])
      .default("all"),
    page: z.coerce.number().int().min(1).max(10000).default(1),
  })
  .strict();
export const blogListQuery = blogQuery.extend({
  category: z.string().max(40).default(""),
  tag: z.string().max(50).default(""),
  author: z.string().max(120).default(""),
  month: z
    .string()
    .regex(/^(?:\d{4}-(?:0[1-9]|1[0-2]))?$/)
    .default(""),
  sort: z.enum(["manual", "newest", "oldest", "title"]).default("manual"),
});
export const reorderBlogInput = z
  .object({
    id: z.string().min(1).max(40),
    direction: z.enum(["up", "down"]),
    version: z.number().int().min(0),
  })
  .strict();
export const blogImportInput = z
  .object({
    source: z
      .string()
      .min(1, m.importEmpty)
      .max(100000, m.importLimit)
      .refine((value) => value.trim().length > 0, m.importEmpty),
    format: z.enum(["html", "text"]).default("html"),
  })
  .strict();
export const categoryInput = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, m.categoryName)
      .max(80, m.categoryName)
      .refine(
        (value) => /[a-z0-9]/i.test(value.normalize("NFKD")),
        m.categoryName,
      ),
  })
  .strict();
export type BlogContent = z.output<typeof blogContent>;
export type BlogBlock = z.infer<typeof blogBlock>;
export type BlogSection = z.infer<typeof blogSection>;
export type BlogTypography = z.infer<typeof blogTypography>;
export type Category = z.infer<typeof categoryReference>;
export const flatBlocks = (content: BlogContent) =>
  content.sections.flatMap((section) =>
    section.columns.flatMap((column) => column.blocks),
  );
