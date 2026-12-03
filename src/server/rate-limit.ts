import { eq, sql } from "drizzle-orm";
import type { DBOrTx } from "@/db";
import { rateLimits } from "@/db/schema";
import { AppError } from "./errors";

/** Fixed-window DB-backed rate limiter (works across processes). */
export async function rateLimit(db: DBOrTx, key: string, limit: number, windowSec: number) {
  const now = new Date();
  const [row] = await db.select().from(rateLimits).where(eq(rateLimits.key, key)).limit(1);
  if (!row || now.getTime() - row.windowStart.getTime() > windowSec * 1000) {
    await db
      .insert(rateLimits)
      .values({ key, windowStart: now, count: 1 })
      .onConflictDoUpdate({ target: rateLimits.key, set: { windowStart: now, count: 1 } });
    return;
  }
  if (row.count >= limit) throw new AppError(`Rate limit exceeded. Try again in a moment.`, 429, "rate_limited");
  await db.update(rateLimits).set({ count: sql`${rateLimits.count} + 1` }).where(eq(rateLimits.key, key));
}
