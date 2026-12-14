export const blogMessages = {
  blogSaved: "Draft saved. Published content has not changed.",
  blogPublished: "Post published locally.",
  blogUnpublished: "Post unpublished.",
  blogRestored: "Revision restored to draft. Publish when ready.",
  blogTrashed: "Post moved to Trash. Its public page is no longer available.",
  blogTrashRestored: "Post restored as a draft. Publish when ready.",
  blogScheduled: "Publishing scheduled for the selected time.",
  blogScheduleCancelled: "Publishing schedule cancelled.",
  blogSchedulePermission:
    "The scheduled publisher no longer has permission. Schedule again with an authorised publisher.",
  blogScheduleContent:
    "The scheduled content could not be published. Review the draft and schedule it again.",
  blogScheduleInvalid: "Choose a valid future date and time.",
  blogTrashedLocked:
    "Restore this post from Trash before editing or publishing.",
  titleRequired: "Enter a title (up to 200 characters).",
  slugInvalid:
    "Use lowercase letters, numbers and single hyphens (up to 160 characters).",
  textRequired: "Enter content within the stated limit.",
  urlInvalid: "Use an HTTPS link or a local path starting with one slash.",
  textLinkInvalid: "Use an HTTPS link, local path, anchor or email address.",
  imageInvalid: "Choose a gallery image or a public HTTPS image link.",
  contentInvalid: "The content has too many blocks.",
  slugLocked: "The URL cannot change after the first publication in this demo.",
  slugUsed: "This URL slug is already in use.",
  noRevision: "Save a draft before publishing.",
  categoryName:
    "Enter a category name using letters or numbers (up to 80 characters).",
  categoryMissing: "A selected category is unavailable. Select it again.",
  categorySaved: "Category added and selected. Your draft has been retained.",
  sectionInvalid:
    "Check the section layout, IDs and anchors. Anchors and content IDs must be unique.",
  unsupportedContent:
    "This post contains unsupported content. Nothing has been removed or saved.",
  imageAlt: "Describe the image (up to 300 characters).",
  authorRequired: "Enter an author byline (up to 120 characters).",
  previewFailed: "Preview could not be prepared. Your draft has been retained.",
  editorLoading: "Loading editor…",
  editorFailed:
    "The writing editor could not load. Your draft has been retained. Reload to retry.",
  saveFailed: "Save failed — your changes are still in this editor.",
  emptyContent: "Add at least one content block before saving.",
  discardDraft: "Discard your unsaved changes?",
  deleteContent: "Delete this item and its content?",
  publishConfirm: "Publish the saved draft to the local Blog?",
  unpublishConfirm: "Remove this post from the local public Blog?",
  restoreConfirm:
    "Restore this revision to draft? The published post will stay unchanged.",
  templateContentRequired:
    "A template must contain exactly one Article content binding.",
  designMissing: "The selected Blog design is unavailable.",
  designUnpublished:
    "Publish the shared design before publishing a linked post.",
  designSaved: "Shared design draft saved. Published pages have not changed.",
  designPublished:
    "Shared design published. Inheriting public sections have been updated.",
  impactChanged:
    "The affected pages changed. Review the impact list again before publishing.",
  impactLimit:
    "This local demo supports reviewing up to 200 posts per shared publication. No changes were published.",
  inheritedLocked:
    "Choose Customize for this page before changing inherited content.",
  blogOrderSaved:
    "Post order saved. The public Blog and CMS list now use this order.",
  categoryCreated: "Category saved.",
  htmlRequired:
    "Enter approved HTML content. Scripts and unsupported markup cannot be saved.",
  htmlLimit: "Keep a Custom HTML block under 60,000 characters.",
  htmlSanitized:
    "Unsupported HTML, attributes or destinations were removed. Review the sanitized result.",
  htmlPreviewFailed:
    "HTML preview could not load. Your code has been retained; retry Preview.",
  htmlUnsupported:
    "No approved content remains. Edit the HTML and use supported tables, lists or text formatting.",
  tableInvalid: "Use a rectangular table with 1–30 rows and 1–12 columns.",
  cannotConvert:
    "This block has no compatible text conversion. Its content has been kept.",
  colorInvalid: "Enter a six-digit HEX color, such as #3524E8.",
  untitledPost: "Untitled post",
  publishIncomplete:
    "Draft retained · complete the highlighted fields to publish.",
  previewBlocked: "Draft saved. Allow a new tab, then choose Preview again.",
  importLimit:
    "Keep the import under 100,000 characters and 5,000 elements, with no more than 40 nesting levels.",
  importEmpty:
    "No supported article content was found. The current draft has not changed.",
  importReview:
    "Review the conversion and unresolved items before inserting. Your draft has not changed.",
  importImage:
    "Image needs manual review. Select approved media before saving.",
  importLayout:
    "Layout or styling requires manual review; approved content was preserved.",
  importHeading:
    "The first H1 was offered as the article title. Remaining H1 headings became H2.",
  importTable: "Table structure retained in a sanitized Custom HTML block.",
  importApplied:
    "Imported content inserted into this draft. Save Draft to keep the changes.",
  importBlockLimit:
    "A source element exceeds the supported block limits. Shorten it or split the import; the current draft has not changed.",
  imageUnresolved:
    "Resolve imported images with approved media before publishing.",
  schemaJsonInvalid: "Use valid JSON-LD with an HTTPS schema.org context.",
} as const;
