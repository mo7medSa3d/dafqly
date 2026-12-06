import { and, desc, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import {
  AppError, allocatePayment, decideGatewayCallback, isTerminalStatus, localDateOf, normalizeCurrencyCode, outstandingForLink,
  parseMoney, parsePaymobCallback, planReversalAllocations, redactPaymobPayload,
  reconcileGateway, type SupportedCurrency, type PaymobCallback, type PaymobTxnLike,
} from "@tahseel/core";
import { verifyPaymobHmac } from "@tahseel/core/payments-crypto";
import {
  auditLog, debtors, invoices, paymentAllocations, paymentLinks, payments, subscriptionInvoices, tenants, webhookEvents,
} from "@tahseel/db/schema";
import { withTenant, type Db } from "@tahseel/db";
import { FakePaymentProvider, PaymobProvider, type PaymentProvider } from "@tahseel/providers";
import { env } from "./env";
import { appDb, ownerDb } from "./db";
import { lockDebtor, lockDebtorInvoices, lockInvoicesById, recomputeDebtorCredit, recomputeInvoicesPaid } from "./ledger";
import { replanLater } from "./engine";

/**
 * F5 gateway services (BUILD_PLAN §7-F5, ADR-019/020): Paymob payment links,
 * the HMAC-verified webhook that is the ONLY fulfilment path, refunds as
 * reversing payments, claimed-payment confirm/reject, and reconciliation.
 * The provider is injected (fake in tests, Paymob adapter when configured);
 * no real Paymob call ever happens from dev/CI/tests.
 */

export interface GatewayDeps {
  app: Db;
  owner: Db;
  provider: PaymentProvider;
  hmacSecret: string;
  appUrl: string;
}

function parseIntegrationIds(raw: string | undefined): number[] {
  return (raw ?? "").split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
}

/** Resolve the payment provider from env: the real Paymob adapter only when fully configured, otherwise the fake. */
export function paymentProviderFromEnv(): PaymentProvider {
  const e = env();
  const integrationIds = parseIntegrationIds(e.PAYMOB_INTEGRATION_ID);
  if (e.PAYMOB_SECRET_KEY && e.PAYMOB_PUBLIC_KEY && integrationIds.length > 0) {
    return new PaymobProvider({
      secretKey: e.PAYMOB_SECRET_KEY, publicKey: e.PAYMOB_PUBLIC_KEY,
      integrationIds, baseUrl: e.PAYMOB_BASE_URL || "https://accept.paymob.com",
    });
  }
  return new FakePaymentProvider();
}

export function gatewayDeps(): GatewayDeps {
  const e = env();
  return {
    app: appDb(), owner: ownerDb(), provider: paymentProviderFromEnv(),
    hmacSecret: e.PAYMOB_HMAC_SECRET ?? "", appUrl: e.APP_URL,
  };
}

/** True when a real Paymob account is configured (the fake does not count). */
export function realGatewayConfigured(): boolean {
  const e = env();
  return Boolean(e.PAYMOB_SECRET_KEY && e.PAYMOB_PUBLIC_KEY && parseIntegrationIds(e.PAYMOB_INTEGRATION_ID).length > 0);
}

async function audit(tx: Db, tenantId: string, actor: string | null, action: string, entity: string, entityId: string, after: unknown) {
  await tx.insert(auditLog).values({
    tenantId, actorUserId: actor, action, entity, entityId,
    before: null, after: (after ?? null) as never,
  });
}

// ------------------------------------------------------------ payment links
export const createGatewayLinkInput = z.object({
  debtorId: z.string().uuid(),
  invoiceId: z.string().uuid().optional(),
  /** M8: a retried call with the same key returns the original link. */
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});
export type CreateGatewayLinkInput = z.infer<typeof createGatewayLinkInput>;

export interface PaymentLinkView {
  id: string; debtorId: string; invoiceId: string | null;
  amountMinor: string; checkoutUrl: string; status: string; expiresAt: string;
  specialReference: string;
  /** "paymob" = real checkout, "fake" = simulated link (F-02: the UI must
   * label these SIMULATED so nobody mistakes a demo link for real money). */
  provider: "paymob" | "fake";
}

function toPaymentLinkView(row: typeof paymentLinks.$inferSelect): PaymentLinkView {
  return {
    id: row.id, debtorId: row.debtorId, invoiceId: row.invoiceId,
    amountMinor: row.amountMinor.toString(), checkoutUrl: row.checkoutUrl,
    status: row.status, expiresAt: row.expiresAt.toISOString(),
    provider: row.provider === "paymob" ? "paymob" : "fake",
    // The merchant's own correlation reference (Paymob shows it as the
    // order's merchant_order_id) — needed for support reconciliation.
    specialReference: row.specialReference,
  };
}

export async function createGatewayLink(
  deps: GatewayDeps, tenantId: string, actor: string,
  input: CreateGatewayLinkInput, opts: { redirectionUrl?: string } = {},
): Promise<PaymentLinkView> {
  // M8: replay — check idempotency key BEFORE pricing so retries on paid links replay cleanly.
  if (input.idempotencyKey) {
    const replay = await withTenant(deps.app, tenantId, async (tx) => {
      const [row] = await tx.select().from(paymentLinks)
        .where(and(eq(paymentLinks.tenantId, tenantId), eq(paymentLinks.idempotencyKey, input.idempotencyKey!)));
      return row ?? null;
    });
    if (replay) return toPaymentLinkView(replay);
  }

  // Read + price inside RLS first: the amount comes from the ledger only.
  const priced = await withTenant(deps.app, tenantId, async (tx) => {
    const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
    if (!tenant) throw new AppError("NOT_FOUND", "Tenant not found", 404);
    if (tenant.settings.gatewayEnabled === false) {
      throw new AppError("GATEWAY_DISABLED", "Gateway payments are disabled for this tenant", 400);
    }
    const [debtor] = await tx.select().from(debtors)
      .where(and(eq(debtors.id, input.debtorId), isNull(debtors.deletedAt)));
    if (!debtor) throw new AppError("NOT_FOUND", "Debtor not found", 404);
    const invs = await tx.select().from(invoices).where(eq(invoices.debtorId, input.debtorId));
    let currency: SupportedCurrency = normalizeCurrencyCode(tenant.settings.currency);
    if (input.invoiceId) {
      const inv = invs.find((i) => i.id === input.invoiceId);
      if (!inv) throw new AppError("NOT_FOUND", "Invoice not found", 404);
      currency = normalizeCurrencyCode(inv.currency);
    }
    const scopedInvoices = input.invoiceId ? invs : invs.filter((i) => i.currency === currency);
    const amountMinor = outstandingForLink(
      scopedInvoices.map((i) => ({ id: i.id, amountMinor: i.amountMinor, paidMinor: i.paidMinor, status: i.status })),
      input.invoiceId ?? null,
    );
    if (amountMinor <= 0n) throw new AppError("NOTHING_DUE", "Nothing is due for this payment link", 400);
    return { debtor, amountMinor, currency };
  });

  const reference = `tahseel_${uuidv7()}`;
  // Safety: a production deploy without Paymob keys must fail loudly here
  // rather than mint worthless fake checkout links (e2e opts in explicitly
  // via PAYMOB_ALLOW_FAKE=true).
  const e = env();
  if (deps.provider instanceof FakePaymentProvider && e.NODE_ENV === "production" && !e.PAYMOB_ALLOW_FAKE) {
    throw new AppError("GATEWAY_NOT_CONFIGURED", "Paymob is not configured for this deployment", 503);
  }
  const created = await deps.provider.createPaymentLink({
    reference, amountMinor: priced.amountMinor, currency: priced.currency,
    debtorName: priced.debtor.displayName, debtorPhone: priced.debtor.phoneE164,
    notificationUrl: `${deps.appUrl}/api/webhooks/paymob`,
    redirectionUrl: opts.redirectionUrl ?? deps.appUrl,
  });

  try {
    return await withTenant(deps.app, tenantId, async (tx) => {
      // H12: re-price inside the insert tx with the invoices locked — the
      // outstanding may have moved while the provider call was in flight.
      // A stale price fails closed (409 PRICE_CHANGED) instead of minting
      // a link for the wrong amount; the intention simply expires unused.
      const locked = await lockDebtorInvoices(tx, input.debtorId);
      const targets = locked.filter((i) => i.currency === priced.currency).map((i) => ({
        id: i.id, amountMinor: i.amountMinor, paidMinor: i.paidMinor, dueOn: i.dueOn, status: i.status,
      }));
      const current = outstandingForLink(targets, input.invoiceId ?? null);
      if (current !== priced.amountMinor) {
        throw new AppError("PRICE_CHANGED", "The amount due changed while the link was being created; please try again", 409);
      }
      const values = {
        tenantId, debtorId: input.debtorId, invoiceId: input.invoiceId ?? null,
        amountMinor: priced.amountMinor, currency: priced.currency,
        provider: deps.provider instanceof PaymobProvider ? "paymob" : "fake",
        specialReference: reference, providerIntentionId: created.transactionId,
        checkoutUrl: created.url, status: "pending" as const, expiresAt: created.expiresAt,
        idempotencyKey: input.idempotencyKey ?? null,
      };
      const inserted = input.idempotencyKey
        ? await tx.insert(paymentLinks).values(values)
          .onConflictDoNothing({ target: [paymentLinks.tenantId, paymentLinks.idempotencyKey] }).returning()
        : await tx.insert(paymentLinks).values(values).returning();
      let row = inserted[0];
      if (!row && input.idempotencyKey) {
        // A concurrent identical request won the race — return its link.
        [row] = await tx.select().from(paymentLinks)
          .where(and(eq(paymentLinks.tenantId, tenantId), eq(paymentLinks.idempotencyKey, input.idempotencyKey)));
        if (row) return toPaymentLinkView(row);
        throw new AppError("CONFLICT", "Payment link creation conflicted; please retry", 409);
      }
      await audit(tx, tenantId, actor, "payment_link.created", "payment_link", row!.id, {
        amountMinor: priced.amountMinor.toString(), invoiceId: input.invoiceId ?? null,
      });
      return toPaymentLinkView(row!);
    });
  } catch (err) {
    if (err instanceof AppError && err.code === "PRICE_CHANGED") {
      // The provider intention exists but is unused (it expires); record it
      // so support can trace it, then fail closed.
      await withTenant(deps.app, tenantId, async (tx) => {
        await audit(tx, tenantId, actor, "payment_link.price_changed", "payment_link", reference, {
          amountMinor: priced.amountMinor.toString(), providerIntentionId: created.transactionId,
        });
      }).catch(() => undefined);
    }
    throw err;
  }
}

export async function listPaymentLinks(app: Db, tenantId: string, debtorId: string): Promise<PaymentLinkView[]> {
  return withTenant(app, tenantId, async (tx) => {
    const rows = await tx.select().from(paymentLinks)
      .where(and(eq(paymentLinks.tenantId, tenantId), eq(paymentLinks.debtorId, debtorId))).orderBy(desc(paymentLinks.createdAt));
    return rows.map(toPaymentLinkView);
  });
}

// ------------------------------------------------------------------ webhook
export interface WebhookOutcome {
  outcome: "fulfilled" | "duplicate" | "reversed" | "ignored" | "unmatched";
  reason?: string;
  paymentId?: string;
}

interface ReversalPlan {
  allocations: { invoiceId: string; amountMinor: bigint }[];
  reversedMinor: bigint;
}

/**
 * Plan a reversal against the still-reversible allocations of an original
 * payment. Only live reversals count: a rejected refund intent never moved
 * money, so its (already deleted or never-counted) allocations must not
 * reduce the net. The affected invoices are locked (F01) before planning.
 */
async function loadReversalPlan(tx: Db, original: typeof payments.$inferSelect, refundMinor: bigint): Promise<ReversalPlan | null> {
  if (refundMinor <= 0n) return null;
  const related = await tx.select().from(paymentAllocations)
    .where(eq(paymentAllocations.paymentId, original.id));
  const reversals = await tx.select().from(payments)
    .where(and(eq(payments.reversalOf, original.id), ne(payments.status, "rejected")));
  const alreadyReversed = reversals.reduce((s, r) => s - r.amountMinor, 0n);
  const maxReversible = original.amountMinor - alreadyReversed;
  if (maxReversible <= 0n) return null;
  const targetRefund = refundMinor < maxReversible ? refundMinor : maxReversible;

  const reversalAllocs = reversals.length === 0 ? [] : await tx.select().from(paymentAllocations)
    .where(inArray(paymentAllocations.paymentId, reversals.map((r) => r.id)));
  // Net still-reversible allocations per invoice (original minus prior reversals).
  const net = new Map<string, bigint>();
  for (const a of [...related, ...reversalAllocs]) {
    net.set(a.invoiceId, (net.get(a.invoiceId) ?? 0n) + a.amountMinor);
  }
  const netAllocs = [...net.entries()]
    .filter(([, v]) => v > 0n)
    .map(([invoiceId, amountMinor]) => ({ invoiceId, amountMinor }));
  await lockDebtor(tx, original.debtorId);
  await lockInvoicesById(tx, netAllocs.map((a) => a.invoiceId));
  const plan = planReversalAllocations(netAllocs, targetRefund);
  return { allocations: plan.allocations, reversedMinor: targetRefund };
}

async function insertReversal(
  tx: Db, tenantId: string, actor: string | null,
  original: typeof payments.$inferSelect, refundMinor: bigint,
  gateway: { transactionId: string; orderId: string }, receivedOn: string,
): Promise<{ id: string; reversedMinor: bigint; invoiceIds: string[] } | null> {
  const plan = await loadReversalPlan(tx, original, refundMinor);
  if (!plan) return null;
  const id = uuidv7();
  await tx.insert(payments).values({
    id, tenantId, debtorId: original.debtorId, invoiceId: original.invoiceId,
    amountMinor: -plan.reversedMinor, currency: original.currency, method: "gateway", receivedOn,
    referenceNo: gateway.transactionId, status: "confirmed", source: "gateway_webhook",
    gatewayTransactionId: gateway.transactionId, gatewayOrderId: gateway.orderId,
    reversalOf: original.id, confirmedBy: actor,
  });
  if (plan.allocations.length > 0) {
    await tx.insert(paymentAllocations).values(
      plan.allocations.map((a) => ({ tenantId, paymentId: id, invoiceId: a.invoiceId, amountMinor: a.amountMinor })),
    );
    await recomputeInvoicesPaid(tx, tenantId, plan.allocations.map((a) => a.invoiceId));
  } else {
    await recomputeDebtorCredit(tx, tenantId, original.debtorId);
  }
  await audit(tx, tenantId, actor, "payment.reversed", "payment", id, {
    reversalOf: original.id, reversedMinor: plan.reversedMinor.toString(),
  });
  return { id, reversedMinor: plan.reversedMinor, invoiceIds: plan.allocations.map((a) => a.invoiceId) };
}

/**
 * The Paymob webhook: HMAC first, inbox second, fulfilment last (ADR-019).
 * Throws AppError with status 503 (not configured), 400 (bad payload) or 401
 * (bad HMAC — nothing is stored in that case). Every verified callback,
 * including duplicates and ignores, is recorded in the webhook inbox.
 */
export async function handlePaymobCallback(
  deps: GatewayDeps, payload: unknown, receivedHmac: string | undefined, now: Date,
): Promise<WebhookOutcome> {
  if (!deps.hmacSecret) throw new AppError("WEBHOOK_NOT_CONFIGURED", "PAYMOB_HMAC_SECRET is not set", 503);
  const rawObj = (payload as { obj?: unknown } | null)?.obj;
  if (!rawObj || typeof rawObj !== "object") throw new AppError("BAD_PAYLOAD", "payload has no transaction object", 400);
  if (!verifyPaymobHmac(rawObj as PaymobTxnLike, receivedHmac, deps.hmacSecret)) {
    throw new AppError("BAD_HMAC", "HMAC verification failed", 401);
  }
  let cb: PaymobCallback;
  try {
    cb = parsePaymobCallback(payload);
  } catch {
    throw new AppError("BAD_PAYLOAD", "payload is not a valid Paymob transaction callback", 400);
  }

  // Inbox (platform-level, owner connection): identical redeliveries dedupe.
  // M3: store the redacted payload — source_data (masked PAN) never persists.
  const dedupeKey = `paymob:${cb.transactionId}:${cb.success}:${cb.isRefunded}:${cb.isVoided}:${cb.pending}`;
  const insertedWebhook = await deps.owner.insert(webhookEvents).values({
    provider: "paymob",
    dedupeKey,
    payload: redactPaymobPayload(payload) as Record<string, unknown>,
    processedAt: null,
  }).onConflictDoNothing().returning({ id: webhookEvents.id });
  if (insertedWebhook.length === 0) {
    const [existingWebhook] = await deps.owner.select({ processedAt: webhookEvents.processedAt })
      .from(webhookEvents).where(eq(webhookEvents.dedupeKey, dedupeKey));
    if (existingWebhook?.processedAt !== null && existingWebhook?.processedAt !== undefined) {
      return { outcome: "duplicate" };
    }
  }

  if (!cb.specialReference) {
    await deps.owner.update(webhookEvents).set({ processedAt: now, processError: null }).where(eq(webhookEvents.dedupeKey, dedupeKey));
    return { outcome: "unmatched", reason: "no special_reference" };
  }
  const [link] = await deps.owner.select().from(paymentLinks)
    .where(eq(paymentLinks.specialReference, cb.specialReference));
  if (!link) {
    if (cb.specialReference.startsWith("sub_")) {
      const subInvoiceId = cb.specialReference.slice(4);
      const [sub] = z.string().uuid().safeParse(subInvoiceId).success
        ? await deps.owner.select().from(subscriptionInvoices).where(eq(subscriptionInvoices.id, subInvoiceId))
        : [];
      if (sub) {
        let subResult: WebhookOutcome;
        try {
          if (!cb.success || cb.pending || cb.isRefunded || cb.isVoided) {
            subResult = {
              outcome: "ignored",
              reason: cb.isRefunded || cb.isVoided ? "subscription_reversal_ignored" : cb.pending ? "pending" : "failed",
            };
          } else if (cb.amountMinor !== sub.amountMinor) {
            subResult = { outcome: "ignored", reason: "amount_mismatch" };
          } else {
            subResult = await withTenant(deps.app, sub.tenantId, async (tx): Promise<WebhookOutcome> => {
              const [lockedSub] = await tx.select().from(subscriptionInvoices)
                .where(and(eq(subscriptionInvoices.tenantId, sub.tenantId), eq(subscriptionInvoices.id, sub.id)))
                .for("update");
              if (!lockedSub) return { outcome: "unmatched", reason: "unknown special_reference" };
              if (lockedSub.status === "paid") return { outcome: "duplicate" };
              if (lockedSub.status === "void") return { outcome: "ignored", reason: "subscription_invoice_void" };
              const [subTenant] = await tx.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, lockedSub.tenantId));
              const expectedCurrency = normalizeCurrencyCode(subTenant?.settings?.currency);
              if (cb.currency !== expectedCurrency) {
                return { outcome: "ignored", reason: "currency_mismatch" };
              }
              await tx.update(subscriptionInvoices)
                .set({ status: "paid", providerRef: cb.transactionId, updatedAt: now })
                .where(eq(subscriptionInvoices.id, lockedSub.id));
              await tx.update(tenants)
                .set({ plan: lockedSub.planKey, updatedAt: now })
                .where(eq(tenants.id, lockedSub.tenantId));
              await audit(tx, lockedSub.tenantId, null, "tenant.plan_changed", "tenant", lockedSub.tenantId, {
                planKey: lockedSub.planKey, invoiceId: lockedSub.id, transactionId: cb.transactionId, via: "paymob_webhook",
              });
              return { outcome: "fulfilled" };
            });
          }
          await deps.owner.update(webhookEvents)
            .set({ processedAt: now, processError: null })
            .where(eq(webhookEvents.dedupeKey, dedupeKey));
          return subResult;
        } catch (err) {
          await deps.owner.update(webhookEvents)
            .set({ processError: (err instanceof Error ? err.message : String(err)).slice(0, 1000) })
            .where(eq(webhookEvents.dedupeKey, dedupeKey))
            .catch(() => undefined);
          throw err;
        }
      }
    }
    await deps.owner.update(webhookEvents).set({ processedAt: now, processError: null }).where(eq(webhookEvents.dedupeKey, dedupeKey));
    return { outcome: "unmatched", reason: "unknown special_reference" };
  }
  const tenantId = link.tenantId;

  let result: WebhookOutcome & { replan: string[] };
  try {
    result = await withTenant(deps.app, tenantId, async (tx): Promise<WebhookOutcome & { replan: string[] }> => {
      const [lockedLink] = await tx.select().from(paymentLinks)
        .where(eq(paymentLinks.id, link.id))
        .for("update");
      if (!lockedLink) return { outcome: "unmatched", reason: "unknown special_reference", replan: [] };

      const isReversalCb = cb.isRefunded || cb.isVoided;
      const reversalTxnId = `rev:${cb.transactionId}`;
      const [existing] = await tx.select().from(payments)
        .where(isReversalCb
          ? or(and(eq(payments.gatewayTransactionId, cb.transactionId), isNotNull(payments.reversalOf)), eq(payments.gatewayTransactionId, reversalTxnId))
          : eq(payments.gatewayTransactionId, cb.transactionId));
      if (!existing && cb.currency !== lockedLink.currency) {
        await audit(tx, tenantId, null, "payment_link.callback_ignored", "payment_link", lockedLink.id, {
          reason: "currency_mismatch", expectedCurrency: lockedLink.currency, callbackCurrency: cb.currency, transactionId: cb.transactionId,
        });
        return { outcome: "ignored", reason: "currency_mismatch", replan: [] };
      }

      const decision = decideGatewayCallback(cb, {
        link: { amountMinor: lockedLink.amountMinor, status: lockedLink.status, expiresAt: lockedLink.expiresAt },
        now, txnAlreadyProcessed: Boolean(existing),
      });
      if (decision.action === "duplicate") return { outcome: "duplicate", replan: [] };

      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
      const receivedOn = localDateOf(now, tenant?.timezone ?? "Africa/Cairo");

      if (decision.action === "ignore") {
        if (decision.reason === "amount_mismatch" && lockedLink.status === "pending") {
          await tx.update(paymentLinks).set({ status: "amount_mismatch", updatedAt: now })
            .where(eq(paymentLinks.id, lockedLink.id));
        }
        if (decision.reason === "link_expired" && lockedLink.status === "pending") {
          await tx.update(paymentLinks).set({ status: "expired", updatedAt: now })
            .where(eq(paymentLinks.id, lockedLink.id));
        }
        await audit(tx, tenantId, null, "payment_link.callback_ignored", "payment_link", lockedLink.id, {
          reason: decision.reason, transactionId: cb.transactionId,
        });
        return { outcome: "ignored", reason: decision.reason, replan: [] };
      }

      if (decision.action === "reverse") {
        let original: typeof payments.$inferSelect | undefined;
        if (lockedLink.paidPaymentId) {
          [original] = await tx.select().from(payments).where(eq(payments.id, lockedLink.paidPaymentId)).for("update");
        }
        if (!original) {
          const byOrder = await tx.select().from(payments)
            .where(and(eq(payments.gatewayOrderId, cb.orderId), eq(payments.status, "confirmed"), isNull(payments.reversalOf)))
            .orderBy(desc(payments.createdAt))
            .limit(1)
            .for("update");
          original = byOrder[0];
        }
        if (!original) return { outcome: "unmatched", reason: "reversal without an original payment", replan: [] };
        if (cb.currency !== original.currency) {
          await audit(tx, tenantId, null, "payment_link.callback_ignored", "payment_link", lockedLink.id, {
            reason: "currency_mismatch", expectedCurrency: original.currency, callbackCurrency: cb.currency, transactionId: cb.transactionId,
          });
          return { outcome: "ignored", reason: "currency_mismatch", replan: [] };
        }
        const revGatewayTxnId = original.gatewayTransactionId === cb.transactionId ? reversalTxnId : cb.transactionId;
        // If a merchant-initiated refund intent is currently in flight (status='claimed',
        // gatewayTransactionId IS NULL), confirm it instead of inserting a second reversal.
        const [claimedReversal] = await tx.select().from(payments)
          .where(and(eq(payments.reversalOf, original.id), eq(payments.status, "claimed"), isNull(payments.gatewayTransactionId)))
          .limit(1)
          .for("update");
        if (claimedReversal) {
          await lockDebtor(tx, original.debtorId);
          const allocs = await tx.select({ invoiceId: paymentAllocations.invoiceId }).from(paymentAllocations)
            .where(eq(paymentAllocations.paymentId, claimedReversal.id));
          await lockInvoicesById(tx, allocs.map((a) => a.invoiceId));
          await tx.update(payments).set({ status: "confirmed", gatewayTransactionId: revGatewayTxnId, updatedAt: now })
            .where(eq(payments.id, claimedReversal.id));
          if (allocs.length > 0) await recomputeInvoicesPaid(tx, tenantId, allocs.map((a) => a.invoiceId));
          else await recomputeDebtorCredit(tx, tenantId, original.debtorId);
          await audit(tx, tenantId, null, "payment.refunded", "payment", claimedReversal.id, {
            originalPaymentId: original.id, refundTransactionId: revGatewayTxnId, via: "webhook",
          });
          return { outcome: "reversed", paymentId: claimedReversal.id, replan: allocs.map((a) => a.invoiceId) };
        }
        const reversal = await insertReversal(tx, tenantId, null, original, decision.amountMinor,
          { transactionId: revGatewayTxnId, orderId: cb.orderId }, receivedOn);
        if (!reversal) return { outcome: "duplicate", reason: "already fully reversed", replan: [] };
        return { outcome: "reversed", paymentId: reversal.id, replan: reversal.invoiceIds };
      }

      // fulfil: allocate the verified amount in the link's currency. The linked
      // invoice is served first; any remainder flows oldest-due-first over the
      // debtor's other open invoices in the same currency. Lock the debtor before
      // invoices, matching the manual-payment path, because the schema stores
      // only ONE credit currency.
      const linkCurrency = lockedLink.currency;
      const lockedDebtor = await lockDebtor(tx, lockedLink.debtorId);
      if (!lockedDebtor) return { outcome: "unmatched", reason: "debtor no longer exists", replan: [] };
      const invs = (await lockDebtorInvoices(tx, lockedLink.debtorId)).filter((i) => i.currency === linkCurrency);
      const targets = invs.map((i) => ({
        invoiceId: i.id, amountMinor: i.amountMinor, paidMinor: i.paidMinor, dueOn: i.dueOn, status: i.status,
      }));
      const linked = lockedLink.invoiceId ? targets.filter((t) => t.invoiceId === lockedLink.invoiceId) : [];
      const others = lockedLink.invoiceId ? targets.filter((t) => t.invoiceId !== lockedLink.invoiceId) : targets;
      const first = allocatePayment(cb.amountMinor, linked);
      const second = allocatePayment(first.creditMinor, others);
      const allocations = [...first.allocations, ...second.allocations];
      if (lockedDebtor.creditMinor !== 0n && lockedDebtor.creditCurrency !== linkCurrency && second.creditMinor > 0n) {
        // Paymob has already captured funds, but a second currency credit
        // cannot be represented safely in this schema. Roll back the callback
        // transaction so the provider can retry after a finance operator
        // resolves the existing foreign-currency credit; never overwrite it.
        throw new AppError("CURRENCY_CREDIT_CONFLICT", "Customer has an existing credit balance in another currency; reconcile it before booking this Paymob overpayment", 409);
      }
      if (lockedDebtor.creditMinor === 0n && lockedDebtor.creditCurrency !== linkCurrency) {
        await tx.update(debtors).set({ creditCurrency: linkCurrency, updatedAt: now }).where(eq(debtors.id, lockedLink.debtorId));
      }
      const paymentId = uuidv7();
      // H03: a concurrent duplicate callback can pass the txnAlreadyProcessed
      // check above; the per-tenant unique index is the arbiter — a 0-row
      // insert means the twin won, and this delivery is a duplicate, not a 500.
      const inserted = await tx.insert(payments).values({
        id: paymentId, tenantId, debtorId: lockedLink.debtorId,
        invoiceId: allocations[0]?.invoiceId ?? lockedLink.invoiceId,
        amountMinor: cb.amountMinor, currency: linkCurrency, method: "gateway", receivedOn,
        referenceNo: cb.transactionId, status: "confirmed", source: "gateway_webhook",
        gatewayTransactionId: cb.transactionId, gatewayOrderId: cb.orderId,
      }).onConflictDoNothing({ target: [payments.tenantId, payments.gatewayTransactionId] })
        .returning({ id: payments.id });
      if (inserted.length === 0) return { outcome: "duplicate", replan: [] };
      if (allocations.length > 0) {
        await tx.insert(paymentAllocations).values(
          allocations.map((a) => ({ tenantId, paymentId, invoiceId: a.invoiceId, amountMinor: a.amountMinor })),
        );
        await recomputeInvoicesPaid(tx, tenantId, allocations.map((a) => a.invoiceId));
      } else {
        // F05: a fulfilment with no open invoice left is pure credit — the
        // per-invoice recompute above never runs, so recompute explicitly.
        await recomputeDebtorCredit(tx, tenantId, lockedLink.debtorId);
      }
      await tx.update(paymentLinks).set({ status: "paid", paidPaymentId: paymentId, updatedAt: now })
        .where(eq(paymentLinks.id, lockedLink.id));
      await audit(tx, tenantId, null, "payment.gateway_confirmed", "payment", paymentId, {
        amountMinor: cb.amountMinor.toString(), transactionId: cb.transactionId,
        allocations: allocations.length, creditMinor: second.creditMinor.toString(),
      });
      return { outcome: "fulfilled", paymentId, replan: allocations.map((a) => a.invoiceId) };
    });
    await deps.owner.update(webhookEvents)
      .set({ processedAt: now, processError: null })
      .where(eq(webhookEvents.dedupeKey, dedupeKey));
  } catch (err) {
    await deps.owner.update(webhookEvents)
      .set({ processError: (err instanceof Error ? err.message : String(err)).slice(0, 1000) })
      .where(eq(webhookEvents.dedupeKey, dedupeKey))
      .catch(() => undefined);
    throw err;
  }

  for (const invoiceId of result.replan) replanLater(tenantId, invoiceId);
  return { outcome: result.outcome, reason: result.reason, paymentId: result.paymentId };
}

// ------------------------------------------------------------------- refunds
export const refundInput = z.object({
  paymentId: z.string().uuid(),
  amount: z.string().trim().min(1).max(32).optional(), // decimal string in payment currency; omitted = refund everything remaining
});
export type RefundInputType = z.infer<typeof refundInput>;

/**
 * Merchant-initiated refund, intent-first (H3 outbox pattern):
 * 1. Tx1 — lock the original payment FOR UPDATE, validate the remainder
 *    (live reversals only: claimed + confirmed count, rejected do not),
 *    plan the reversal and write the reversal row + its allocations as
 *    CLAIMED. The allocations reserve the per-invoice amounts, but
 *    `recomputeInvoicePaid` only counts CONFIRMED payments, so no balance
 *    moves yet. A concurrent refund sees this intent and gets 409.
 * 2. Provider refund with idempotency key `refund:<intent id>`.
 * 3. Tx2 — flip the row to CONFIRMED, store the provider transaction id,
 *    and recompute the invoices (balances move only now).
 * If the provider call throws, its outcome is treated as UNKNOWN: the
 * CLAIMED intent and allocations remain reserved until an owner verifies
 * the provider outcome. Network failures can happen after the provider has
 * executed the refund. An owner confirms it with the provider transaction
 * id (`confirmRefundIntent`) or rejects only after verifying no refund
 * occurred (`rejectRefundIntent`).
 */
export async function refundGatewayPayment(
  deps: GatewayDeps, tenantId: string, actor: string, input: RefundInputType,
): Promise<{ reversalId: string; reversedMinor: string }> {
  const intent = await withTenant(deps.app, tenantId, async (tx) => {
    const [payment] = await tx.select().from(payments).where(eq(payments.id, input.paymentId)).for("update");
    if (!payment) throw new AppError("NOT_FOUND", "Payment not found", 404);
    if (payment.method !== "gateway" || payment.status !== "confirmed" || payment.reversalOf !== null || !payment.gatewayTransactionId) {
      throw new AppError("NOT_REFUNDABLE", "Only a confirmed gateway payment can be refunded", 400);
    }
    const reversals = await tx.select().from(payments)
      .where(and(eq(payments.reversalOf, payment.id), ne(payments.status, "rejected")));
    const already = reversals.reduce((s, r) => s - r.amountMinor, 0n);
    const remaining = payment.amountMinor - already;
    // F-06: refund amounts parse in the payment's own currency.
    const amount = input.amount !== undefined ? parseMoney(input.amount, payment.currency) : remaining;
    if (amount <= 0n || amount > remaining) {
      throw new AppError("INVALID_REFUND", "Refund amount must be positive and no more than the un-refunded remainder", 400);
    }
    const plan = await loadReversalPlan(tx, payment, amount);
    if (!plan) throw new AppError("INVALID_REFUND", "Nothing left to refund", 409);
    const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
    const receivedOn = localDateOf(new Date(), tenant?.timezone ?? "Africa/Cairo");
    const id = uuidv7();
    await tx.insert(payments).values({
      id, tenantId, debtorId: payment.debtorId, invoiceId: payment.invoiceId,
      amountMinor: -plan.reversedMinor, currency: payment.currency, method: "gateway", receivedOn,
      referenceNo: null, status: "claimed", source: "gateway_webhook",
      gatewayTransactionId: null, gatewayOrderId: payment.gatewayOrderId ?? null,
      reversalOf: payment.id, confirmedBy: actor,
    });
    for (const a of plan.allocations) {
      await tx.insert(paymentAllocations).values({ tenantId, paymentId: id, invoiceId: a.invoiceId, amountMinor: a.amountMinor });
    }
    await audit(tx, tenantId, actor, "payment.refund_intended", "payment", id, {
      reversalOf: payment.id, reversedMinor: plan.reversedMinor.toString(),
    });
    return { id, plan, payment, receivedOn };
  });

  let refundTransactionId: string;
  try {
    ({ refundTransactionId } = await deps.provider.refundPayment({
      transactionId: intent.payment.gatewayTransactionId!, amountMinor: intent.plan.reversedMinor,
      idempotencyKey: `refund:${intent.id}`,
    }));
  } catch (err) {
    // A thrown network/provider error does not prove that the refund failed:
    // Paymob may have executed it and the response may have been lost. Keep
    // the reservation CLAIMED so another refund cannot be submitted. Only
    // reject after an operator verifies that no refund reached the provider.
    try {
      await withTenant(deps.app, tenantId, async (tx) => {
        await audit(tx, tenantId, actor, "payment.refund_outcome_unknown", "payment", intent.id, {
          reversalOf: intent.payment.id,
          errorClass: err instanceof Error ? err.name : "UnknownError",
        });
      });
    } catch (auditError) {
      console.error("[gateway] failed to audit unknown Paymob refund outcome", auditError);
    }
    throw err;
  }

  const written = await withTenant(deps.app, tenantId, async (tx) => {
    const [row] = await tx.select().from(payments).where(and(eq(payments.tenantId, tenantId), eq(payments.id, intent.id))).for("update");
    if (!row || row.status !== "claimed") throw new AppError("INVALID_REFUND", "Refund intent is no longer pending", 409);
    await lockDebtor(tx, intent.payment.debtorId);
    await lockInvoicesById(tx, intent.plan.allocations.map((a) => a.invoiceId));
    await tx.update(payments).set({
      status: "confirmed", gatewayTransactionId: refundTransactionId, updatedAt: new Date(),
    }).where(and(eq(payments.tenantId, tenantId), eq(payments.id, intent.id)));
    if (intent.plan.allocations.length > 0) await recomputeInvoicesPaid(tx, tenantId, intent.plan.allocations.map((a) => a.invoiceId));
    else await recomputeDebtorCredit(tx, tenantId, intent.payment.debtorId);
    await audit(tx, tenantId, actor, "payment.refunded", "payment", intent.id, {
      originalPaymentId: intent.payment.id, refundTransactionId,
    });
    return { id: intent.id, reversedMinor: intent.plan.reversedMinor, invoiceIds: intent.plan.allocations.map((a) => a.invoiceId) };
  });
  for (const invoiceId of written.invoiceIds) replanLater(tenantId, invoiceId);
  return { reversalId: written.id, reversedMinor: written.reversedMinor.toString() };
}

/**
 * Crash recovery for a CLAIMED refund intent whose provider call succeeded
 * but whose confirmation never committed: the owner supplies the provider's
 * refund transaction id (verified against the provider dashboard/API) and
 * the intent is confirmed — balances move only now.
 */
export async function confirmRefundIntent(
  app: Db, tenantId: string, actor: string, reversalId: string, refundTransactionId: string,
): Promise<{ reversalId: string; reversedMinor: string }> {
  const result = await withTenant(app, tenantId, async (tx) => {
    const [row] = await tx.select().from(payments).where(eq(payments.id, reversalId)).for("update");
    if (!row || row.reversalOf === null) throw new AppError("NOT_FOUND", "Refund intent not found", 404);
    if (row.status !== "claimed") throw new AppError("INVALID_REFUND", "Refund intent is no longer pending", 409);
    await lockDebtor(tx, row.debtorId);
    const allocs = await tx.select().from(paymentAllocations).where(eq(paymentAllocations.paymentId, reversalId));
    await lockInvoicesById(tx, allocs.map((a) => a.invoiceId));
    await tx.update(payments).set({
      status: "confirmed", gatewayTransactionId: refundTransactionId, updatedAt: new Date(),
    }).where(eq(payments.id, reversalId));
    if (allocs.length > 0) await recomputeInvoicesPaid(tx, tenantId, allocs.map((a) => a.invoiceId));
    else await recomputeDebtorCredit(tx, tenantId, row.debtorId);
    await audit(tx, tenantId, actor, "payment.refunded", "payment", reversalId, {
      originalPaymentId: row.reversalOf, refundTransactionId, recovered: true,
    });
    return { reversalId, reversedMinor: (-row.amountMinor).toString(), invoiceIds: allocs.map((a) => a.invoiceId) };
  });
  for (const invoiceId of result.invoiceIds) replanLater(tenantId, invoiceId);
  return { reversalId: result.reversalId, reversedMinor: result.reversedMinor };
}

/**
 * Release a CLAIMED refund intent whose provider call is KNOWN not to have
 * moved money (provider error, or verified with the provider). The amount
 * becomes refundable again. Never call this for an intent whose provider
 * outcome is unknown — confirm it instead.
 */
export async function rejectRefundIntent(
  app: Db, tenantId: string, actor: string, reversalId: string,
): Promise<void> {
  await withTenant(app, tenantId, async (tx) => {
    const [row] = await tx.select().from(payments).where(eq(payments.id, reversalId)).for("update");
    if (!row || row.reversalOf === null) throw new AppError("NOT_FOUND", "Refund intent not found", 404);
    if (row.status !== "claimed") throw new AppError("INVALID_REFUND", "Refund intent is no longer pending", 409);
    await tx.delete(paymentAllocations).where(eq(paymentAllocations.paymentId, reversalId));
    await tx.update(payments).set({ status: "rejected", updatedAt: new Date() }).where(eq(payments.id, reversalId));
    await audit(tx, tenantId, actor, "payment.refund_rejected", "payment", reversalId, {
      reversalOf: row.reversalOf,
    });
  });
}

// ------------------------------------------------- claimed payment lifecycle
/**
 * Confirm a claimed payment inside an existing transaction (F06: the
 * cheque-clear path calls this inline so the cheque status flip and the
 * payment confirmation commit or roll back together).
 *
 * Stored allocations win, but they are re-validated first (H13): a
 * deposit-time cap can exceed the invoice's CURRENT outstanding when
 * another payment landed in between — the excess is trimmed (or the row
 * dropped when nothing is outstanding anymore), never confirmed over
 * the invoice. With no stored allocations the payment auto-allocates,
 * consuming same-currency stored credit first (F05).
 */
export async function confirmClaimedPaymentInTx(
  tx: Db, tenantId: string, actor: string, paymentId: string,
): Promise<string[]> {
  const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for("update");
  if (!payment) throw new AppError("NOT_FOUND", "Payment not found", 404);
  if (payment.status !== "claimed") throw new AppError("INVALID_STATE", `Payment is ${payment.status}, not claimed`, 409);
  if (payment.reversalOf !== null || payment.amountMinor < 0n) {
    throw new AppError("REFUND_MANAGED_VIA_REFUNDS", "Refund intents must be confirmed via refund controls", 409);
  }
  // Serialize all confirmation/credit mutations for this debtor and keep
  // lock order consistent with manual payments: debtor, then invoices.
  const lockedDebtor = await lockDebtor(tx, payment.debtorId);
  if (!lockedDebtor) throw new AppError("NOT_FOUND", "Debtor not found", 404);
  const existing = await tx.select().from(paymentAllocations).where(eq(paymentAllocations.paymentId, paymentId));
  let affected = existing.map((a) => a.invoiceId);
  if (existing.length > 0) {
    // H13: re-validate stored allocations against current outstanding.
    const locked = await lockInvoicesById(tx, affected);
    const byId = new Map(locked.map((i) => [i.id, i]));
    let allocatedMinor = 0n;
    for (const a of existing) {
      const inv = byId.get(a.invoiceId);
      if (!inv || inv.currency !== payment.currency) {
        throw new AppError("CURRENCY_MISMATCH", "Claimed payment currency does not match its allocated invoice", 409);
      }
      const outstanding = isTerminalStatus(inv.status) ? 0n : inv.amountMinor - inv.paidMinor;
      const capped = a.amountMinor < outstanding ? a.amountMinor : outstanding;
      if (capped <= 0n) {
        await tx.delete(paymentAllocations).where(and(eq(paymentAllocations.paymentId, paymentId), eq(paymentAllocations.invoiceId, a.invoiceId)));
        affected = affected.filter((id) => id !== a.invoiceId);
      } else {
        allocatedMinor += capped;
        if (capped !== a.amountMinor) {
          await tx.update(paymentAllocations).set({ amountMinor: capped })
            .where(and(eq(paymentAllocations.paymentId, paymentId), eq(paymentAllocations.invoiceId, a.invoiceId)));
        }
      }
    }
    const unappliedMinor = payment.amountMinor - allocatedMinor;
    if (unappliedMinor < 0n) throw new AppError("INVALID_ALLOCATION", "Claimed allocations exceed the payment amount", 409);
    if (lockedDebtor.creditMinor !== 0n && lockedDebtor.creditCurrency !== payment.currency && unappliedMinor > 0n) {
      throw new AppError("CURRENCY_CREDIT_CONFLICT", "Customer already has credit in another currency; reconcile it before confirming this payment", 409);
    }
    if (lockedDebtor.creditMinor === 0n && lockedDebtor.creditCurrency !== payment.currency) {
      await tx.update(debtors).set({ creditCurrency: payment.currency, updatedAt: new Date() }).where(eq(debtors.id, payment.debtorId));
    }
  } else if (payment.method === "cheque" && payment.invoiceId !== null) {
    // Deposited against a specific invoice whose balance was already 0 at deposit time:
    // keep the cleared cheque as debtor credit instead of diverting it to other invoices.
    if (lockedDebtor.creditMinor !== 0n && lockedDebtor.creditCurrency !== payment.currency && payment.amountMinor > 0n) {
      throw new AppError("CURRENCY_CREDIT_CONFLICT", "Customer already has credit in another currency; reconcile it before confirming this payment", 409);
    }
    if (lockedDebtor.creditMinor === 0n && lockedDebtor.creditCurrency !== payment.currency) {
      await tx.update(debtors).set({ creditCurrency: payment.currency, updatedAt: new Date() }).where(eq(debtors.id, payment.debtorId));
    }
    affected = [];
  } else {
    // F01: lock before auto-allocating; F05: consume same-currency credit.
    const invs = (await lockDebtorInvoices(tx, payment.debtorId)).filter((i) => i.currency === payment.currency);
    let effective = payment.amountMinor;
    if (lockedDebtor.creditMinor !== 0n && lockedDebtor.creditCurrency === payment.currency) {
      effective = payment.amountMinor + lockedDebtor.creditMinor;
      if (effective < 0n) effective = 0n;
    }
    const plan = allocatePayment(effective, invs.map((i) => ({
      invoiceId: i.id, amountMinor: i.amountMinor, paidMinor: i.paidMinor, dueOn: i.dueOn, status: i.status,
    })));
    if (lockedDebtor.creditMinor !== 0n && lockedDebtor.creditCurrency !== payment.currency && plan.creditMinor > 0n) {
      throw new AppError("CURRENCY_CREDIT_CONFLICT", "Customer already has credit in another currency; reconcile it before confirming this payment", 409);
    }
    if (lockedDebtor.creditMinor === 0n && lockedDebtor.creditCurrency !== payment.currency) {
      await tx.update(debtors).set({ creditCurrency: payment.currency, updatedAt: new Date() }).where(eq(debtors.id, payment.debtorId));
    }
    if (plan.allocations.length > 0) {
      await tx.insert(paymentAllocations).values(
        plan.allocations.map((a) => ({ tenantId, paymentId, invoiceId: a.invoiceId, amountMinor: a.amountMinor })),
      );
    }
    affected = plan.allocations.map((a) => a.invoiceId);
  }
  await tx.update(payments).set({ status: "confirmed", confirmedBy: actor, updatedAt: new Date() })
    .where(eq(payments.id, paymentId));
  if (affected.length > 0) await recomputeInvoicesPaid(tx, tenantId, affected);
  else await recomputeDebtorCredit(tx, tenantId, payment.debtorId);
  await audit(tx, tenantId, actor, "payment.confirmed", "payment", paymentId, { amountMinor: payment.amountMinor.toString() });
  return affected;
}

/** Confirm a claimed payment (e.g. from receipt AI, M4): allocate it (stored allocations win; otherwise auto-allocate) and settle. */
export async function confirmClaimedPayment(app: Db, tenantId: string, actor: string, paymentId: string): Promise<void> {
  const invoiceIds = await withTenant(app, tenantId, async (tx) =>
    confirmClaimedPaymentInTx(tx, tenantId, actor, paymentId),
  );
  for (const id of invoiceIds) replanLater(tenantId, id);
}

/** Reject a claimed payment inside an existing transaction (see F06). */
export async function rejectClaimedPaymentInTx(
  tx: Db, tenantId: string, actor: string, paymentId: string,
): Promise<void> {
  const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for("update");
  if (!payment) throw new AppError("NOT_FOUND", "Payment not found", 404);
  if (payment.status !== "claimed") throw new AppError("INVALID_STATE", `Payment is ${payment.status}, not claimed`, 409);
  if (payment.reversalOf !== null || payment.amountMinor < 0n) {
    throw new AppError("REFUND_MANAGED_VIA_REFUNDS", "Refund intents must be rejected via refund controls", 409);
  }
  await tx.update(payments).set({ status: "rejected", confirmedBy: actor, updatedAt: new Date() })
    .where(eq(payments.id, paymentId));
  await audit(tx, tenantId, actor, "payment.rejected", "payment", paymentId, { amountMinor: payment.amountMinor.toString() });
}

/** Reject a claimed payment: it never counted toward any balance, so nothing recomputes. */
export async function rejectClaimedPayment(app: Db, tenantId: string, actor: string, paymentId: string): Promise<void> {
  await withTenant(app, tenantId, async (tx) => {
    await rejectClaimedPaymentInTx(tx, tenantId, actor, paymentId);
  });
}

// ------------------------------------------------------------- reconciliation
export interface ReconciliationView {
  gatewayTotalMinor: string;
  confirmedGatewayPayments: number;
  paidLinks: number;
  balanced: boolean;
  discrepancies: { kind: string; id: string; detail: string }[];
  /** H3: refund intents stuck in CLAIMED (provider call succeeded but the
   * confirmation never committed, or the outcome is unknown). They are NOT
   * discrepancies — they are work waiting for an owner to confirm (with the
   * provider's refund transaction id) or reject (only after verifying with
   * the provider that no refund went through). */
  pendingRefunds: { id: string; amountMinor: string; originalPaymentId: string; createdAt: string }[];
}

/** F5 acceptance: the report's gateway total IS the sum of confirmed gateway payments; discrepancies flag any link/payment drift. */
export async function getReconciliation(app: Db, tenantId: string): Promise<ReconciliationView> {
  return withTenant(app, tenantId, async (tx) => {
    const pays = await tx.select().from(payments).where(eq(payments.tenantId, tenantId));
    const links = await tx.select().from(paymentLinks).where(eq(paymentLinks.tenantId, tenantId));
    const report = reconcileGateway(
      pays.map((p) => ({
        id: p.id, amountMinor: p.amountMinor, status: p.status,
        gatewayTransactionId: p.gatewayTransactionId, reversalOf: p.reversalOf,
      })),
      links.map((l) => ({ id: l.id, status: l.status, amountMinor: l.amountMinor, paidPaymentId: l.paidPaymentId })),
    );
    return {
      gatewayTotalMinor: report.gatewayTotalMinor.toString(),
      confirmedGatewayPayments: report.confirmedGatewayPayments,
      paidLinks: report.paidLinks,
      balanced: report.balanced,
      discrepancies: report.discrepancies,
      pendingRefunds: pays
        .filter((p) => p.status === "claimed" && p.reversalOf !== null && p.method === "gateway")
        .map((p) => ({
          id: p.id, amountMinor: (-p.amountMinor).toString(),
          originalPaymentId: p.reversalOf!, createdAt: p.createdAt.toISOString(),
        })),
    };
  });
}
