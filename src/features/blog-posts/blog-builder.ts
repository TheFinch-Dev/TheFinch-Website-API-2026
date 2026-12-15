import {
  sectionColumns,
  type BlogBlock,
  type BlogContent,
  type BlogSection,
} from "./blog-validation.ts";
import { calloutPalette } from "./blog-color.ts";

export const blockLibrary = [
  {
    type: "paragraph",
    name: "Paragraph",
    description: "Write rich text and links",
    icon: "text",
  },
  {
    type: "header",
    name: "Heading",
    description: "Give the article structure",
    icon: "heading",
  },
  {
    type: "list",
    name: "Bulleted List",
    description: "Bullets or numbered steps",
    icon: "list",
  },
  {
    type: "list",
    name: "Numbered List",
    description: "Ordered writing steps",
    icon: "list",
    listStyle: "ordered",
  },
  {
    type: "checklist",
    name: "Checklist",
    description: "Editable tasks and check marks",
    icon: "list",
  },
  {
    type: "table",
    name: "Table",
    description: "Editable rows, columns and header cells",
    icon: "table",
  },
  {
    type: "image",
    name: "Image",
    description: "Artwork with a description",
    icon: "image",
  },
  {
    type: "quote",
    name: "Quote",
    description: "A quotation and attribution",
    icon: "quote",
  },
  {
    type: "callout",
    name: "Callout",
    description: "Highlight useful information",
    icon: "callout",
  },
  {
    type: "button",
    name: "Button",
    description: "Link to a page or website",
    icon: "button",
  },
  {
    type: "divider",
    name: "Divider",
    description: "Separate related ideas",
    icon: "divider",
  },
  {
    type: "html",
    name: "Custom HTML",
    description: "Paste tables and approved HTML; edit or preview",
    icon: "code",
  },
  {
    type: "toc",
    name: "Table of contents",
    description: "Links to anchored article sections",
    icon: "list",
  },
] as const;
export const sectionLibrary = [
  {
    layout: "blank",
    name: "Blank section",
    description: "Start with your own content",
    cells: 1,
  },
  {
    layout: "columns",
    name: "Two columns",
    description: "Text, images or a paired layout",
    cells: 2,
  },
  {
    layout: "cards",
    name: "Card grid",
    description: "Three editable content cards",
    cells: 3,
  },
  {
    layout: "feature-cards",
    name: "Feature cards",
    description: "Three image-led cards with title, text, and optional links",
    cells: 3,
  },
  {
    layout: "gallery",
    name: "Gallery",
    description: "A responsive image grid",
    cells: 3,
  },
  {
    layout: "faq",
    name: "FAQ",
    description: "Questions and expandable answers",
    cells: 1,
  },
  {
    layout: "cta",
    name: "CTA section",
    description: "A clear next step for readers",
    cells: 1,
  },
  {
    layout: "image-text",
    name: "Image + Text",
    description: "An image, message and button",
    cells: 2,
  },
  {
    layout: "callouts",
    name: "Challenge / Solution / Values",
    description: "Three independently styled editable ribbon rows",
    cells: 1,
  },
  {
    layout: "solution",
    name: "Solution + media",
    description: "Heading, topic chips, image and callout rows",
    cells: 1,
  },
  {
    layout: "facts",
    name: "Project facts",
    description: "Four labelled facts in one responsive row",
    cells: 4,
  },
  {
    layout: "process",
    name: "Process timeline",
    description: "Five numbered steps from discovery to delivery",
    cells: 5,
  },
  {
    layout: "cards-two",
    name: "Card grid · 2 columns",
    description: "Four image and text cards in two rows",
    cells: 4,
  },
  {
    layout: "hero",
    name: "Hero + media",
    description: "Intro heading, summary and full-width artwork",
    cells: 1,
  },
  {
    layout: "showcase",
    name: "Media showcase",
    description: "Full-width and paired image layout",
    cells: 4,
  },
  {
    layout: "banner",
    name: "Highlight banner",
    description: "A dark feature or project milestone panel",
    cells: 1,
  },
  {
    layout: "banner-cta",
    name: "Banner CTA",
    description: "Heading, message and primary action on dark",
    cells: 1,
  },
  {
    layout: "outcomes",
    name: "Outcomes list",
    description: "Labelled outcomes with concise supporting text",
    cells: 1,
  },
  {
    layout: "toc",
    name: "On this page",
    description: "Automatic table of contents for section anchors",
    cells: 1,
  },
] as const;
export type Selection = {
  sectionId: string;
  columnId?: string;
  blockId?: string;
  scope?: "template" | "content";
};
export const newId = () => crypto.randomUUID();
export function createBlock(
  type: BlogBlock["type"],
  listStyle: "ordered" | "unordered" = "unordered",
): BlogBlock {
  const id = newId();
  switch (type) {
    case "header":
      return { id, type, data: { text: "", level: 2 } };
    case "paragraph":
      return { id, type, data: { text: "" } };
    case "quote":
      return { id, type, data: { text: "", caption: "" } };
    case "list":
      return { id, type, data: { items: [""], style: listStyle } };
    case "checklist":
      return { id, type, data: { items: [{ text: "", checked: false }] } };
    case "table":
      return {
        id,
        type,
        data: {
          rows: [
            ["Column 1", "Column 2"],
            ["", ""],
          ],
          withHeadings: true,
        },
      };
    case "image":
      return { id, type, data: { src: "", alt: "", caption: "" } };
    case "button":
      return {
        id,
        type,
        data: {
          label: "Explore articles",
          href: "/blog",
          tone: "primary",
          alignment: "left",
        },
      };
    case "callout":
      return { id, type, data: { text: "", tone: "info" } };
    case "divider":
      return { id, type, data: {} };
    case "faq":
      return { id, type, data: { question: "", answer: "" } };
    case "binding":
      return { id, type, data: { field: "content" } };
    case "html":
      return { id, type, data: { html: "" } };
    case "toc":
      return { id, type, data: { title: "On this page" } };
  }
}
export function createSection(layout: BlogSection["layout"]): BlogSection {
  const count = sectionColumns(layout);
  const section: BlogSection = {
    id: newId(),
    type: "section",
    layout,
    width: layout === "blank" ? "article" : "wide",
    spacing: "comfortable",
    background: layout === "cta" ? "brand" : "plain",
    anchor: "",
    hidden: false,
    columns: Array.from({ length: count }, () => ({
      id: newId(),
      blocks:
        layout === "faq"
          ? [createBlock("faq")]
          : layout === "cta"
            ? [createBlock("button")]
            : [],
    })),
  };
  if (layout === "image-text") {
    section.imagePosition = "right";
    section.mobileOrder = "text-first";
    section.spacingTop = 48;
    section.spacingBottom = 48;
    section.columns[0].blocks = [
      {
        id: newId(),
        type: "header",
        data: { text: "Plan your next project", level: 2 },
      },
      {
        id: newId(),
        type: "paragraph",
        data: { text: "Tell your readers what they can do next." },
      },
      createBlock("button"),
    ];
    section.columns[1].blocks = [
      { id: newId(), type: "image", data: { src: "", alt: "", caption: "" } },
    ];
  }
  const heading = (text: string): BlogBlock => ({
    id: newId(),
    type: "header",
    data: { text, level: 2 },
  });
  const paragraph = (text: string): BlogBlock => ({
    id: newId(),
    type: "paragraph",
    data: { text },
  });
  const artwork = (): BlogBlock => ({
    id: newId(),
    type: "image",
    data: { src: "", alt: "", caption: "" },
  });
  const callouts = (): BlogBlock[] =>
    [
      ["Challenge", "Explain the challenge and its context.", "info"],
      ["Solution", "Describe the approach and what changed.", "success"],
      ["Values", "Explain the value for your readers.", "warning"],
    ].map(([label, text, tone]) => ({
      id: newId(),
      type: "callout",
      data: {
        label,
        text,
        tone: tone as "info" | "success" | "warning",
        ribbonColor: calloutPalette[tone as keyof typeof calloutPalette].ribbon,
        backgroundColor:
          calloutPalette[tone as keyof typeof calloutPalette].background,
        margin: 10,
        padding: 12,
      },
    }));
  if (layout === "callouts" || layout === "outcomes")
    section.columns[0].blocks = callouts();
  if (layout === "solution")
    section.columns[0].blocks = [
      heading("A clear solution"),
      {
        id: newId(),
        type: "list",
        data: {
          items: ["Design system", "User experience", "Product consistency"],
          style: "badges",
        },
      },
      artwork(),
      ...callouts(),
    ];
  if (layout === "hero")
    section.columns[0].blocks = [
      heading("An introduction worth reading"),
      paragraph("Explain the story and why it matters to your readers."),
      artwork(),
    ];
  if (layout === "facts")
    section.columns.forEach((column, index) => {
      column.blocks = [
        heading(["Industry", "Engagement", "Expertise", "Model"][index]),
        paragraph("Add your project detail."),
      ];
    });
  if (layout === "process")
    section.columns.forEach((column, index) => {
      column.blocks = [
        heading(
          [
            "Discovery",
            "Design foundation",
            "Improve workflows",
            "Build and review",
            "Delivery",
          ][index],
        ),
        paragraph("Describe this step."),
      ];
    });
  if (layout === "cards" || layout === "cards-two")
    section.columns.forEach((column, index) => {
      column.blocks = [
        artwork(),
        heading("Key idea " + (index + 1)),
        paragraph("Explain the idea and its value."),
      ];
    });
  if (layout === "feature-cards") {
    section.featureCards = {
      desktopColumns: 3,
      phoneColumns: 1,
      imageShape: "square",
      imageFit: "cover",
    };
    section.columns.forEach((column, index) => {
      column.blocks = [
        artwork(),
        heading("Feature " + (index + 1)),
        paragraph("Describe the feature and its value."),
      ];
    });
  }
  if (layout === "gallery")
    section.columns.forEach((column) => {
      column.blocks = [artwork()];
    });
  if (layout === "banner" || layout === "banner-cta") {
    section.background = "dark";
    section.columns[0].blocks = [
      heading("A meaningful next step"),
      paragraph("Share your key message or project milestone."),
      ...(layout === "banner-cta" ? [createBlock("button")] : []),
    ];
  }
  if (layout === "toc") section.columns[0].blocks = [createBlock("toc")];
  return section;
}
export function emptyBlog(): BlogContent {
  return {
    schemaVersion: 2,
    title: "",
    slug: "",
    author: "TheFinch",
    excerpt: "",
    featuredImage: null,
    seoTitle: "",
    metaDescription: "",
    categories: [],
    tags: [],
    templateId: null,
    templateOverrides: [],
    templateOrder: [],
    sections: [],
  };
}
export function selectedItem(
  content: BlogContent,
  selection: Selection | null,
) {
  const section = content.sections.find(
    (section) => section.id === selection?.sectionId,
  );
  const column = section?.columns.find(
    (column) => column.id === selection?.columnId,
  );
  return {
    section,
    column,
    block: column?.blocks.find((block) => block.id === selection?.blockId),
  };
}
// Split only local content; inherited/template content keeps its existing ownership.
export function insertSectionAfter(
  content: BlogContent,
  section: BlogSection,
  target: (Selection & { before?: boolean }) | null,
  index?: number,
): BlogContent {
  const next = structuredClone(content),
    selected = selectedItem(next, target);
  if (
    index === undefined &&
    target?.before &&
    selected.section &&
    selected.column === selected.section.columns[0] &&
    selected.block === selected.column?.blocks[0] &&
    !selected.section.shared &&
    target.scope !== "template"
  ) {
    next.sections.splice(next.sections.indexOf(selected.section), 0, section);
    return next;
  }
  const at =
    index ??
    (selected.section
      ? next.sections.indexOf(selected.section) + 1
      : next.sections.length);
  if (
    index === undefined &&
    target?.scope !== "template" &&
    selected.section &&
    selected.column &&
    selected.block &&
    !selected.section.hidden &&
    !selected.section.shared
  ) {
    const current = selected.section,
      columnIndex = current.columns.indexOf(selected.column),
      blockIndex =
        selected.column.blocks.indexOf(selected.block) +
        (target?.before ? 0 : 1);
    const tail = {
      ...structuredClone(current),
      id: newId(),
      anchor: "",
      columns: current.columns.map((column, i) => ({
        ...column,
        id: newId(),
        blocks:
          i < columnIndex
            ? []
            : i === columnIndex
              ? column.blocks.slice(blockIndex)
              : column.blocks,
      })),
    };
    current.columns = current.columns.map((column, i) => ({
      ...column,
      blocks:
        i < columnIndex
          ? column.blocks
          : i === columnIndex
            ? column.blocks.slice(0, blockIndex)
            : [],
    }));
    if (tail.columns.some((column) => column.blocks.length))
      next.sections.splice(at, 0, tail);
  }
  next.sections.splice(at, 0, section);
  return next;
}
export const blockLabel = (block: BlogBlock) =>
  block.type === "list"
    ? block.data.style === "ordered"
      ? "Numbered List"
      : block.data.style === "badges"
        ? "Topic chips"
        : "Bulleted List"
    : (blockLibrary.find((item) => item.type === block.type)?.name ??
      "Question");
export function blockName(block: BlogBlock) {
  const title =
    block.type === "header" ? "H" + block.data.level : blockLabel(block);
  const value =
    "text" in block.data
      ? block.data.text
      : "label" in block.data
        ? block.data.label
        : "question" in block.data
          ? block.data.question
          : "alt" in block.data
            ? block.data.alt
            : "";
  const summary = value.replace(/<[^>]+>/g, "").trim();
  return summary ? `${title}: ${summary.slice(0, 45)}` : title;
}
export function copySection(section: BlogSection) {
  return {
    ...structuredClone(section),
    id: newId(),
    anchor: "",
    columns: section.columns.map((column) => ({
      id: newId(),
      blocks: column.blocks.map((block) => ({
        ...structuredClone(block),
        id: newId(),
      })),
    })),
  };
}
export function changeSectionLayout(
  section: BlogSection,
  layout: BlogSection["layout"],
): BlogSection {
  const count = sectionColumns(layout);
  const columns = structuredClone(section.columns);
  if (columns.length > count)
    columns[count - 1].blocks.push(
      ...columns.splice(count).flatMap((column) => column.blocks),
    );
  while (columns.length < count) columns.push({ id: newId(), blocks: [] });
  const { featureCards, ...rest } = section;
  return {
    ...rest,
    ...(layout === "feature-cards"
      ? {
          featureCards:
            featureCards ??
            {
              desktopColumns: 3,
              phoneColumns: 1,
              imageShape: "square" as const,
              imageFit: "cover" as const,
            },
        }
      : {}),
    layout,
    columns,
  };
}
export function moveItem(
  content: BlogContent,
  selection: Selection,
  direction: -1 | 1,
) {
  const next = structuredClone(content),
    selected = selectedItem(next, selection);
  if (
    selection.blockId &&
    selected.section &&
    ["gallery", "showcase"].includes(selected.section.layout)
  ) {
    const blocks = selected.section.columns.flatMap((column) => column.blocks),
      index = blocks.findIndex((block) => block.id === selection.blockId),
      target = index + direction;
    if (index >= 0 && target >= 0 && target < blocks.length) {
      [blocks[index], blocks[target]] = [blocks[target], blocks[index]];
      const size = Math.ceil(blocks.length / selected.section.columns.length);
      selected.section.columns.forEach((column, index) => {
        column.blocks = blocks.slice(index * size, (index + 1) * size);
      });
    }
    return next;
  }
  const items = selection.blockId ? selected.column?.blocks : next.sections;
  if (!items) return next;
  const index = items.findIndex(
      (item) => item.id === (selection.blockId ?? selection.sectionId),
    ),
    target = index + direction;
  if (index < 0 || target < 0 || target >= items.length) return next;
  [items[index], items[target]] = [items[target], items[index]];
  return next;
}
