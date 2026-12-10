import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AccessError } from "./errors.ts";
import { messages } from "./messages.ts";

export function failure(error: unknown, requestId = randomUUID()) {
  let status = 500, code = "INTERNAL_ERROR", message: string = messages.requestFailed;
  let validation: Record<string, string[]> | undefined;
  if (error instanceof AccessError) { status = error.status; code = error.code ?? `HTTP_${status}`; message = error.message; validation = error.validation; }
  else if (error instanceof z.ZodError) {
    status = 400; code = "VALIDATION_ERROR"; message = messages.validation; validation = {};
    for (const issue of error.issues) (validation[issue.path.join(".")] ??= []).push(issue.message);
  } else if (typeof error === "object" && error && "code" in error && error.code === "P2002") {
    status = 409; code = "DUPLICATE_RECORD"; message = messages.duplicate;
  } else console.error(JSON.stringify({ event: "request_failed", requestId, code }));
  return { status, body: { error: message, code, requestId, ...(validation ? { validation } : {}) } };
}
