import { blogMedia } from "./blog-media.ts";
export function isImageSource(value: string) {
  if (
    value === "" ||
    blogMedia.some((item) => item.src === value) ||
    /^\/blog-media\/upload-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
      value,
    )
  )
    return true;
  try {
    const url = new URL(value),
      host = url.hostname.toLowerCase();
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (!url.port || url.port === "443") &&
      !url.hash &&
      !/[\\\s]/.test(value) &&
      host.includes(".") &&
      !/^\d+(?:\.\d+){3}$/.test(host) &&
      !host.includes(":") &&
      !/(?:^|\.)(?:localhost|local|internal|test)\.?$/.test(host)
    );
  } catch {
    return false;
  }
}
