import type { IncomingMessage } from "node:http";
import { servicesRoute } from "../features/services/route.ts";
import { blogRoute } from "../features/blog-posts/route.ts";

export type FeatureRouteResult = { status: number; body: unknown };

export async function routeFeature(
  request: IncomingMessage,
  url: URL,
  userId: string,
): Promise<FeatureRouteResult | null> {
  if (
    url.pathname === "/v1/services" ||
    url.pathname.startsWith("/v1/services/")
  )
    return servicesRoute(request, url, userId);
  if (url.pathname === "/v1/blog" || url.pathname.startsWith("/v1/blog/")) {
    return blogRoute(request, url, userId);
  }
  return null;
}
