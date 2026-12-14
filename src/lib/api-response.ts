import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AccessError } from "./errors.ts";
import { messages } from "./messages.ts";
import { db } from "./db.ts";

type ErrorContext = { method?: string; path?: string; userId?: string };

export async function logFailure(
  error: unknown,
  requestId: string,
  statusCode: number,
  context: ErrorContext = {},
) {
  try {
    const method = [
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "HEAD",
      "OPTIONS",
    ].includes(context.method ?? "")
      ? context.method!
      : "SYSTEM";
    const databaseCode =
      typeof error === "object" &&
      error &&
      "code" in error &&
      typeof error.code === "string" &&
      /^P\d{4}$/.test(error.code)
        ? error.code
        : undefined;
    const frames =
      error instanceof Error
        ? (error.stack ?? "")
            .split("\n")
            .slice(1, 21)
            .flatMap((line) => {
              const frame = line.match(
                /(?:[\\/]((?:src|dist)[\\/][\w./\\-]+)|node:([\w/.-]+)):(\d+):(\d+)\)?$/,
              );
              return frame
                ? [
                    `at ${frame[1]?.replaceAll("\\", "/") ?? "node:" + frame[2]}:${frame[3]}:${frame[4]}`,
                  ]
                : [];
            })
            .join("\n")
        : "";
    await db.$executeRaw`INSERT INTO ApiErrorLog (id, requestId, method, path, statusCode, errorCode, message, stack, userId, contextJson)
      VALUES (${randomUUID()}, ${requestId.slice(0, 100)}, ${method}, ${context.path?.slice(0, 255) ?? "unmatched"}, ${statusCode}, ${databaseCode ?? "INTERNAL_ERROR"}, ${messages.requestFailed}, ${frames || null}, ${context.userId ?? null}, ${JSON.stringify({ errorType: error instanceof TypeError ? "TypeError" : error instanceof RangeError ? "RangeError" : "Error", ...(databaseCode ? { databaseCode } : {}) })})`;
  } catch {
    console.error(
      JSON.stringify({ event: "error_log_write_failed", requestId }),
    );
  }
}

export function failure(error: unknown, requestId = randomUUID()) {
  let status = 500,
    code = "INTERNAL_ERROR",
    message: string = messages.requestFailed;
  let validation: Record<string, string[]> | undefined;
  if (error instanceof AccessError) {
    status = error.status;
    code = error.code ?? `HTTP_${status}`;
    message = error.message;
    validation = error.validation;
  } else if (error instanceof z.ZodError) {
    status = 400;
    code = "VALIDATION_ERROR";
    message = messages.validation;
    validation = {};
    for (const issue of error.issues)
      (validation[issue.path.join(".")] ??= []).push(issue.message);
  } else if (
    typeof error === "object" &&
    error &&
    "code" in error &&
    error.code === "P2002"
  ) {
    status = 409;
    code = "DUPLICATE_RECORD";
    message = messages.duplicate;
  }
  if (status >= 500) {
    message = messages.requestFailed;
    validation = undefined;
    console.error(JSON.stringify({ event: "request_failed", requestId, code }));
  }
  return {
    status,
    body: {
      error: message,
      code,
      requestId,
      ...(validation ? { validation } : {}),
    },
  };
}
