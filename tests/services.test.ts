import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/lib/db";
import { resetTestDatabase, seedTestRoles, testUser } from "./data";
import {
  createServiceNavigationGroup,
  createServiceNavigationItem,
  getService,
  listServices,
  publishedService,
  publishService,
  saveService,
  updateServiceSettings,
} from "../src/features/services/service";
import {
  convertWordPressService,
  parseAcfBlocks,
} from "../src/features/services/wordpress-import";
import { renderService } from "../src/features/services/service-render";

test("WordPress ACF service conversion preserves order, supported metadata and review fields", () => {
  const content =
    '<!-- wp:acf/inner-masthead {"name":"acf/inner-masthead","data":{"heading":"Source heading","description":"Source description","image":{"ID":6276,"url":"https://thefinch.design/wp-content/uploads/hero.jpg","alt":"Service hero"},"button":{"title":"Contact us","url":"/contact-us/"},"unmapped_plugin_value":"review me"}} /--><!-- wp:acf/service-content {"name":"acf/service-content","data":{"service_content_title":"Second section"}} /-->';
  const blocks = parseAcfBlocks(content);
  assert.deepEqual(
    blocks.map((block) => block.name),
    ["inner-masthead", "service-content"],
  );
  const record = {
    post: {
      ID: 88,
      post_type: "service",
      post_status: "draft",
      post_title: "Source Service",
      post_name: "source-service",
      post_excerpt: "Source excerpt",
      post_date: "2026-01-02 03:04:05",
      post_modified: "2026-01-03 04:05:06",
      post_content: content,
    },
    meta: [
      { meta_key: "_links_to", meta_value: "https://example.com/redirect" },
      { meta_key: "_links_to_target", meta_value: "_blank" },
      { meta_key: "_yoast_wpseo_title", meta_value: "Source SEO title" },
      { meta_key: "_yoast_wpseo_metadesc", meta_value: "Source description" },
    ],
    termIds: [25],
  };
  const converted = convertWordPressService(record, new Map());
  const repeated = convertWordPressService(record, new Map());
  assert.equal(converted.sourceStatus, "draft");
  assert.equal(converted.content.title, "Source Service");
  assert.equal(converted.content.slug, "source-service");
  assert.equal(converted.content.seoTitle, "Source SEO title");
  assert.equal(converted.pageLinksTo, "https://example.com/redirect");
  assert.equal(converted.pageLinksToTarget, "_blank");
  assert.equal(converted.content.sections.length, 2);
  assert.equal(
    converted.content.sections[0].columns[0].blocks.some(
      (block) => block.type === "image" && block.data.alt === "Service hero",
    ),
    true,
  );
  assert.equal(
    converted.content.sections[0].columns[0].blocks.some(
      (block) => block.type === "button" && block.data.label === "Contact us",
    ),
    true,
  );
  assert.equal(
    converted.unmappedFields.some(
      (field) => field.key === "unmapped_plugin_value",
    ),
    true,
  );
  assert.equal(converted.sourceHash, repeated.sourceHash);
});

test("WordPress image import preserves empty source alt text", () => {
  const postContent =
    '<!-- wp:acf/image-section {"name":"acf/image-section","data":{"image":42,"other_image":{"ID":43,"url":"https://thefinch.design/other.jpg","alt":""}}} /-->';
  const record = {
    post: {
      ID: 89,
      post_type: "service",
      post_status: "draft",
      post_title: "Image test",
      post_name: "image-test",
      post_content: postContent,
    },
    meta: [{ meta_key: "_thumbnail_id", meta_value: "42" }],
    termIds: [],
  };
  const attachments = new Map([
    [42, { url: "https://thefinch.design/hero.jpg", alt: "", title: "Hero" }],
    [
      43,
      {
        url: "https://thefinch.design/other.jpg",
        alt: "Attachment alt",
        title: "Other",
      },
    ],
  ]);
  const converted = convertWordPressService(record, attachments);
  const images = converted.content.sections
    .flatMap((section) => section.columns.flatMap((column) => column.blocks))
    .filter((block) => block.type === "image");
  assert.equal(converted.content.featuredImage?.alt, "");
  assert.deepEqual(
    images.map((image) => image.data.alt),
    ["", ""],
  );
});

test("WordPress results metrics survive conversion without importing repeater counts", () => {
  const source =
    '<!-- wp:acf/exceptional-result {"name":"acf/exceptional-result","data":{"exceptional_result_card_0_data_count":"85","exceptional_result_card_1_data_count":"200","exceptional_result_card_2_data_count":"5","exceptional_result_card_3_data_count":"94","exceptional_result_card":4}} /-->';
  const result = convertWordPressService(
    {
      post: {
        ID: 90,
        post_type: "service",
        post_status: "draft",
        post_title: "Results",
        post_name: "results",
        post_content: source,
      },
      meta: [],
      termIds: [],
    },
    new Map(),
  );
  const cards = result.content.sections.find(
    (section) => section.layout === "facts",
  );
  assert.ok(cards);
  assert.deepEqual(
    cards.columns.map((column) =>
      column.blocks
        .filter((block) => block.type === "paragraph")
        .map((block) => block.data.text),
    ),
    [["85"], ["200"], ["5"], ["94"]],
  );
  assert.equal(
    result.unmappedFields.some(
      (field) => field.key === "exceptional_result_card",
    ),
    false,
  );
});

test("WordPress FAQ conversion groups questions and preserves links", () => {
  const data = {
    title: "Frequently Asked Questions",
    content: "Answers",
    faq_content: 2,
    faq_content_0_title: "First question?",
    faq_content_0_content: "First answer",
    faq_content_1_title: "Second question?",
    faq_content_1_content:
      'Read <a href="https://thefinch.design/research/">research</a>.',
  };
  const postContent =
    "<!-- wp:acf/faq " + JSON.stringify({ name: "acf/faq", data }) + " /-->";
  const result = convertWordPressService(
    {
      post: {
        ID: 91,
        post_type: "service",
        post_status: "draft",
        post_title: "FAQ",
        post_name: "faq",
        post_content: postContent,
      },
      meta: [],
      termIds: [],
    },
    new Map(),
  );
  const section = result.content.sections[0];
  assert.equal(section.layout, "faq");
  const items = section.columns[0].blocks.filter(
    (block) => block.type === "faq",
  );
  assert.deepEqual(
    items.map((item) => item.data.question),
    ["First question?", "Second question?"],
  );
  assert.match(
    items[1].data.answer,
    /href="https:\/\/thefinch.design\/research\/"/,
  );
  assert.equal(result.unmappedFields.length, 0);
});

test("WordPress Service offerings remain grouped and editable in source order", () => {
  const data = {
    title: "Offerings",
    content: "Introduction",
    services: 4,
    services_0_title: "One",
    services_0_description: "First",
    services_1_title: "Two",
    services_1_description: "Second",
    services_2_title: "Three",
    services_2_description: "Third",
    services_3_title: "Four",
    services_3_description: "Fourth",
    service_gradient_color: "blue",
  };
  const postContent =
    "<!-- wp:acf/service-listing " +
    JSON.stringify({ name: "acf/service-listing", data }) +
    " /-->";
  const result = convertWordPressService(
    {
      post: {
        ID: 92,
        post_type: "service",
        post_status: "draft",
        post_title: "Test",
        post_name: "test",
        post_content: postContent,
      },
      meta: [],
      termIds: [],
    },
    new Map(),
  );
  const cards = result.content.sections.filter(
    (section) => section.layout === "cards",
  );
  assert.equal(cards.length, 2);
  assert.deepEqual(
    cards.flatMap((section) =>
      section.columns.map((column) =>
        column.blocks.map((block) =>
          "text" in block.data ? block.data.text : "",
        ),
      ),
    ),
    [
      ["One", "First"],
      ["Two", "Second"],
      ["Three", "Third"],
      ["Four", "Fourth"],
      [],
      [],
    ],
  );
  assert.ok(
    result.unmappedFields.some(
      (field) => field.key === "service_gradient_color",
    ),
  );
});

test("WordPress Service section headings preserve inline markup and semantic level", () => {
  const blocks = [
    {
      name: "design-decoding",
      data: {
        design_decoding_title: "Decoding The<br><span>UI/UX Dilemma</span>",
        design_decoding_card: 1,
        design_decoding_card_0_design_decoding_card_title: "Challenge",
        design_decoding_card_0_design_decoding_card_content: "Description",
      },
    },
    {
      name: "service-listing",
      data: {
        title: "Comprehensive <br><span>UI/UX Design Services</span>",
        services: 1,
        services_0_title: "Service",
        services_0_description: "Description",
      },
    },
  ];
  const postContent = blocks
    .map(
      ({ name, data }) =>
        "<!-- wp:acf/" +
        name +
        " " +
        JSON.stringify({ name: "acf/" + name, data }) +
        " /-->",
    )
    .join("");
  const result = convertWordPressService(
    {
      post: {
        ID: 97,
        post_type: "page",
        post_status: "publish",
        post_title: "UI UX Design",
        post_name: "ui-ux-design",
        post_content: postContent,
      },
      meta: [],
      termIds: [],
    },
    new Map(),
  );
  for (const anchor of ["design-decoding", "service-listing"]) {
    const heading = result.content.sections
      .find((section) => section.anchor === anchor)
      ?.columns[0].blocks.find((block) => block.type === "header");
    assert.ok(heading && heading.type === "header");
    assert.equal(heading.data.level, 2);
    assert.match(heading.data.text, /<br\s*\/?>/i);
    assert.match(heading.data.text, /<span>/i);
  }
});

test("WordPress design questions and solutions remain paired with their CTA", () => {
  const data = {
    design_decoding_title: "Challenges",
    design_decoding_subtitle: "Introduction",
    design_decoding_card: 2,
    design_decoding_card_0_design_decoding_card_title: "Problem",
    design_decoding_card_0_design_decoding_card_content: "First",
    design_decoding_card_1_design_decoding_card_title: "Solution",
    design_decoding_card_1_design_decoding_card_content: "Second",
    design_decoding_bottom_content: "Next step",
    design_journey_url: {
      title: "Contact",
      url: "https://thefinch.design/contact-us/",
    },
  };
  const postContent =
    "<!-- wp:acf/design-decoding " +
    JSON.stringify({ name: "acf/design-decoding", data }) +
    " /-->";
  const result = convertWordPressService(
    {
      post: {
        ID: 93,
        post_type: "service",
        post_status: "draft",
        post_title: "Test",
        post_name: "test",
        post_content: postContent,
      },
      meta: [],
      termIds: [],
    },
    new Map(),
  );
  const pair = result.content.sections.find(
    (section) => section.layout === "columns",
  );
  assert.ok(pair);
  assert.deepEqual(
    pair.columns.map((column) =>
      column.blocks.map((block) =>
        "text" in block.data ? block.data.text : "",
      ),
    ),
    [
      ["Problem", "First"],
      ["Solution", "Second"],
    ],
  );
  const cta = result.content.sections
    .flatMap((section) => section.columns.flatMap((column) => column.blocks))
    .find((block) => block.type === "button");
  assert.ok(cta && cta.type === "button");
  assert.equal(cta.data.href, "https://thefinch.design/contact-us/");
  assert.equal(result.unmappedFields.length, 0);
});

test("WordPress process sections preserve stage, nested phase, link order, and four-column layout", () => {
  const data: Record<string, unknown> = {
    our_design_title: "From Vision To<br><strong>Visionary Designs</strong>",
    our_design_content: "A source process description",
    our_design_slider: 4,
  };
  for (let index = 0; index < 4; index++) {
    data[`our_design_slider_${index}_slider_bar_title`] = `Stage ${index + 1}`;
    data[`our_design_slider_${index}_slider_section`] = 2;
    for (let phase = 0; phase < 2; phase++) {
      const prefix = `our_design_slider_${index}_slider_section_${phase}_slider_section`;
      data[`${prefix}_title`] = `Phase ${index + 1}.${phase + 1}`;
      data[`${prefix}_subtitle`] =
        `Phase description ${index + 1}.${phase + 1}`;
      data[`${prefix}_item_list`] = 1;
      data[`${prefix}_item_list_0_item_url`] = {
        url: `/process/${index}-${phase}/`,
        title: `Task ${index + 1}.${phase + 1}`,
        target: "",
      };
    }
  }
  const result = convertWordPressService(
    {
      post: {
        ID: 94,
        post_type: "page",
        post_status: "publish",
        post_title: "UI UX Design",
        post_name: "ui-ux-design",
        post_content:
          "<!-- wp:acf/our-design " +
          JSON.stringify({ name: "acf/our-design", data }) +
          " /-->",
      },
      meta: [],
      termIds: [],
    },
    new Map(),
  );
  const slides = result.content.sections.find(
    (section) => section.anchor === "our-design-slides-1",
  );
  assert.ok(slides);
  assert.equal(slides.layout, "cards-two");
  assert.equal(slides.columns.length, 4);
  assert.deepEqual(
    slides.columns.map((column) =>
      column.blocks
        .filter((block) => block.type === "header")
        .map((block) => block.data.text),
    ),
    [
      ["Stage 1", "Phase 1.1", "Phase 1.2"],
      ["Stage 2", "Phase 2.1", "Phase 2.2"],
      ["Stage 3", "Phase 3.1", "Phase 3.2"],
      ["Stage 4", "Phase 4.1", "Phase 4.2"],
    ],
  );
  const tasks = slides.columns[0].blocks.filter(
    (block) => block.type === "list",
  );
  assert.deepEqual(
    tasks.map((block) => block.data.items),
    [
      ['<a href="/process/0-0/" rel="noopener noreferrer">Task 1.1</a>'],
      ['<a href="/process/0-1/" rel="noopener noreferrer">Task 1.2</a>'],
    ],
  );
  assert.equal(result.unmappedFields.length, 0);
});

test("WordPress industry cards retain image alt, link destinations, and section source order", () => {
  const data = {
    title: "Industries",
    light_bg: "0",
    subtitle: "Industry intro",
    add_section: 2,
    add_section_0_title: "First industry",
    add_section_0_text: "First description",
    add_section_0_image: 42,
    add_section_0_url: {
      url: "/industries/first/",
      title: "First",
      target: "",
    },
    add_section_1_title: "Second industry",
    add_section_1_text: "Second description",
    add_section_1_image: 43,
    add_section_1_url: {
      url: "https://thefinch.design/industries/second/",
      title: "Second",
      target: "",
    },
    cta_title: "Explore industries",
    cta_button: { url: "/contact-us/", title: "Contact", target: "" },
  };
  const result = convertWordPressService(
    {
      post: {
        ID: 95,
        post_type: "page",
        post_status: "publish",
        post_title: "Industries",
        post_name: "industries",
        post_content:
          "<!-- wp:acf/industries " +
          JSON.stringify({ name: "acf/industries", data }) +
          " /-->",
      },
      meta: [],
      termIds: [],
    },
    new Map([
      [
        42,
        {
          url: "https://thefinch.design/first.jpg",
          alt: "First source alt",
          title: "First",
        },
      ],
      [
        43,
        { url: "https://thefinch.design/second.jpg", alt: "", title: "Second" },
      ],
    ]),
  );
  assert.deepEqual(
    result.content.sections.map((section) => section.anchor),
    ["industries", "industries-cards-1", ""],
  );
  const cards = result.content.sections[1];
  assert.equal(cards.background, "dark");
  assert.equal(cards.columns.length, 4);
  assert.equal(
    cards.columns[0].blocks.some(
      (block) =>
        block.type === "image" && block.data.alt === "First source alt",
    ),
    true,
  );
  assert.equal(
    cards.columns[1].blocks.some(
      (block) => block.type === "image" && block.data.alt === "",
    ),
    true,
  );
  assert.equal(
    cards.columns[0].blocks.some(
      (block) =>
        block.type === "header" &&
        block.data.text.includes("/industries/first/"),
    ),
    true,
  );
  assert.equal(
    result.content.sections[2].columns[0].blocks.some(
      (block) => block.type === "button" && block.data.href === "/contact-us/",
    ),
    true,
  );
  assert.equal(result.unmappedFields.length, 0);
});

test("UX Research benefit cards use the shared service renderer", () => {
  const data = {
    dark_background: "0",
    technology_benefit_card: 2,
    technology_benefit_title: "Why this service?",
    technology_benefit_subtitle: "Benefits",
    technology_benefit_card_0_card_image: 42,
    technology_benefit_card_0_card_title: "Research",
    technology_benefit_card_0_card_content: "First benefit",
    technology_benefit_card_1_card_image: 43,
    technology_benefit_card_1_card_title: "Insights",
    technology_benefit_card_1_card_content: "Second benefit",
  };
  const result = convertWordPressService(
    {
      post: {
        ID: 96,
        post_type: "service",
        post_status: "publish",
        post_title: "UX Research",
        post_name: "ux-research",
        post_content:
          "<!-- wp:acf/technology-benefit " +
          JSON.stringify({ name: "acf/technology-benefit", data }) +
          " /-->",
      },
      meta: [],
      termIds: [],
    },
    new Map([
      [
        42,
        {
          url: "https://thefinch.design/research.png",
          alt: "Research icon",
          title: "Research",
        },
      ],
      [
        43,
        {
          url: "https://thefinch.design/insights.png",
          alt: "",
          title: "Insights",
        },
      ],
    ]),
  );
  const html = renderService(result.content);
  assert.match(html, /class="service-article"/);
  assert.match(html, /id="technology-benefit"/);
  assert.match(html, /Why this service\?/);
  assert.doesNotMatch(html, /<h1[^>]*>UX Research<\/h1>/);
  assert.match(html, /Research icon/);
  assert.equal(result.content.sections[1].layout, "cards");
  assert.equal(
    result.content.sections[1].columns[0].blocks.some(
      (block) => block.type === "image" && block.data.alt === "Research icon",
    ),
    true,
  );
  assert.equal(result.unmappedFields.length, 0);
});

test("Service drafts enforce live grants and keep published snapshots isolated", async () => {
  await resetTestDatabase();
  await seedTestRoles();
  try {
    const editor = await testUser("CMS_EDITOR"),
      publisher = await testUser("CMS_PUBLISHER"),
      sales = await testUser("SALESPERSON");
    const content = {
      title: "B2B Website Design",
      slug: "b2b-website-design",
      author: "TheFinch",
      excerpt: "B2B service",
      featuredImage: null,
      seoTitle: "B2B website design",
      metaDescription: "B2B website design",
      blocks: [{ type: "paragraph", data: { text: "Original content" } }],
    };
    const page = await saveService(editor.id, undefined, {
      content,
      version: 0,
    });
    assert.equal((await listServices(editor.id)).items.length, 1);
    await assert.rejects(getService(sales.id, page.id));
    await assert.rejects(publishService(editor.id, page.id, { version: 0 }));
    await assert.rejects(
      saveService(publisher.id, page.id, { content, version: 0 }),
    );
    await publishService(publisher.id, page.id, { version: 0 });
    const published = await publishedService(editor.id, page.id);
    assert.match(published.html, /Original content/);
    await saveService(editor.id, page.id, {
      content: {
        ...content,
        title: "Private draft",
        blocks: [{ type: "paragraph", data: { text: "New content" } }],
      },
      version: 1,
    });
    assert.match((await getService(editor.id, page.id)).html, /New content/);
    assert.doesNotMatch(
      (await publishedService(editor.id, page.id)).html,
      /New content/,
    );
    await assert.rejects(publishedService(sales.id, page.id));
    await assert.rejects(publishService(publisher.id, page.id, { version: 1 }));
  } finally {
    await db.serviceRevision.deleteMany();
    await db.servicePage.deleteMany();
    await resetTestDatabase();
    await db.$disconnect();
  }
});

test("Service listing and Header Services visibility are separate settings on the Navigation item", async () => {
  await resetTestDatabase();
  await seedTestRoles();
  let serviceId: string | undefined,
    groupId: string | undefined,
    typeId: string | undefined;
  try {
    const editor = await testUser("CMS_EDITOR");
    const type = await db.serviceType.create({
      data: { name: "Design", slug: "design-test", description: "Source type" },
    });
    typeId = type.id;
    const content = {
      title: "Service Visibility Test",
      slug: `service-visibility-${Date.now()}`,
      author: "TheFinch",
      excerpt: "Independent visibility",
      featuredImage: null,
      seoTitle: "Service visibility",
      metaDescription: "Service visibility",
      blocks: [{ type: "paragraph", data: { text: "Service content" } }],
    };
    const page = await saveService(editor.id, undefined, {
      content,
      version: 0,
    });
    serviceId = page.id;
    const { group } = await createServiceNavigationGroup(editor.id, {
      location: "HEADER_SERVICES",
      label: "Design services",
      position: 0,
    });
    groupId = group.id;
    const { item } = await createServiceNavigationItem(editor.id, {
      location: "HEADER_SERVICES",
      serviceId: page.id,
      groupId: group.id,
      position: 0,
    });
    assert.equal(item.visible, false);
    await updateServiceSettings(editor.id, page.id, {
      typeIds: [type.id],
      showOnListing: true,
      showInServicesMenu: true,
    });
    const saved = await getService(editor.id, page.id);
    assert.equal(saved.showOnListing, true);
    assert.equal(saved.showInServicesMenu, true);
    assert.deepEqual(saved.serviceTypeIds, [type.id]);
    assert.equal(
      (
        await listServices(editor.id, {
          menu: "visible",
          listing: "visible",
          type: type.id,
        })
      ).items[0].id,
      page.id,
    );
    await updateServiceSettings(editor.id, page.id, {
      typeIds: [type.id],
      showOnListing: true,
      showInServicesMenu: false,
    });
    const menuOff = await getService(editor.id, page.id);
    assert.equal(menuOff.showOnListing, true);
    assert.equal(menuOff.showInServicesMenu, false);
    assert.equal(
      (
        await listServices(editor.id, { menu: "hidden", listing: "visible" })
      ).items.some((item) => item.id === page.id),
      true,
    );
    await updateServiceSettings(editor.id, page.id, {
      typeIds: [type.id],
      showOnListing: false,
      showInServicesMenu: false,
    });
    const listingOff = await getService(editor.id, page.id);
    assert.equal(listingOff.showOnListing, false);
    assert.equal(listingOff.showInServicesMenu, false);
  } finally {
    await db.serviceNavigationItem.deleteMany();
    await db.serviceTypeAssignment.deleteMany();
    if (serviceId) {
      await db.servicePage.update({
        where: { id: serviceId },
        data: { publishedRevisionId: null },
      });
      await db.serviceRevision.deleteMany({ where: { serviceId } });
      await db.servicePage.delete({ where: { id: serviceId } });
    }
    if (groupId)
      await db.serviceNavigationGroup.delete({ where: { id: groupId } });
    if (typeId) await db.serviceType.delete({ where: { id: typeId } });
    await resetTestDatabase();
    await db.$disconnect();
  }
});
