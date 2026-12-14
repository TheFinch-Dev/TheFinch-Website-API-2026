import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/lib/db.ts";
import { failure, logFailure } from "../src/lib/api-response.ts";
import { AccessError } from "../src/lib/errors.ts";
import { readJsonBody } from "../src/lib/json-body.ts";

test("server errors retain the response contract and persist only safe diagnostics", async () => {
  const original = db.$executeRaw;
  let captured: unknown[] = [];
  db.$executeRaw = (async (...args: unknown[]) => {
    captured = args.slice(1);
    return 1;
  }) as typeof original;
  try {
    const error = new Error(
      "password=DO_NOT_STORE user@example.com mysql://user:secret@localhost",
    );
    error.stack =
      error.message +
      "\n    at handler (E:\\private\\src\\app\\server.ts:12:3)";
    const result = failure(error, "request-123");
    assert.equal(result.status, 500);
    assert.equal(result.body.requestId, "request-123");
    assert.equal(
      failure(new AccessError(error.message, 500)).body.error,
      result.body.error,
    );
    await logFailure(error, "request-123", 500, {
      method: "GET",
      path: "/v1/blog/:resource",
      userId: "verified-user",
    });
    const stored = JSON.stringify(captured);
    for (const secret of [
      "DO_NOT_STORE",
      "user@example.com",
      "mysql://",
      "private",
    ])
      assert.ok(!stored.includes(secret));
    assert.ok(stored.includes("src/app/server.ts:12:3"));
    assert.ok(stored.includes("verified-user"));
    db.$executeRaw = (async () => {
      throw new Error("database unavailable");
    }) as typeof original;
    await assert.doesNotReject(logFailure(error, "request-123", 500));
    assert.equal(failure(new AccessError("Denied", 403)).status, 403);
  } finally {
    db.$executeRaw = original;
  }
});

test("JSON input requires an exact media type and enforces size and encoding limits", async () => {
  const stream = async function* (value: string) {
    yield Buffer.from(value);
  };
  await assert.rejects(readJsonBody(stream("{}"), "application/json-invalid"), {
    status: 415,
  });
  await assert.rejects(readJsonBody(stream("{}"), "application/json", 1), {
    status: 413,
  });
  await assert.rejects(readJsonBody(stream("{"), "application/json"), {
    status: 400,
  });
  assert.deepEqual(
    await readJsonBody(stream("{}"), "Application/JSON; charset=utf-8"),
    {},
  );
});
