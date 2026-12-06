import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, desc, eq } from "drizzle-orm";
import { decodeCursor, encodeCursor, type InvoiceStatus } from "@tahseel/core";
import { decodeBase64Upload, MAX_UPLOAD_BASE64_CHARS } from "@tahseel/core/files-crypto";
import { debtors, invoices, reminders, tenants, withTenant } from "@tahseel/db";
import { applyOptOut, dispatchDue, planForTenant, resolveTenantWhatsappOverride, resumeReminders } from "@tahseel/reminders";
import { env } from "./env";
import { router, publicProcedure, protectedProcedure, tenantProcedure, ownerProcedure } from "./trpc";
import { withAiTenantContext } from "./ai-budget";
import { auth } from "./auth";
import { createTenantInput, createTenantForUser, listTenantsForUser, getDashboardSummary, getTenantSettingsAndIntegrations, updateTenantSettings, updateTenantSettingsInput } from "./services";
import {
  createDebtor, createDebtorInput, updateDebtor, softDeleteDebtor, listDebtorsPage2,
  createInvoice, createInvoiceInput, listInvoicesPage, updateInvoice, transitionInvoice,
  bulkTransitionInvoices, recordPayment, recordPaymentInput, getDebtorDetail, getDebtorTimeline,
  getLedgerReconciliation,
} from "./ledger";
import { createImportPreview, createImportPreviewInput, updateImportMapping, getImportJob, listImportJobs, commitImport, undoImport, deleteImportJob } from "./imports";
import {
  createGatewayLink, createGatewayLinkInput, listPaymentLinks, refundGatewayPayment, refundInput,
  confirmClaimedPayment, rejectClaimedPayment, confirmRefundIntent, rejectRefundIntent,
  getReconciliation, gatewayDeps, paymentProviderFromEnv, realGatewayConfigured,
} from "./gateway";
import {
  createStatementLink, listStatementLinks, revokeStatementLink,
  listDisputes, resolveStatementDispute, resolveDisputeInput,
} from "./statements";
import { createLedgerJob, createLedgerJobInput, runLedgerExtraction, getLedgerJob, listLedgerJobs, updateLedgerRow, updateLedgerRowInput, commitLedgerJob, deleteLedgerJob } from "./ledger-ai";
import { processReceiptImage, listReceiptClaims } from "./receipts";
import { listIntents, resolveMessageIntent } from "./replies";
import { aiDeps, engineDeps } from "./engine";
import {
  registerCheque, registerChequeInput, listCheques, transitionCheque, getChequeCalendar,
  runChequeAlerts, listChequeAlerts, extractChequePhoto,
} from "./cheques";
import { getKpis, getForecast, exportInvoicesCsv, exportPaymentsCsv, exportDebtorsCsv } from "./reports";
import {
  getPlanCatalogue, getQuotaStatus, changePlan, changePlanInput, listSubscriptionInvoices,
} from "./billing";
import { exportTenantData, deleteTenantData } from "./tenant-data";
import { createTaskInput, updateTaskInput, createPromiseInput, listTeamMembers, listCollectionTasks, createCollectionTask, updateCollectionTask, listPromisesToPay, createMerchantPromise, decidePromiseToPay, listAiActionApprovals, decideAiActionApproval, getCollectionWorkspaceSummary } from "./workflows";
import { FakePaymentProvider } from "@tahseel/providers";
import { globalSearch, listAuditTrail } from "./search";
import {
  mapWorkspaceHeaders, mapHeadersInput,
  analyzeWorkspaceReceipt, analyzeReceiptInput,
  generateWorkspaceNotification, generateNotificationInput,
  proposeWorkspaceInstallmentPlan, proposeInstallmentInput,
  suggestWorkspaceInboxReply, suggestInboxReplyInput,
  dispatchSmartReminderForDebtor, dispatchSmartReminderInput,
  optimizeWorkspaceReminders,
  AI_WORKSPACE_TOOLS,
} from "./ai-workspace";
import {
  listNotifications, markNotificationRead, markAllNotificationsRead,
  dismissNotification,
} from "./notifications";
import {
  getWorkspaceIntelligence, getDebtorIntelligence, askWorkspaceCopilot, copilotQueryInput,
  listCopilotConversations, getCopilotConversation, deleteCopilotConversation, renameCopilotConversation, clearCopilotConversations,
} from "./intelligence";

const validIsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "INVALID_DATE").refine((s) => {
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}, "INVALID_DATE");
const AGING_BUCKETS = new Set(["current", "0-7", "8-30", "31-60", "60+"]);
const pageArgs = (input: { cursor?: string; limit?: number } | undefined) => ({
  cursor: input?.cursor ? decodeCursor(input.cursor) : undefined,
  limit: input?.limit,
});
const encodePage = <T extends { nextCursor: { id: string } | null }>(page: T) => ({
  ...page,
  nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
});

export const appRouter = router({
  health: publicProcedure.query(() => ({ ok: true })),
  auth: {
    // H5: session revocation — signs the caller out everywhere, including
    // the current session (use after a password change or a suspected
    // compromise). Thin passthrough to Better Auth's /revoke-sessions.
    revokeAllSessions: protectedProcedure.mutation(async ({ ctx }) => {
      await auth.api.revokeSessions({ headers: ctx.headers });
      return { ok: true };
    }),
  },
  tenant: {
    mine: protectedProcedure.query(async ({ ctx }) => listTenantsForUser(ctx.ownerDb, ctx.user.id)),
    create: protectedProcedure
      .input(createTenantInput)
      .mutation(async ({ ctx, input }) => createTenantForUser(ctx.appDb, ctx.user.id, input)),
    integrations: tenantProcedure.query(async ({ ctx }) => getTenantSettingsAndIntegrations(ctx.appDb, ctx.tenantId)),
    updateSettings: ownerProcedure
      .input(updateTenantSettingsInput)
      .mutation(async ({ ctx, input }) => updateTenantSettings(ctx.appDb, ctx.tenantId, ctx.user.id, input)),
  },
  dashboard: {
    summary: tenantProcedure.query(async ({ ctx }) => {
      return getDashboardSummary(ctx.appDb, ctx.tenantId, ctx.tenantMeta.today);
    }),
  },
  collections: {
    team: tenantProcedure.query(async ({ ctx }) => listTeamMembers(ctx.appDb, ctx.tenantId)),
    tasks: tenantProcedure.input(z.object({ status: z.enum(["open", "in_progress", "done", "cancelled"]).optional(), assignedToUserId: z.string().min(1).max(128).optional() }).optional())
      .query(async ({ ctx, input }) => listCollectionTasks(ctx.appDb, ctx.tenantId, ctx.role === "owner" ? (input ?? {}) : { ...(input ?? {}), assignedToUserId: ctx.user.id })),
    createTask: tenantProcedure.input(createTaskInput).mutation(async ({ ctx, input }) => createCollectionTask(ctx.appDb, ctx.tenantId, ctx.user.id, {
      ...input, assignedToUserId: ctx.role === "owner" ? input.assignedToUserId : ctx.user.id,
    })),
    updateTask: tenantProcedure.input(updateTaskInput).mutation(async ({ ctx, input }) => updateCollectionTask(ctx.appDb, ctx.tenantId, ctx.user.id, ctx.role, input)),
    promises: tenantProcedure.query(async ({ ctx }) => listPromisesToPay(ctx.appDb, ctx.tenantId, ctx.tenantMeta.today)),
    createPromise: tenantProcedure.input(createPromiseInput).mutation(async ({ ctx, input }) => createMerchantPromise(ctx.appDb, ctx.tenantId, ctx.user.id, input, ctx.tenantMeta.today)),
    decidePromise: ownerProcedure.input(z.object({ id: z.string().uuid(), status: z.enum(["accepted", "rejected", "broken", "cancelled"]) }))
      .mutation(async ({ ctx, input }) => decidePromiseToPay(ctx.appDb, ctx.tenantId, ctx.user.id, input.id, input.status, ctx.tenantMeta.today)),
    summary: tenantProcedure.query(async ({ ctx }) => getCollectionWorkspaceSummary(ctx.appDb, ctx.tenantId, ctx.tenantMeta.today)),
  },
  reminders: {
    list: tenantProcedure
      .input(z.object({
        status: z.enum(["scheduled", "sent", "skipped", "failed", "cancelled"]).optional(),
      }).optional())
      .query(async ({ ctx, input }) => {
        return withTenant(ctx.appDb, ctx.tenantId, async (tx) => {
          const rows = await tx.select({
            id: reminders.id,
            debtorId: reminders.debtorId,
            debtorName: debtors.displayName,
            invoiceId: reminders.invoiceId,
            invoiceRef: invoices.reference,
            amountMinor: invoices.amountMinor,
            currency: invoices.currency,
            channel: reminders.channel,
            templateKey: reminders.templateKey,
            status: reminders.status,
            dueAt: reminders.dueAt,
            updatedAt: reminders.updatedAt,
            skipReason: reminders.skipReason,
            lastErrorCode: reminders.lastErrorCode,
          })
            .from(reminders)
            .innerJoin(debtors, eq(debtors.id, reminders.debtorId))
            .innerJoin(invoices, eq(invoices.id, reminders.invoiceId))
            .where(and(
              eq(reminders.tenantId, ctx.tenantId),
              input?.status ? eq(reminders.status, input.status) : undefined,
            ))
            .orderBy(desc(reminders.dueAt), desc(reminders.createdAt))
            .limit(500);
          return rows.map((r) => ({
            id: r.id,
            debtorId: r.debtorId,
            debtorName: r.debtorName,
            invoiceId: r.invoiceId,
            invoiceRef: r.invoiceRef,
            amountMinor: r.amountMinor.toString(),
            currency: r.currency,
            channel: r.channel,
            templateKey: r.templateKey,
            status: r.status,
            dueAt: r.dueAt.toISOString(),
            sentAt: r.status === "sent" ? r.updatedAt.toISOString() : null,
            skipReason: r.skipReason,
            lastError: r.lastErrorCode !== null ? String(r.lastErrorCode) : null,
          }));
        });
      }),
    planNow: tenantProcedure.mutation(async ({ ctx }) => {
      return planForTenant(engineDeps(), ctx.tenantId, new Date());
    }),
    dispatchNow: tenantProcedure.mutation(async ({ ctx }) => {
      const s = await dispatchDue(engineDeps(), new Date(), { tenantId: ctx.tenantId });
      return {
        sent: s.remindersSent,
        skipped: Object.values(s.skipped).reduce((acc, n) => acc + n, 0),
        rescheduled: s.rescheduled,
        retried: s.retried,
        failed: s.failed,
        paused: s.paused,
        note: s.note,
      };
    }),
    cancel: tenantProcedure
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        return withTenant(ctx.appDb, ctx.tenantId, async (tx) => {
          const [updated] = await tx.update(reminders)
            .set({ status: "cancelled", skipReason: "merchant_cancelled", updatedAt: new Date() })
            .where(and(eq(reminders.id, input.id), eq(reminders.tenantId, ctx.tenantId), eq(reminders.status, "scheduled")))
            .returning({ id: reminders.id });
          if (!updated) {
            const [existing] = await tx.select({ status: reminders.status }).from(reminders)
              .where(and(eq(reminders.id, input.id), eq(reminders.tenantId, ctx.tenantId)));
            if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Reminder not found" });
            throw new TRPCError({ code: "CONFLICT", message: `Cannot cancel reminder with status ${existing.status}` });
          }
          return { ok: true, id: updated.id };
        });
      }),
  },
  aiActions: {
    list: tenantProcedure.query(async ({ ctx }) => listAiActionApprovals(ctx.appDb, ctx.tenantId)),
    decide: ownerProcedure.input(z.object({ id: z.string().uuid(), decision: z.enum(["approve", "reject"]) }))
      .mutation(async ({ ctx, input }) => decideAiActionApproval(ctx.appDb, ctx.tenantId, ctx.user.id, input.id, input.decision)),
  },
  debtors: {
    list: tenantProcedure
      .input(z.object({ cursor: z.string().max(200).optional(), limit: z.number().int().min(1).max(200).optional(), search: z.string().max(120).optional() }).optional())
      .query(async ({ ctx, input }) => {
        return encodePage(await listDebtorsPage2(ctx.appDb, ctx.tenantId, { ...pageArgs(input), search: input?.search }));
      }),
    create: tenantProcedure
      .input(createDebtorInput)
      .mutation(async ({ ctx, input }) => createDebtor(ctx.appDb, ctx.tenantId, ctx.user.id, input)),
    update: tenantProcedure
      .input(z.object({ id: z.string().uuid(), displayName: z.string().trim().min(1).max(160).optional(), notes: z.string().max(2000).nullable().optional(), riskFlag: z.boolean().optional() }))
      .mutation(async ({ ctx, input }) => updateDebtor(ctx.appDb, ctx.tenantId, ctx.user.id, input.id, input)),
    remove: ownerProcedure
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => { await softDeleteDebtor(ctx.appDb, ctx.tenantId, ctx.user.id, input.id); return { ok: true }; }),
    toggleReminders: tenantProcedure
      .input(z.object({ id: z.string().uuid(), enabled: z.boolean() }))
      .mutation(async ({ ctx, input }) => {
        const deps = engineDeps();
        if (input.enabled) {
          const res = await resumeReminders(deps, ctx.tenantId, input.id, new Date());
          return { ok: true, optedOut: false, plannedInvoices: res.plannedInvoices };
        } else {
          const res = await applyOptOut(deps, ctx.tenantId, input.id, new Date(), "merchant_manual");
          return { ok: true, optedOut: true, cancelledReminders: res.cancelledReminders };
        }
      }),
    get: tenantProcedure
      .input(z.object({ id: z.string().uuid() }))
      .query(async ({ ctx, input }) => getDebtorDetail(ctx.appDb, ctx.tenantId, input.id, ctx.tenantMeta.today)),
    timeline: tenantProcedure
      .input(z.object({ id: z.string().uuid() }))
      .query(async ({ ctx, input }) => getDebtorTimeline(ctx.appDb, ctx.tenantId, input.id)),
  },
  invoices: {
    list: tenantProcedure
      .input(z.object({
        cursor: z.string().max(200).optional(), limit: z.number().int().min(1).max(200).optional(),
        debtorId: z.string().uuid().optional(),
        status: z.enum(["open", "partially_paid", "paid", "disputed", "written_off", "cancelled"]).optional(),
        overdue: z.boolean().optional(), agingBucket: z.string().max(32).refine((v) => AGING_BUCKETS.has(v), "INVALID_AGING_BUCKET").optional(), search: z.string().max(120).optional(),
      }).optional())
      .query(async ({ ctx, input }) => encodePage(await listInvoicesPage(ctx.appDb, ctx.tenantId, {
        ...pageArgs(input),
        debtorId: input?.debtorId, status: input?.status as InvoiceStatus | undefined,
        overdue: input?.overdue, agingBucket: input?.agingBucket, search: input?.search,
      }, ctx.tenantMeta.today))),
    create: tenantProcedure
      .input(createInvoiceInput)
      .mutation(async ({ ctx, input }) => createInvoice(ctx.appDb, ctx.tenantId, ctx.user.id, input)),
    update: tenantProcedure
      .input(z.object({
        id: z.string().uuid(), amount: z.string().max(32).optional(), description: z.string().max(2000).nullable().optional(),
        reference: z.string().max(120).nullable().optional(), dueOn: validIsoDate.optional(), issuedOn: validIsoDate.optional(),
      }))
      .mutation(async ({ ctx, input }) => updateInvoice(ctx.appDb, ctx.tenantId, ctx.user.id, input.id, input, ctx.tenantMeta.today)),
    transition: tenantProcedure
      .input(z.object({ id: z.string().uuid(), to: z.enum(["open", "partially_paid", "paid", "disputed", "written_off", "cancelled"]) }))
      .mutation(async ({ ctx, input }) => transitionInvoice(ctx.appDb, ctx.tenantId, ctx.user.id, input.id, input.to, ctx.tenantMeta.today)),
    bulkTransition: tenantProcedure
      .input(z.object({ ids: z.array(z.string().uuid()).min(1).max(100), to: z.enum(["open", "partially_paid", "paid", "disputed", "written_off", "cancelled"]) }))
      .mutation(async ({ ctx, input }) => bulkTransitionInvoices(ctx.appDb, ctx.tenantId, ctx.user.id, input.ids, input.to)),
  },
  payments: {
    record: tenantProcedure
      .input(recordPaymentInput)
      .mutation(async ({ ctx, input }) => recordPayment(ctx.appDb, ctx.tenantId, ctx.user.id, input)),
    // F5 gateway (Paymob): links are priced server-side from the ledger.
    createLink: tenantProcedure
      .input(createGatewayLinkInput)
      .mutation(async ({ ctx, input }) => createGatewayLink(gatewayDeps(), ctx.tenantId, ctx.user.id, input)),
    links: tenantProcedure
      .input(z.object({ debtorId: z.string().uuid() }))
      .query(async ({ ctx, input }) => listPaymentLinks(ctx.appDb, ctx.tenantId, input.debtorId)),
    refund: ownerProcedure
      .input(refundInput)
      .mutation(async ({ ctx, input }) => refundGatewayPayment(gatewayDeps(), ctx.tenantId, ctx.user.id, input)),
    // H3 crash recovery for refund intents stuck in CLAIMED.
    confirmRefundIntent: ownerProcedure
      .input(z.object({ reversalId: z.string().uuid(), refundTransactionId: z.string().trim().min(1).max(128) }))
      .mutation(async ({ ctx, input }) => confirmRefundIntent(ctx.appDb, ctx.tenantId, ctx.user.id, input.reversalId, input.refundTransactionId)),
    rejectRefundIntent: ownerProcedure
      .input(z.object({ reversalId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => { await rejectRefundIntent(ctx.appDb, ctx.tenantId, ctx.user.id, input.reversalId); return { ok: true }; }),
    confirm: ownerProcedure
      .input(z.object({ paymentId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => { await confirmClaimedPayment(ctx.appDb, ctx.tenantId, ctx.user.id, input.paymentId); return { ok: true }; }),
    reject: ownerProcedure
      .input(z.object({ paymentId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => { await rejectClaimedPayment(ctx.appDb, ctx.tenantId, ctx.user.id, input.paymentId); return { ok: true }; }),
    reconciliation: tenantProcedure
      .query(async ({ ctx }) => getReconciliation(ctx.appDb, ctx.tenantId)),
    // M01: ledger reconciliation, same shape/surfacing as the gateway one.
    ledgerReconciliation: tenantProcedure
      .query(async ({ ctx }) => getLedgerReconciliation(ctx.appDb, ctx.tenantId)),
  },
  statements: {
    // F10: the raw token is returned exactly once, by create.
    create: tenantProcedure
      .input(z.object({ debtorId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => createStatementLink(ctx.appDb, ctx.tenantId, ctx.user.id, input.debtorId, new Date())),
    list: tenantProcedure
      .input(z.object({ debtorId: z.string().uuid() }))
      .query(async ({ ctx, input }) => listStatementLinks(ctx.appDb, ctx.tenantId, input.debtorId, new Date())),
    revoke: ownerProcedure
      .input(z.object({ linkId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => { await revokeStatementLink(ctx.appDb, ctx.tenantId, ctx.user.id, input.linkId, new Date()); return { ok: true }; }),
    disputes: tenantProcedure
      .input(z.object({ debtorId: z.string().uuid() }))
      .query(async ({ ctx, input }) => listDisputes(ctx.appDb, ctx.tenantId, input.debtorId)),
    resolveDispute: ownerProcedure
      .input(resolveDisputeInput)
      .mutation(async ({ ctx, input }) => resolveStatementDispute(ctx.appDb, ctx.tenantId, ctx.user.id, input, new Date())),
  },
  imports: {
    preview: tenantProcedure
      .input(createImportPreviewInput)
      .mutation(async ({ ctx, input }) => createImportPreview(ctx.appDb, ctx.tenantId, ctx.user.id, input)),
    remap: tenantProcedure
      .input(z.object({
        jobId: z.string().uuid(),
        mapping: z.record(z.enum(["name", "phone", "amount", "dueDate", "issuedDate", "reference", "description", "notes"]), z.number().int().min(0).max(500)),
      }))
      .mutation(async ({ ctx, input }) => updateImportMapping(ctx.appDb, ctx.tenantId, ctx.user.id, input.jobId, input.mapping)),
    job: tenantProcedure
      .input(z.object({ jobId: z.string().uuid() }))
      .query(async ({ ctx, input }) => getImportJob(ctx.appDb, ctx.tenantId, input.jobId)),
    list: tenantProcedure.query(async ({ ctx }) => listImportJobs(ctx.appDb, ctx.tenantId)),
    commit: tenantProcedure
      .input(z.object({ jobId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => commitImport(ctx.appDb, ctx.tenantId, ctx.user.id, input.jobId, ctx.tenantMeta.today)),
    undo: ownerProcedure
      .input(z.object({ jobId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => undoImport(ctx.appDb, ctx.tenantId, ctx.user.id, input.jobId)),
    delete: ownerProcedure
      .input(z.object({ jobId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => deleteImportJob(ctx.appDb, ctx.tenantId, ctx.user.id, input.jobId)),
  },
  ledgerAi: {
    // F6: upload pages -> extraction (pending review) -> merchant edit -> explicit commit.
    create: tenantProcedure
      .input(createLedgerJobInput)
      .mutation(async ({ ctx, input }) => createLedgerJob(ctx.appDb, ctx.tenantId, ctx.user.id, aiDeps(), input)),
    runExtraction: tenantProcedure
      .input(z.object({ jobId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => withAiTenantContext(ctx.tenantId, () => runLedgerExtraction(ctx.appDb, ctx.tenantId, ctx.user.id, aiDeps(), input.jobId))),
    job: tenantProcedure
      .input(z.object({ jobId: z.string().uuid() }))
      .query(async ({ ctx, input }) => getLedgerJob(ctx.appDb, ctx.tenantId, input.jobId)),
    listJobs: tenantProcedure.query(async ({ ctx }) => listLedgerJobs(ctx.appDb, ctx.tenantId)),
    updateRow: tenantProcedure
      .input(updateLedgerRowInput)
      .mutation(async ({ ctx, input }) => { await updateLedgerRow(ctx.appDb, ctx.tenantId, ctx.user.id, input); return { ok: true }; }),
    commit: tenantProcedure
      .input(z.object({ jobId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => commitLedgerJob(ctx.appDb, ctx.tenantId, ctx.user.id, input.jobId, ctx.tenantMeta.today)),
    delete: ownerProcedure
      .input(z.object({ jobId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => deleteLedgerJob(ctx.appDb, ctx.tenantId, ctx.user.id, input.jobId)),
  },
  receipts: {
    // F7: merchant upload -> extraction + checks -> claimed (or auto-confirmed) payment.
    uploadAndProcess: tenantProcedure
      .input(z.object({
        debtorId: z.string().uuid().optional(),
        fileName: z.string().trim().min(1).max(200),
        mime: z.string().trim().min(3).max(80),
        contentBase64: z.string().min(4).max(MAX_UPLOAD_BASE64_CHARS),
      }))
      .mutation(async ({ ctx, input }) => withAiTenantContext(ctx.tenantId, async () => {
        const ai = aiDeps();
        const deps = engineDeps();
        const tenantRow = await withTenant(ctx.appDb, ctx.tenantId, async (tx) => {
          const [row] = await tx.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, ctx.tenantId));
          return row ?? null;
        });
        const override = resolveTenantWhatsappOverride(tenantRow?.settings, env().SESSION_SECRET);
        return processReceiptImage(ctx.appDb, ctx.tenantId, ctx.user.id, {
          llm: ai.llm, storage: ai.storage,
          notifyText: (toE164, body, idempotencyKey) =>
            deps.providers.whatsapp.sendText({ toE164, body, idempotencyKey, ...(override ? { override } : {}) }),
        }, {
          debtorId: input.debtorId,
          bytes: decodeBase64Upload(input.contentBase64),
          mime: input.mime,
          currency: ctx.tenantMeta.currency,
        });
      })),
    listClaims: tenantProcedure.query(async ({ ctx }) => listReceiptClaims(ctx.appDb, ctx.tenantId)),
  },
  replies: {
    // F8: the AI inbox — classifications a human must review.
    listIntents: tenantProcedure
      .input(z.object({ onlyHuman: z.boolean().optional() }).optional())
      .query(async ({ ctx, input }) => listIntents(ctx.appDb, ctx.tenantId, { onlyHuman: input?.onlyHuman ?? true })),
    resolveIntent: tenantProcedure
      .input(z.object({
        intentId: z.string().uuid(),
        decision: z.string().min(1).max(100),
      }))
      .mutation(async ({ ctx, input }) => resolveMessageIntent(ctx.appDb, ctx.tenantId, ctx.user.id, input.intentId, input.decision)),
  },
  cheques: {
    // F9: register (manual, or photo pre-fill then merchant submit), lifecycle, calendar, alerts.
    register: tenantProcedure
      .input(registerChequeInput)
      .mutation(async ({ ctx, input }) => registerCheque(ctx.appDb, ctx.tenantId, ctx.user.id, input)),
    list: tenantProcedure
      .input(z.object({ status: z.enum(["held", "deposited", "cleared", "bounced", "returned", "cancelled"]).optional() }).optional())
      .query(async ({ ctx, input }) => listCheques(ctx.appDb, ctx.tenantId, { status: input?.status })),
    transition: tenantProcedure
      .input(z.object({ id: z.string().uuid(), to: z.enum(["deposited", "cleared", "bounced", "returned", "cancelled"]) }))
      .mutation(async ({ ctx, input }) => {
        if ((input.to === "cleared" || input.to === "bounced" || input.to === "returned") && ctx.role !== "owner") {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only the workspace owner can settle or bounce cheques" });
        }
        return transitionCheque(ctx.appDb, ctx.tenantId, ctx.user.id, input.id, input.to, ctx.tenantMeta.today);
      }),
    calendar: tenantProcedure.query(async ({ ctx }) => getChequeCalendar(ctx.appDb, ctx.tenantId)),
    runAlerts: tenantProcedure
      .mutation(async ({ ctx }) => runChequeAlerts(ctx.appDb, ctx.tenantId, ctx.tenantMeta.today)),
    alerts: tenantProcedure.query(async ({ ctx }) => listChequeAlerts(ctx.appDb, ctx.tenantId)),
    extractPhoto: tenantProcedure
      .input(z.object({
        fileName: z.string().trim().min(1).max(200),
        mime: z.string().trim().min(3).max(80),
        contentBase64: z.string().min(4).max(MAX_UPLOAD_BASE64_CHARS),
      }))
      .mutation(async ({ ctx, input }) => withAiTenantContext(ctx.tenantId, () => {
        const ai = aiDeps();
        return extractChequePhoto(ctx.appDb, ctx.tenantId, ctx.user.id, { llm: ai.llm, storage: ai.storage }, {
          bytes: decodeBase64Upload(input.contentBase64), mime: input.mime, currency: ctx.tenantMeta.currency,
        });
      })),
  },
  reports: {
    // F11/F12: KPIs + reminder performance, forecast, CSV exports.
    kpis: tenantProcedure.query(async ({ ctx }) => {
      const k = await getKpis(ctx.appDb, ctx.tenantId, ctx.tenantMeta.today);
      return {
        ...k,
        totalOutstandingMinor: String(k.totalOutstandingMinor),
        overdueAmountMinor: String(k.overdueAmountMinor),
        collectedInMonthMinor: String(k.collectedInMonthMinor),
        refundedInMonthMinor: String(k.refundedInMonthMinor),
        agingBuckets: Object.fromEntries(Object.entries(k.agingBuckets).map(([b, v]) => [b, String(v)])),
        topDebtors: k.topDebtors.map((d) => ({ ...d, outstandingMinor: String(d.outstandingMinor) })),
      };
    }),
    forecast: tenantProcedure.query(async ({ ctx }) => {
      const f = await getForecast(ctx.appDb, ctx.tenantId, ctx.tenantMeta.today);
      return {
        ...f,
        weeks: f.weeks.map((w) => ({ ...w, expectedMinor: String(w.expectedMinor), conservativeMinor: String(w.conservativeMinor) })),
        beyondHorizon: { expectedMinor: String(f.beyondHorizon.expectedMinor), conservativeMinor: String(f.beyondHorizon.conservativeMinor) },
      };
    }),
    exportInvoices: ownerProcedure.query(async ({ ctx }) => exportInvoicesCsv(ctx.appDb, ctx.tenantId)),
    exportPayments: ownerProcedure.query(async ({ ctx }) => exportPaymentsCsv(ctx.appDb, ctx.tenantId)),
    exportDebtors: ownerProcedure.query(async ({ ctx }) => exportDebtorsCsv(ctx.appDb, ctx.tenantId)),
  },
  billing: {
    // F13: plans catalogue (config table; PLACEHOLDER prices), quota, plan change, subscription invoices.
    plans: tenantProcedure.query(async ({ ctx }) => ({
      pricesArePlaceholders: true,
      plans: (await getPlanCatalogue(ctx.appDb)).map((p) => ({ ...p, priceMinor: String(p.priceMinor) })),
    })),
    quota: tenantProcedure.query(async ({ ctx }) => {
      const q = await getQuotaStatus(ctx.appDb, ctx.tenantId, new Date());
      return { ...q, ratio: Math.round(q.ratio * 1000) / 1000 };
    }),
    changePlan: ownerProcedure
      .input(changePlanInput)
      .mutation(async ({ ctx, input }) => {
        const provider = paymentProviderFromEnv();
        return changePlan(
          { app: ctx.appDb, provider, providerIsFake: provider instanceof FakePaymentProvider && !realGatewayConfigured() },
          ctx.tenantId, ctx.user.id, input, new Date(),
        );
      }),
    invoices: tenantProcedure.query(async ({ ctx }) => listSubscriptionInvoices(ctx.appDb, ctx.tenantId)),
    // NOTE: generateSubscriptionInvoices is a platform job, not a tenant
    // action — it must never be callable through tRPC (it invoices ALL
    // tenants). Call the service function from the worker/scheduler.
  },
  tenantData: {
    // §8 (M6): export everything / delete everything. Owner-only enforced
    // in the service for delete (ctx.role comes from the caller's membership).
    export: ownerProcedure.query(async ({ ctx }) => exportTenantData(ctx.appDb, ctx.tenantId)),
    deleteAll: ownerProcedure
      .input(z.object({ confirmation: z.string().min(1).max(200) }))
      .mutation(async ({ ctx, input }) => deleteTenantData(ctx.ownerDb, ctx.tenantId, { userId: ctx.user.id, role: ctx.role }, input.confirmation)),
  },
  search: {
    global: tenantProcedure
      .input(z.object({ q: z.string().trim().min(1).max(100) }))
      .query(async ({ ctx, input }) => globalSearch(ctx.appDb, ctx.tenantId, input.q)),
  },
  audit: {
    // M6: the audit trail is owner-only (it names actors and entities).
    list: ownerProcedure
      .input(z.object({ limit: z.number().int().min(1).max(100).optional() }).optional())
      .query(async ({ ctx, input }) => listAuditTrail(ctx.appDb, ctx.tenantId, input?.limit ?? 25)),
  },
  aiWorkspace: {
    tools: tenantProcedure.query(() => AI_WORKSPACE_TOOLS),
    mapHeaders: tenantProcedure
      .input(mapHeadersInput)
      .mutation(async ({ ctx, input }) => mapWorkspaceHeaders(ctx.appDb, ctx.tenantId, ctx.user.id, input)),
    analyzeReceipt: tenantProcedure
      .input(analyzeReceiptInput)
      .mutation(async ({ ctx, input }) => withAiTenantContext(ctx.tenantId, () => analyzeWorkspaceReceipt(ctx.appDb, ctx.tenantId, ctx.user.id, input))),
    generateNotification: tenantProcedure
      .input(generateNotificationInput)
      .mutation(async ({ ctx, input }) => withAiTenantContext(ctx.tenantId, () => {
        const { businessName } = ctx.tenantMeta;
        return generateWorkspaceNotification(ctx.appDb, ctx.tenantId, ctx.user.id, businessName, input);
      })),
    proposeInstallmentPlan: tenantProcedure
      .input(proposeInstallmentInput)
      .mutation(async ({ ctx, input }) => {
        const { today, businessName } = ctx.tenantMeta;
        return proposeWorkspaceInstallmentPlan(ctx.appDb, ctx.tenantId, ctx.user.id, businessName, today, input);
      }),
    suggestInboxReply: tenantProcedure
      .input(suggestInboxReplyInput)
      .mutation(async ({ ctx, input }) => withAiTenantContext(ctx.tenantId, () => {
        const { businessName } = ctx.tenantMeta;
        return suggestWorkspaceInboxReply(ctx.appDb, ctx.tenantId, ctx.user.id, businessName, input);
      })),
    dispatchSmartReminder: tenantProcedure
      .input(dispatchSmartReminderInput)
      .mutation(async ({ ctx, input }) => {
        const { today, businessName } = ctx.tenantMeta;
        return dispatchSmartReminderForDebtor(ctx.appDb, ctx.tenantId, ctx.user.id, businessName, today, input);
      }),
    optimizeReminders: tenantProcedure
      .mutation(async ({ ctx }) => {
        return optimizeWorkspaceReminders(ctx.appDb, ctx.tenantId, ctx.user.id);
      }),
  },
  notifications: {
    list: tenantProcedure
      .input(z.object({ onlyUnread: z.boolean().optional(), limit: z.number().int().min(1).max(50).optional() }).optional())
      .query(async ({ ctx, input }) => listNotifications(ctx.appDb, ctx.tenantId, input ?? {})),
    sync: tenantProcedure
      .mutation(async ({ ctx }) => {
        const { today, businessName } = ctx.tenantMeta;
        const intel = await getWorkspaceIntelligence(ctx.appDb, ctx.tenantId, businessName, today, { syncNotifications: true });
        return { ok: true, unreadCount: (await listNotifications(ctx.appDb, ctx.tenantId)).unreadCount, headlineAr: intel.headlineAr };
      }),
    markRead: tenantProcedure
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => markNotificationRead(ctx.appDb, ctx.tenantId, input.id)),
    markAllRead: tenantProcedure
      .mutation(async ({ ctx }) => markAllNotificationsRead(ctx.appDb, ctx.tenantId)),
    dismiss: tenantProcedure
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => dismissNotification(ctx.appDb, ctx.tenantId, input.id)),
  },
  intelligence: {
    overview: tenantProcedure
      .input(z.object({ syncNotifications: z.boolean().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const { today, businessName } = ctx.tenantMeta;
        return getWorkspaceIntelligence(ctx.appDb, ctx.tenantId, businessName, today, {
          syncNotifications: input?.syncNotifications ?? false,
        });
      }),
    forDebtor: tenantProcedure
      .input(z.object({ debtorId: z.string().uuid() }))
      .query(async ({ ctx, input }) => getDebtorIntelligence(ctx.appDb, ctx.tenantId, input.debtorId, ctx.tenantMeta.today)),
    listCopilotConversations: tenantProcedure
      .query(async ({ ctx }) => listCopilotConversations(ctx.appDb, ctx.tenantId, ctx.user.id)),
    getCopilotConversation: tenantProcedure
      .input(z.object({ conversationId: z.string().uuid() }))
      .query(async ({ ctx, input }) => getCopilotConversation(ctx.appDb, ctx.tenantId, ctx.user.id, input.conversationId)),
    deleteCopilotConversation: tenantProcedure
      .input(z.object({ conversationId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => deleteCopilotConversation(ctx.appDb, ctx.tenantId, ctx.user.id, input.conversationId)),
    renameCopilotConversation: tenantProcedure
      .input(z.object({ conversationId: z.string().uuid(), title: z.string().min(1).max(80) }))
      .mutation(async ({ ctx, input }) => renameCopilotConversation(ctx.appDb, ctx.tenantId, ctx.user.id, input.conversationId, input.title)),
    clearCopilotConversations: tenantProcedure
      .mutation(async ({ ctx }) => clearCopilotConversations(ctx.appDb, ctx.tenantId, ctx.user.id)),
    askCopilot: tenantProcedure
      .input(copilotQueryInput)
      .mutation(async ({ ctx, input }) => withAiTenantContext(ctx.tenantId, () => {
        const { today, businessName } = ctx.tenantMeta;
        return askWorkspaceCopilot(ctx.appDb, ctx.tenantId, ctx.user.id, businessName, today, input);
      })),
  },
});
export type AppRouter = typeof appRouter;
