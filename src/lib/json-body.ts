import { AccessError } from "./errors.ts";

export async function readJsonBody(stream: AsyncIterable<Uint8Array>, contentType: string | null | undefined, maxBytes = 32768) {
  if (!contentType?.startsWith("application/json")) throw new AccessError("JSON is required.", 415);
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.byteLength;
    if (length > maxBytes) throw new AccessError("Request is too large.", 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new AccessError("Invalid JSON.", 400); }
}
