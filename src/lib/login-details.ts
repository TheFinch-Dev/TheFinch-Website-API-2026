import { isIP } from "node:net";

const supportedHeaders = ["x-real-ip", "cf-connecting-ip", "x-forwarded-for"];
export function trustedIpHeader() {
  const header = process.env.AUTH_TRUSTED_IP_HEADER?.toLowerCase();
  if (header && !supportedHeaders.includes(header))
    throw new Error("Unsupported AUTH_TRUSTED_IP_HEADER");
  return header;
}
export function loginDetails(headers?: Headers) {
  const header = trustedIpHeader();
  const candidate = header ? headers?.get(header)?.trim() : undefined;
  const ipAddress = candidate && isIP(candidate) ? candidate : null;
  const userAgent = headers?.get("user-agent")?.slice(0, 512) || null;
  const ua = userAgent ?? "";
  const browser = /Edg(?:e|A|iOS)?\//i.test(ua)
    ? "Edge"
    : /(?:OPR|Opera)\//i.test(ua)
      ? "Opera"
      : /(?:Firefox|FxiOS)\//i.test(ua)
        ? "Firefox"
        : /(?:Chrome|CriOS)\//i.test(ua)
          ? "Chrome"
          : /Safari\//i.test(ua)
            ? "Safari"
            : "Unknown";
  const operatingSystem = /Android/i.test(ua)
    ? "Android"
    : /iPhone|iPad|iPod|Macintosh.*Mobile/i.test(ua)
      ? "iOS / iPadOS"
      : /Windows/i.test(ua)
        ? "Windows"
        : /Macintosh|Mac OS/i.test(ua)
          ? "macOS"
          : /Linux/i.test(ua)
            ? "Linux"
            : "Unknown";
  const device =
    /iPad|Tablet|Macintosh.*Mobile/i.test(ua) ||
    (/Android/i.test(ua) && !/Mobile/i.test(ua))
      ? "Tablet"
      : /Mobile|iPhone|iPod/i.test(ua)
        ? "Mobile"
        : operatingSystem === "Unknown"
          ? "Unknown"
          : "Desktop";
  return { ipAddress, userAgent, browser, operatingSystem, device };
}
