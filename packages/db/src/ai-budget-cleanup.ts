import { and, eq, inArray, lt } from "drizzle-orm";
import type { Db } from "./client";
import { aiGlobalBudget, aiGlobalUsage } from "./schema";

function monthStart(date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

/** Releases stale `'reserved'` AI usage rows (crashed/timed-out requests) so they cannot permanently lock the global cap. */
export async function reconcileStaleAiReservations(owner: Db, maxAgeMs = 15 * 60_000): Promise<number> {
  const cutoff = new Date(Date.now() - Math.max(0, maxAgeMs));
  return owner.transaction(async (tx) => {
    const [budget] = await tx.select().from(aiGlobalBudget).where(eq(aiGlobalBudget.singletonId, 1)).for("update");
    const stale = await tx.select().from(aiGlobalUsage)
      .where(and(eq(aiGlobalUsage.status, "reserved"), lt(aiGlobalUsage.createdAt, cutoff)))
      .for("update");
    if (stale.length === 0) return 0;
    const now = new Date();
    await tx.update(aiGlobalUsage).set({ status: "released", updatedAt: now })
      .where(inArray(aiGlobalUsage.id, stale.map((r) => r.id)));
    if (budget) {
      let currentPeriodStale = 0n;
      for (const r of stale) {
        if (monthStart(r.createdAt) === budget.periodStart) currentPeriodStale += r.reservedUsdMicros;
      }
      if (currentPeriodStale > 0n) {
        const nextReserved = budget.reservedUsdMicros > currentPeriodStale
          ? budget.reservedUsdMicros - currentPeriodStale : 0n;
        await tx.update(aiGlobalBudget).set({ reservedUsdMicros: nextReserved, updatedAt: now })
          .where(eq(aiGlobalBudget.singletonId, 1));
      }
    }
    return stale.length;
  });
}
