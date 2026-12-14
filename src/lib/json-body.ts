import { messages as apiMessages } from "./messages.ts";
import { AccessError } from "./errors.ts";

export async function readJsonBody(
  stream: AsyncIterable<Uint8Array>,
  contentType: string | null | undefined,
  maxBytes = 32768,
) {
  if (contentType?.split(";", 1)[0].trim().toLowerCase() !== "application/json")
    throw new AccessError(apiMessages.jsonRequired, 415);
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.byteLength;
    if (length > maxBytes)
      throw new AccessError(apiMessages.requestTooLarge, 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
  } catch {
    throw new AccessError(apiMessages.invalidJson, 400);
  }
}
