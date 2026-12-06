import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { ownerDb, appDb } from "./db";
import { user as userTable, tenants, aiGlobalBudget, aiGlobalUsage } from "@tahseel/db/schema";
import { AppError } from "@tahseel/core";
import { createTenantForUser } from "./services";
import {
  estimateAiCostUsdMicros, reserveGlobalAiBudget, settleGlobalAiBudget,
  releaseGlobalAiBudget, reconcileStaleAiReservations,
} from "./ai-budget";

/**
 * Prompt 04 §9: the monthly AI cap must hold under concurrency, usage must
 * be tracked per tenant, and settle/release must reconcile reserved money
 * to spent/released exactly. The reserve path is a single tx with
 * SELECT … FOR UPDATE on the singleton budget row, so concurrent
 * reservations serialize; this test proves it by firing 40 at once.
 *
 * The cap/reserve come from the process env (defaults $50 / $1.50), so
 * exactly floor(50 / 1.5) = 33 reservations fit and the rest must fail.
 * Every successful reservation is released afterwards, so the suite
 * leaves the budget row empty for the next run.
 */
const hasDb = Boolean(process.env.DATABASE_URL && (process.env.APP_DATABASE_URL ?? process.env.DATABASE_URL));
if (!hasDb && process.env.REQUIRE_DB_TESTS === "1") throw new Error("REQUIRE_DB_TESTS=1 but DB env missing");
const d = hasDb ? describe : describe.skip;

d("Prompt 04 §9: global AI budget under concurrency", () => {
  const user = { id: randomUUID().replace(/-/g, ""), email: `aib-${randomUUID()}@example.test`, name: "AIB" };
  let tenantId = "";
  const owner = () => ownerDb();

  beforeAll(async () => {
    await ownerDb().insert(userTable).values([user]);
    tenantId = (await createTenantForUser(appDb(), user.id, {
      businessNameAr: "شركة الميزانية", timezone: "Africa/Cairo", quietStart: "21:00", quietEnd: "09:00",
      fridayMorningSkip: false, defaultTermsDays: 14, tone: "polite", consent: true,
    })).tenantId;
  });
  afterAll(async () => {
    const o = ownerDb();
    if (tenantId) await o.delete(tenants).where(eq(tenants.id, tenantId));
    await o.delete(userTable).where(eq(userTable.id, user.id));
  });

  it("40 concurrent reservations fit exactly floor(available / reserve) — the rest fail, none over-reserve", async () => {
    await reconcileStaleAiReservations(owner());
    const [before] = await owner().select().from(aiGlobalBudget).where(eq(aiGlobalBudget.singletonId, 1));
    const now = new Date();
    const period = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
    const activePeriod = before?.periodStart === period;
    const spentBefore = activePeriod ? (before?.spentUsdMicros ?? 0n) : 0n;
    const reservedBefore = activePeriod ? (before?.reservedUsdMicros ?? 0n) : 0n;
    const capUsd = Number(process.env.AI_GLOBAL_MONTHLY_USD_CAP ?? 50);
    const reserveUsd = Math.min(Number(process.env.AI_GLOBAL_REQUEST_RESERVE_USD ?? 1.5), capUsd);
    const capMicros = BigInt(Math.round(capUsd * 1_000_000));
    const reserveMicros = BigInt(Math.round(reserveUsd * 1_000_000));
    const available = capMicros > (spentBefore + reservedBefore) ? capMicros - spentBefore - reservedBefore : 0n;
    const expectedFit = Math.min(40, Number(available / reserveMicros));

    const keys = Array.from({ length: 40 }, () => randomUUID());
    const settled = await Promise.allSettled(
      keys.map((key) => reserveGlobalAiBudget(owner(), tenantId, key, "gemini-3.8-flash")),
    );
    const okKeys = settled.flatMap((r, i) => r.status === "fulfilled" ? [keys[i]!] : []);
    try {
      const ok = settled.filter((r) => r.status === "fulfilled");
      const failed = settled.filter((r) => r.status === "rejected");
      expect(ok.length).toBe(expectedFit);
      expect(failed.length).toBe(40 - expectedFit);
      for (const f of failed) {
        expect((f as PromiseRejectedResult).reason).toBeInstanceOf(AppError);
        expect(((f as PromiseRejectedResult).reason as AppError).code).toBe("AI_GLOBAL_BUDGET_EXCEEDED");
      }
      const [row] = await owner().select().from(aiGlobalBudget).where(eq(aiGlobalBudget.singletonId, 1));
      expect(row?.reservedUsdMicros).toBe(reservedBefore + BigInt(expectedFit) * reserveMicros);
    } finally {
      // Cleanup: release every reservation that succeeded even if an assertion fails.
      await Promise.all(okKeys.map((key) => releaseGlobalAiBudget(owner(), key)));
    }
    const [clean] = await owner().select().from(aiGlobalBudget).where(eq(aiGlobalBudget.singletonId, 1));
    expect(clean?.reservedUsdMicros).toBe(reservedBefore);
  });

  it("reaps stale reserved rows so crashed calls cannot permanently exhaust the cap", async () => {
    const staleKey = randomUUID();
    const [before] = await owner().select().from(aiGlobalBudget).where(eq(aiGlobalBudget.singletonId, 1));
    const reservedBefore = before?.reservedUsdMicros ?? 0n;
    const { reservedUsdMicros } = await reserveGlobalAiBudget(owner(), tenantId, staleKey, "gemini-3.8-flash");
    const expiredAt = new Date(Date.now() - 20 * 60_000);
    await owner().update(aiGlobalUsage).set({ createdAt: expiredAt }).where(eq(aiGlobalUsage.requestKey, staleKey));

    const reaped = await reconcileStaleAiReservations(owner(), 15 * 60_000);
    expect(reaped).toBeGreaterThanOrEqual(1);
    const [usage] = await owner().select().from(aiGlobalUsage).where(eq(aiGlobalUsage.requestKey, staleKey));
    expect(usage?.status).toBe("released");
    const [after] = await owner().select().from(aiGlobalBudget).where(eq(aiGlobalBudget.singletonId, 1));
    expect(after?.reservedUsdMicros).toBe(reservedBefore);
    expect(reservedUsdMicros).toBeGreaterThan(0n);
  });

  it("records the full token-cost estimate when it exceeds the admission cap", async () => {
    const key = randomUUID();
    const [before] = await owner().select().from(aiGlobalBudget).where(eq(aiGlobalBudget.singletonId, 1));
    const spentBefore = before?.spentUsdMicros ?? 0n;
    const reservedBefore = before?.reservedUsdMicros ?? 0n;
    const capUsd = Number(process.env.AI_GLOBAL_MONTHLY_USD_CAP ?? 50);
    const actual = estimateAiCostUsdMicros("gemini-3.8-flash", 0, 20_000_000);
    expect(actual).toBeGreaterThan(BigInt(Math.round(capUsd * 1_000_000)));

    try {
      const { budgetPeriod } = await reserveGlobalAiBudget(owner(), tenantId, key, "gemini-3.8-flash");
      await settleGlobalAiBudget(owner(), key, 0, 20_000_000, "gemini-3.8-flash", budgetPeriod);
      const [overrun] = await owner().select().from(aiGlobalBudget).where(eq(aiGlobalBudget.singletonId, 1));
      expect(overrun?.spentUsdMicros).toBe(spentBefore + actual);
      expect(overrun?.reservedUsdMicros).toBe(reservedBefore);

      await expect(reserveGlobalAiBudget(owner(), tenantId, randomUUID(), "gemini-3.8-flash"))
        .rejects.toMatchObject({ code: "AI_GLOBAL_BUDGET_EXCEEDED" });
    } finally {
      // Keep the singleton budget isolated for other suites in a shared DB.
      await releaseGlobalAiBudget(owner(), key).catch(() => {});
      await owner().update(aiGlobalBudget).set({ spentUsdMicros: spentBefore }).where(eq(aiGlobalBudget.singletonId, 1));
    }
  });

  it("settle converts reserved to spent at the actual token cost; release returns the rest", async () => {
    const settleKey = randomUUID();
    const releaseKey = randomUUID();
    const [before] = await owner().select().from(aiGlobalBudget).where(eq(aiGlobalBudget.singletonId, 1));
    const spentBefore = before?.spentUsdMicros ?? 0n;
    const reservedBefore = before?.reservedUsdMicros ?? 0n;

    try {
      await reserveGlobalAiBudget(owner(), tenantId, settleKey, "gemini-3.8-flash");
      await reserveGlobalAiBudget(owner(), tenantId, releaseKey, "gemini-3.8-flash");
      // 1,000 in + 1,000 out on gemini-3.8-flash ($0.75/$3.75 per M) = 4,500 micros.
      await settleGlobalAiBudget(owner(), settleKey, 1000, 1000, "gemini-3.8-flash");
      expect(estimateAiCostUsdMicros("gemini-3.8-flash", 1000, 1000)).toBe(4500n);
      await releaseGlobalAiBudget(owner(), releaseKey);

      const [after] = await owner().select().from(aiGlobalBudget).where(eq(aiGlobalBudget.singletonId, 1));
      expect(after?.spentUsdMicros).toBe(spentBefore + 4500n);
      expect(after?.reservedUsdMicros).toBe(reservedBefore);
      // Settling twice is a no-op (the usage row is no longer "reserved").
      await settleGlobalAiBudget(owner(), settleKey, 1000, 1000, "gemini-3.8-flash");
      const [twice] = await owner().select().from(aiGlobalBudget).where(eq(aiGlobalBudget.singletonId, 1));
      expect(twice?.spentUsdMicros).toBe(spentBefore + 4500n);
    } finally {
      await releaseGlobalAiBudget(owner(), settleKey).catch(() => {});
      await releaseGlobalAiBudget(owner(), releaseKey).catch(() => {});
      await owner().update(aiGlobalBudget).set({ spentUsdMicros: spentBefore }).where(eq(aiGlobalBudget.singletonId, 1));
    }
  });
});
