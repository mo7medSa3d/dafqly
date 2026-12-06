import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import {
  AppError, actionForIntent, canTransition, formatMoney, isOptOutText, localDateOf, normalizeCurrencyCode,
  nextAllowedSlot, resolveRelativeDate, zonedTimeToUtc, addDaysIso,
  type ReplyAction,
} from "@tahseel/core";
import {
  auditLog, debtors, disputes, invoices, messageIntents, messages, reminders, tenants, usageLedger,
} from "@tahseel/db/schema";
import { withTenant, type Db } from "@tahseel/db";
import type { OcrLlmProvider } from "@tahseel/providers";
import { applyOptOut, planForInvoice, policyFor, resolveTenantWhatsappOverride, type EngineDeps } from "@tahseel/reminders";
import { renderTemplate } from "@tahseel/templates";

/**
 * F8 reply understanding service. Pipeline for one inbound text:
 * 1. Keyword opt-out FIRST (also enforced in the webhook processor; repeated
 *    here as defense in depth — it never reaches the LLM).
 * 2. LLM classification (providers seam), Zod-validated in core; invalid
 *    output routes to the human inbox.
 * 3. The core ALLOWLIST decides the action; below 0.8 confidence everything
 *    is human. Dates come from the model only when present, otherwise from
 *    core's deterministic resolver; an ambiguous date routes to a human.
 * Every classification writes a message_intents row (the AI inbox is the
 * list of rows resolved_by=human plus receipt claims).
 */
export interface ReplyDeps {
  llm: OcrLlmProvider;
  engine: EngineDeps;
}

export interface ReplyOutcome {
  intent: string;
  confidence: number;
  action: ReplyAction | "opt_out_keyword";
  resolvedBy: "auto" | "human";
  intentId: string;
  promisedDate: string | null;
}

async function audit(tx: Db, tenantId: string, action: string, entity: string, entityId: string, after: unknown) {
  await tx.insert(auditLog).values({
    tenantId, actorUserId: null, action, entity, entityId, after: (after ?? null) as never,
  });
}

export async function processInboundReply(
  app: Db, tenantId: string, deps: ReplyDeps,
  input: { messageId: string; debtorId: string; text: string },
  now = new Date(),
): Promise<ReplyOutcome> {
  // (1) Keyword opt-out first, independently of the LLM (F8 safety).
  if (isOptOutText(input.text)) {
    await applyOptOut(deps.engine, tenantId, input.debtorId, now, "keyword");
    const intentId = await withTenant(app, tenantId, async (tx) => {
      const [inserted] = await tx.insert(messageIntents).values({
        tenantId, messageId: input.messageId, intent: "opt_out",
        extracted: { source: "keyword" } as never, confidence: 1,
        resolvedBy: "auto", actionTaken: "opt_out",
      }).onConflictDoNothing().returning();
      if (inserted) return inserted.id;
      const [existing] = await tx.select({ id: messageIntents.id }).from(messageIntents)
        .where(eq(messageIntents.messageId, input.messageId)).limit(1);
      return existing!.id;
    });
    return { intent: "opt_out", confidence: 1, action: "opt_out_keyword", resolvedBy: "auto", intentId, promisedDate: null };
  }

  const setup = await withTenant(app, tenantId, async (tx) => {
    const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
    if (!tenant) throw new AppError("NOT_FOUND", "Tenant not found", 404);
    const [debtor] = await tx.select().from(debtors)
      .where(and(eq(debtors.tenantId, tenantId), eq(debtors.id, input.debtorId), isNull(debtors.deletedAt)));
    if (!debtor) throw new AppError("NOT_FOUND", "Debtor not found", 404);
    const open = await tx.select().from(invoices)
      .where(and(eq(invoices.tenantId, tenantId), eq(invoices.debtorId, input.debtorId), inArray(invoices.status, ["open", "partially_paid"])))
      .orderBy(asc(invoices.dueOn));
    return { tenant, debtor, openInvoices: open };
  });
  const todayIso = localDateOf(now, setup.tenant.timezone);

  // (2) Classify. The debtor's text is quoted data in the prompt (providers).
  // Never drop an inbound text if AI fails/times out/hits budget — fall back to human_inbox.
  let llmErrorReason: string | null = null;
  let result: Awaited<ReturnType<OcrLlmProvider["classifyReply"]>>;
  try {
    result = await deps.llm.classifyReply(input.text, {
      todayIso, timezone: setup.tenant.timezone, dueOn: setup.openInvoices[0]?.dueOn ?? null,
    });
  } catch (err) {
    llmErrorReason = err instanceof Error ? err.name : "llm_error";
    result = { data: null, inputTokens: 0, outputTokens: 0, latencyMs: 0, model: "fallback", promptVersion: "fallback" };
  }

  // (3) Allowlist + apply.
  const txResult = await withTenant(app, tenantId, async (tx) => {
    await tx.insert(usageLedger).values({
      tenantId, kind: "llm_text", units: result.inputTokens + result.outputTokens, costEstimateMinor: 0n,
    });
    const classification = result.data;
    if (!classification) {
      const [inserted] = await tx.insert(messageIntents).values({
        tenantId, messageId: input.messageId, intent: "unclassified",
        extracted: { reason: llmErrorReason ?? "llm output failed validation" } as never, confidence: 0,
        resolvedBy: "human", actionTaken: "human_inbox",
      }).onConflictDoNothing().returning();
      const row = inserted ?? (await tx.select().from(messageIntents).where(eq(messageIntents.messageId, input.messageId)).limit(1))[0];
      return {
        outcome: {
          intent: "greeting_or_other" as const, confidence: 0, action: "human_inbox" as ReplyAction,
          resolvedBy: "human" as const, intentId: row!.id, promisedDate: null,
        },
        needPlanInvoices: false,
        receiptAskBody: null,
        receiptAskMessageId: null,
      };
    }

    const [existingIntent] = await tx.select().from(messageIntents)
      .where(eq(messageIntents.messageId, input.messageId)).limit(1);
    if (existingIntent) {
      return {
        outcome: {
          intent: existingIntent.intent,
          confidence: existingIntent.confidence,
          action: (existingIntent.actionTaken ?? "human_inbox") as ReplyAction,
          resolvedBy: (existingIntent.resolvedBy === "auto" ? "auto" : "human") as "auto" | "human",
          intentId: existingIntent.id,
          promisedDate: null,
        },
        needPlanInvoices: false,
        receiptAskBody: null,
        receiptAskMessageId: null,
      };
    }

    let { action, auto } = actionForIntent(classification.intent, classification.confidence);
    let promisedDate: string | null = classification.promised_date;
    if (action === "replan_after_promise") {
      if (!promisedDate) {
        const resolved = resolveRelativeDate(input.text, todayIso, setup.tenant.timezone);
        promisedDate = resolved.ambiguous ? null : resolved.date;
      }
      // A promise without a resolvable date cannot re-plan anything: human.
      if (!promisedDate) { action = "human_inbox"; auto = false; }
    }

    const [intentRow] = await tx.insert(messageIntents).values({
      tenantId, messageId: input.messageId, intent: classification.intent,
      extracted: {
        promised_date: promisedDate, amount_minor: classification.amount_minor,
        model: result.model, promptVersion: result.promptVersion,
      } as never,
      confidence: classification.confidence,
      resolvedBy: auto ? "auto" : "human", actionTaken: action,
    }).returning();

    const debtor = setup.debtor;
    if (action === "replan_after_promise" && promisedDate) {
      await audit(tx, tenantId, "debtor.promise_recorded", "debtor", debtor.id, {
        promisedDate, messageId: input.messageId, confidence: classification.confidence,
      });
      // Move the debtor's earliest future reminder to the day AFTER the
      // promised date; when none exists, re-plan the open invoices with the
      // planner's notBefore override so nothing fires before then either.
      const future = await tx.select().from(reminders)
        .where(and(eq(reminders.debtorId, debtor.id), eq(reminders.status, "scheduled")))
        .orderBy(asc(reminders.dueAt))
        .for("update");
      const policy = policyFor(setup.tenant);
      const target = nextAllowedSlot(
        zonedTimeToUtc(addDaysIso(promisedDate, 1), policy.sendTimeLocal, policy.timezone), policy,
      );
      if (future.length > 0) {
        await tx.update(reminders).set({ dueAt: target, updatedAt: now }).where(eq(reminders.id, future[0]!.id));
      }
    }
    let receiptAskBody: string | null = null;
    let receiptAskMessageId: string | null = null;
    if (action === "request_receipt") {
      // Flag for the merchant AND ask the debtor for the receipt — the
      // registry's invoice_overdue body is the approved text that asks for
      // a transfer receipt when payment was already made.
      await audit(tx, tenantId, "reply.receipt_requested", "debtor", debtor.id, { messageId: input.messageId });
      const first = setup.openInvoices[0];
      if (first) {
        receiptAskBody = renderTemplate("invoice_overdue", "ar", {
          business: setup.tenant.businessNameAr,
          amount: formatMoney(first.amountMinor - first.paidMinor > 0n ? first.amountMinor - first.paidMinor : 0n, normalizeCurrencyCode(setup.tenant.settings?.currency), { locale: "ar" }),
          due_date: first.dueOn,
        });
        receiptAskMessageId = uuidv7();
        await tx.insert(messages).values({
          id: receiptAskMessageId,
          tenantId, debtorId: debtor.id, invoiceId: first.id, direction: "out",
          channel: "whatsapp", provider: "whatsapp", templateKey: "invoice_overdue",
          bodyText: receiptAskBody, status: "queued",
        });
      }
    }
    if (action === "open_dispute") {
      const first = setup.openInvoices[0];
      const [lockedInv] = first
        ? await tx.select().from(invoices).where(eq(invoices.id, first.id)).for("update")
        : [undefined];
      if (lockedInv && canTransition(lockedInv.status, "disputed")) {
        await tx.insert(disputes).values({
          tenantId, invoiceId: lockedInv.id, debtorId: debtor.id,
          raisedBy: "debtor", reason: input.text.slice(0, 1000), status: "open",
        });
        await tx.update(invoices).set({ status: "disputed", updatedAt: now }).where(eq(invoices.id, lockedInv.id));
        await audit(tx, tenantId, "dispute.raised", "invoice", lockedInv.id, { via: "reply_ai", messageId: input.messageId });
        await audit(tx, tenantId, "invoice.disputed", "invoice", lockedInv.id, { via: "reply_ai" });
      } else {
        await audit(tx, tenantId, "reply.dispute_flagged", "debtor", debtor.id, { messageId: input.messageId });
      }
    }
    if (action === "mark_phone_invalid") {
      await tx.update(debtors).set({ phoneValid: false, whatsappStatus: "unreachable", updatedAt: now })
        .where(eq(debtors.id, debtor.id));
      await audit(tx, tenantId, "debtor.phone_marked_invalid", "debtor", debtor.id, { via: "reply_ai", messageId: input.messageId });
    }
    const needPlanInvoices = action === "replan_after_promise" && promisedDate
      ? (await tx.select({ id: reminders.id }).from(reminders).where(and(eq(reminders.debtorId, debtor.id), eq(reminders.status, "scheduled"))).limit(1)).length === 0
      : false;
    return {
      outcome: {
        intent: classification.intent, confidence: classification.confidence,
        action, resolvedBy: (auto ? "auto" : "human") as "auto" | "human",
        intentId: intentRow!.id, promisedDate,
      },
      needPlanInvoices,
      receiptAskBody,
      receiptAskMessageId,
    };
  });
  if (txResult.needPlanInvoices && txResult.outcome.promisedDate) {
    const notBefore = zonedTimeToUtc(addDaysIso(txResult.outcome.promisedDate, 1), "00:00", setup.tenant.timezone);
    for (const inv of setup.openInvoices) {
      await planForInvoice(deps.engine, tenantId, inv.id, now, { notBefore }).catch(() => undefined);
    }
  }
  if (txResult.receiptAskBody) {
    try {
      const override = resolveTenantWhatsappOverride(setup.tenant.settings, deps.engine.sessionSecret);
      const sent = await deps.engine.providers.whatsapp.sendText({
        toE164: setup.debtor.phoneE164, body: txResult.receiptAskBody, idempotencyKey: `receipt-ask:${input.messageId}`,
        ...(override ? { override } : {}),
      });
      if (txResult.receiptAskMessageId) {
        await withTenant(app, tenantId, (tx) =>
          tx.update(messages).set({
            status: "sent",
            ...(sent?.providerMessageId ? { providerMessageId: sent.providerMessageId } : {}),
            updatedAt: new Date(),
          }).where(eq(messages.id, txResult.receiptAskMessageId!)),
        ).catch(() => {});
      }
    } catch {
      /* recorded; send failure never undoes the classification */
      if (txResult.receiptAskMessageId) {
        await withTenant(app, tenantId, (tx) =>
          tx.update(messages).set({ status: "failed", updatedAt: new Date() }).where(eq(messages.id, txResult.receiptAskMessageId!)),
        ).catch(() => {});
      }
    }
  }
  if (txResult.outcome.action === "opt_out") {
    await applyOptOut(deps.engine, tenantId, setup.debtor.id, now, "llm");
  }
  return txResult.outcome;
}

/**
 * Inbound image hook (F7): WhatsApp media bytes are still media_pending
 * (the download needs the Meta token), so the hook records a pending
 * receipt intent for the merchant's AI inbox instead of pretending to read
 * the image. Merchant uploads and direct service calls are the tested
 * receipt path in M4.
 */
export async function recordPendingReceiptIntent(
  app: Db, tenantId: string,
  input: { messageId: string; debtorId: string; mediaId: string | null; mediaMime: string | null },
): Promise<void> {
  await withTenant(app, tenantId, async (tx) => {
    await tx.insert(messageIntents).values({
      tenantId, messageId: input.messageId, intent: "receipt_image_pending",
      extracted: { mediaId: input.mediaId, mediaMime: input.mediaMime, note: "media download pending Meta token" } as never,
      confidence: 0, resolvedBy: "human", actionTaken: "human_inbox",
    }).onConflictDoNothing();
  });
}

/** The AI inbox: classifications that need a human (plus pending receipt images). */
export async function listIntents(app: Db, tenantId: string, opts: { onlyHuman?: boolean } = {}) {
  return withTenant(app, tenantId, async (tx) => {
    const whereClause = opts.onlyHuman
      ? and(
          eq(messageIntents.tenantId, tenantId),
          eq(messageIntents.resolvedBy, "human"),
          or(isNull(messageIntents.actionTaken), inArray(messageIntents.actionTaken, ["human_inbox", "merchant_approval"])),
        )
      : eq(messageIntents.tenantId, tenantId);
    const rows = await tx.select().from(messageIntents).where(whereClause).orderBy(desc(messageIntents.createdAt)).limit(100);
    if (rows.length === 0) return [];

    const messageIds = Array.from(new Set(rows.map((r) => r.messageId).filter(Boolean)));
    const msgList = messageIds.length > 0
      ? await tx.select().from(messages).where(inArray(messages.id, messageIds))
      : [];
    const msgMap = new Map(msgList.map((m) => [m.id, m]));

    const debtorIds = Array.from(new Set(msgList.map((m) => m.debtorId).filter(Boolean))) as string[];
    const debtorList = debtorIds.length > 0
      ? await tx.select({ id: debtors.id, displayName: debtors.displayName, phoneE164: debtors.phoneE164 })
          .from(debtors)
          .where(inArray(debtors.id, debtorIds))
      : [];
    const debtorMap = new Map(debtorList.map((d) => [d.id, d]));

    return rows.map((r) => {
      const msg = msgMap.get(r.messageId);
      const debtor = msg?.debtorId ? debtorMap.get(msg.debtorId) : undefined;
      return {
        id: r.id, messageId: r.messageId, intent: r.intent, confidence: r.confidence,
        resolvedBy: r.resolvedBy, actionTaken: r.actionTaken,
        extracted: r.extracted, fileId: (r.extracted as Record<string, unknown> | null)?.fileId as string | undefined ?? null, createdAt: r.createdAt.toISOString(),
        text: msg?.bodyText ?? null, debtorId: msg?.debtorId ?? null,
        debtorName: debtor?.displayName ?? null,
        debtorPhone: debtor?.phoneE164 ?? null,
      };
    });
  });
}

export async function resolveMessageIntent(
  app: Db, tenantId: string, actor: string,
  intentId: string, decision: string,
) {
  return withTenant(app, tenantId, async (tx) => {
    const [intent] = await tx.select().from(messageIntents)
      .where(and(eq(messageIntents.id, intentId), eq(messageIntents.tenantId, tenantId)));
    if (!intent) throw new AppError("NOT_FOUND", "Message intent not found", 404);
    await tx.update(messageIntents).set({
      actionTaken: decision,
      resolvedBy: "human",
    }).where(and(eq(messageIntents.id, intentId), eq(messageIntents.tenantId, tenantId)));
    await audit(tx, tenantId, "message_intent.resolved", "message_intent", intentId, { decision, actor });
    return { ok: true, intentId, decision };
  });
}
