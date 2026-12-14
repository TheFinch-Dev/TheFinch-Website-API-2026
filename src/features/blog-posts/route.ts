import { listMedia, uploadMedia } from "./blog-media-store.ts";
import type { IncomingMessage } from "node:http";
import { AccessError } from "../../lib/errors.ts";
import { messages } from "../../lib/messages.ts";
import { readJsonBody } from "../../lib/json-body.ts";
import {
  listBlog,
  getBlog,
  privateBlog,
  saveBlogDraft,
  changeBlog,
  listCategories,
  createCategory,
} from "./service.ts";
import {
  previewBlog,
  previewDesign,
  listDesigns,
  getDesign,
  saveDesign,
  designImpact,
  publishDesign,
} from "./blog-designs.ts";
import { publicBlog } from "./service.ts";
import { listTaxonomy, reorderPosts } from "./blog-management.ts";
import { previewHtml, previewImport } from "./blog-import.ts";

export async function blogRoute(
  request: IncomingMessage,
  url: URL,
  userId: string,
) {
  const path = url.pathname.slice("/v1/blog".length).split("/").filter(Boolean);
  if (
    path.length > 3 ||
    path.some((part) => part.length > 191 || !/^[a-zA-Z0-9-]+$/.test(part))
  )
    throw new AccessError(messages.notFound, 404);
  if (
    request.method !== "GET" &&
    request.headers.origin &&
    request.headers.origin !== new URL(process.env.AUTH_URL!).origin
  )
    throw new AccessError(messages.originDenied, 403);
  if (path.length === 1 && path[0] === "media") {
    if (request.method === "GET")
      return { status: 200, body: await listMedia(userId) };
    if (request.method === "POST") {
      if (request.headers.origin !== process.env.AUTH_URL)
        throw new AccessError(messages.originDenied, 403);
      return {
        status: 201,
        body: await uploadMedia(
          userId,
          await readJsonBody(
            request.iterator({ destroyOnReturn: false }),
            request.headers["content-type"],
            3 * 1024 * 1024,
          ),
        ),
      };
    }
    throw new AccessError(messages.method, 405);
  }
  const body = () =>
    readJsonBody(
      request.iterator({ destroyOnReturn: false }),
      request.headers["content-type"],
      262144,
    );
  if (
    path.length === 1 &&
    path[0] === "html-preview" &&
    request.method === "POST"
  )
    return { status: 200, body: await previewHtml(userId, await body()) };
  if (
    path.length === 1 &&
    path[0] === "import-preview" &&
    request.method === "POST"
  )
    return { status: 200, body: await previewImport(userId, await body()) };
  if (path.length === 2 && path[0] === "private" && request.method === "GET")
    return { status: 200, body: await privateBlog(userId, path[1]) };
  if (path.length === 1 && path[0] === "reorder" && request.method === "POST")
    return { status: 200, body: await reorderPosts(userId, await body()) };
  if (
    path.length === 2 &&
    path[0] === "taxonomy" &&
    ["categories", "tags"].includes(path[1]) &&
    request.method === "GET"
  )
    return {
      status: 200,
      body: await listTaxonomy(
        userId,
        path[1] as "categories" | "tags",
        Object.fromEntries(url.searchParams),
      ),
    };
  if (path[0] === "preview" && path.length === 1 && request.method === "POST")
    return { status: 200, body: await previewBlog(userId, await body()) };
  if (path[0] === "categories" && path.length === 1) {
    if (request.method === "GET")
      return {
        status: 200,
        body: await listCategories(
          userId,
          Object.fromEntries(url.searchParams),
        ),
      };
    if (request.method === "POST")
      return { status: 201, body: await createCategory(userId, await body()) };
  }
  if (
    path[0] === "destinations" &&
    path.length === 1 &&
    request.method === "GET"
  ) {
    // Reuse the existing permission check without returning any private page destinations.
    await listDesigns(userId, { page: 1 });
    const result = (await publicBlog()) as {
      posts: { title: string; slug: string }[];
    };
    return {
      status: 200,
      body: {
        items: [
          { value: "/blog", label: "Blog — all articles" },
          ...result.posts.map((post) => ({
            value: `/blog/${post.slug}`,
            label: post.title,
          })),
        ],
      },
    };
  }
  if (path[0] === "designs") {
    if (request.method === "POST" && path[2] === "preview")
      return {
        status: 200,
        body: await previewDesign(userId, path[1], await body()),
      };
    if (request.method === "GET" && path.length === 1)
      return {
        status: 200,
        body: await listDesigns(userId, Object.fromEntries(url.searchParams)),
      };
    if (request.method === "GET" && path.length === 2)
      return { status: 200, body: await getDesign(userId, path[1]) };
    if (request.method === "GET" && path[2] === "impact")
      return { status: 200, body: await designImpact(userId, path[1]) };
    if (request.method === "POST" && path.length === 1)
      return {
        status: 201,
        body: await saveDesign(userId, undefined, await body()),
      };
    if (request.method === "PUT" && path.length === 2)
      return {
        status: 200,
        body: await saveDesign(userId, path[1], await body()),
      };
    if (request.method === "POST" && path[2] === "publish")
      return {
        status: 200,
        body: await publishDesign(userId, path[1], await body()),
      };
    throw new AccessError(messages.method, 405);
  }
  if (["preview", "categories", "destinations"].includes(path[0]))
    throw new AccessError(messages.method, 405);
  // Post reads require cms.blog.read, draft writes cms.blog.edit, and publication actions cms.blog.publish.
  if (request.method === "GET" && path.length <= 1)
    return {
      status: 200,
      body: path[0]
        ? await getBlog(userId, path[0])
        : await listBlog(userId, Object.fromEntries(url.searchParams)),
    };
  if (request.method === "POST" && path.length === 2)
    return {
      status: 200,
      body: await changeBlog(userId, path[0], path[1], await body()),
    };
  if (
    (request.method === "POST" && !path.length) ||
    (request.method === "PUT" && path.length === 1)
  )
    return {
      status: path.length ? 200 : 201,
      body: await saveBlogDraft(userId, path[0], await body()),
    };
  throw new AccessError(messages.method, 405);
}
