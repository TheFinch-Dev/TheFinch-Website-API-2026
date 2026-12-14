import { messages as apiMessages } from "./messages.ts";
import type { Tx } from "./access.ts";
import { AccessError } from "./errors.ts";

export async function enforceRateLimit(
  client: Pick<Tx, "rateLimit">,
  key: string,
  limit: number,
  windowMs = 15 * 60 * 1000,
) {
  const window = Math.floor(Date.now() / windowMs);
  await client.rateLimit.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });
  const bucketKey = `${key}:${window}`;
  const increment = { count: { increment: 1 } };
  const bucket = await client.rateLimit
    .upsert({
      where: { key: bucketKey },
      create: {
        key: bucketKey,
        count: 1,
        expiresAt: new Date((window + 2) * windowMs),
      },
      update: increment,
    })
    .catch((error) => {
      // MySQL's Prisma upsert can race when the first requests create the same bucket.
      if (error.code === "P2002")
        return client.rateLimit.update({
          where: { key: bucketKey },
          data: increment,
        });
      throw error;
    });
  if (bucket.count > limit)
    throw new AccessError(apiMessages.rateLimitExceeded, 429);
}
