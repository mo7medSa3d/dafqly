import { and, asc, desc, eq, ilike, isNull, or } from "drizzle-orm";
import type { Db } from "@tahseel/db";
import { likePattern, normalizeCurrencyCode } from "@tahseel/core";
import { withTenant } from "@tahseel/db";
import { auditLog, cheques, debtors, invoices, tenants } from "@tahseel/db/schema";

interface SearchDebtorResult {
  id: string;
  displayName: string;
  phoneE164: string;
}

interface SearchInvoiceResult {
  id: string;
  debtorId: string;
  reference: string | null;
  amountMinor: string;
  currency: string;
  status: string;
  dueOn: string;
  description: string | null;
}

interface SearchChequeResult {
  id: string;
  debtorId: string;
  number: string;
  bank: string;
  amountMinor: string;
  currency: string;
  dueDate: string;
  status: string;
}

export interface GlobalSearchResult {
  debtors: SearchDebtorResult[];
  invoices: SearchInvoiceResult[];
  cheques: SearchChequeResult[];
}

export async function globalSearch(app: Db, tenantId: string, query: string): Promise<GlobalSearchResult> {
  const q = query.trim();
  if (!q) return { debtors: [], invoices: [], cheques: [] };

  const pattern = likePattern(q);

  return withTenant(app, tenantId, async (tx) => {
    const [tenantRow, debtorRows, invoiceRows, chequeRows] = await Promise.all([
      tx.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId)).limit(1),
      tx
        .select({
          id: debtors.id,
          displayName: debtors.displayName,
          phoneE164: debtors.phoneE164,
        })
        .from(debtors)
        .where(
          and(
            eq(debtors.tenantId, tenantId),
            isNull(debtors.deletedAt),
            or(
              ilike(debtors.displayName, pattern),
              ilike(debtors.phoneE164, pattern),
            ),
          ),
        )
        .orderBy(asc(debtors.displayName))
        .limit(6),
      tx
        .select({
          id: invoices.id,
          debtorId: invoices.debtorId,
          reference: invoices.reference,
          amountMinor: invoices.amountMinor,
          currency: invoices.currency,
          status: invoices.status,
          dueOn: invoices.dueOn,
          description: invoices.description,
        })
        .from(invoices)
        .where(
          and(
            eq(invoices.tenantId, tenantId),
            or(
              ilike(invoices.reference, pattern),
              ilike(invoices.description, pattern),
            ),
          ),
        )
        .orderBy(desc(invoices.createdAt))
        .limit(6),
      tx
        .select({
          id: cheques.id,
          debtorId: cheques.debtorId,
          number: cheques.number,
          bank: cheques.bank,
          amountMinor: cheques.amountMinor,
          invoiceCurrency: invoices.currency,
          dueDate: cheques.dueDate,
          status: cheques.status,
        })
        .from(cheques)
        .leftJoin(invoices, eq(invoices.id, cheques.invoiceId))
        .where(
          and(
            eq(cheques.tenantId, tenantId),
            or(
              ilike(cheques.number, pattern),
              ilike(cheques.bank, pattern),
            ),
          ),
        )
        .orderBy(desc(cheques.dueDate))
        .limit(4),
    ]);

    const defaultCurrency = normalizeCurrencyCode(tenantRow[0]?.settings?.currency);
    return {
      debtors: debtorRows,
      invoices: invoiceRows.map((inv) => ({
        ...inv,
        amountMinor: String(inv.amountMinor),
      })),
      cheques: chequeRows.map(({ invoiceCurrency, ...chq }) => ({
        ...chq,
        amountMinor: String(chq.amountMinor),
        currency: invoiceCurrency ?? defaultCurrency,
      })),
    };
  });
}

export interface AuditEntryView {
  id: string;
  actorUserId: string | null;
  action: string;
  entity: string;
  entityId: string;
  createdAt: string;
}

export async function listAuditTrail(app: Db, tenantId: string, limit = 20): Promise<AuditEntryView[]> {
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 20, 1), 100);
  return withTenant(app, tenantId, async (tx) => {
    const rows = await tx
      .select({
        id: auditLog.id,
        actorUserId: auditLog.actorUserId,
        action: auditLog.action,
        entity: auditLog.entity,
        entityId: auditLog.entityId,
        createdAt: auditLog.createdAt,
      })
      .from(auditLog)
      .where(eq(auditLog.tenantId, tenantId))
      .orderBy(desc(auditLog.createdAt))
      .limit(safeLimit);

    return rows.map((r) => ({
      id: r.id,
      actorUserId: r.actorUserId,
      action: r.action,
      entity: r.entity,
      entityId: r.entityId,
      createdAt: r.createdAt ? r.createdAt.toISOString() : new Date().toISOString(),
    }));
  });
}
