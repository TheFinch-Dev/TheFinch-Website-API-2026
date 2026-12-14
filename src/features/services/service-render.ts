import {
  blogContent,
  type BlogContent,
} from "../blog-posts/blog-validation.ts";
import { renderSection } from "../blog-posts/blog-render.ts";

export function renderService(content: BlogContent) {
  const validated = blogContent.parse(content);
  return `<article class="service-article">${validated.sections.map((section) => renderSection(section, validated)).join("")}</article>`;
}
