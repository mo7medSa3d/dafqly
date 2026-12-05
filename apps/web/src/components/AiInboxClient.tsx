"use client";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations, useLocale } from "next-intl";
import { useCurrency } from "./CurrencyContext";
import { ChatCircleDots, Check, CheckCircle, Clock, Copy, Robot, Sparkle, UploadSimple, User, X, XCircle } from "@/components/ui/solid-icons";
import { trpc } from "@/lib/trpc-client";
import { InitialAvatar, LoadingState, Panel, btnPrimary, inputCls, labelCls } from "./ui";

/**
 * The AI inbox (F7/F8): reply classifications a human must review, receipt
 * claims awaiting confirm/reject (the M3 claimed-payment path settles
 * them), a merchant receipt upload that runs the F7 pipeline, and AI Smart
 * Reply generation for 1-click contextual WhatsApp responses.
 */
interface IntentRow {
  id: string; intent: string; confidence: number; resolvedBy: string; actionTaken: string | null;
  text: string | null; debtorName: string | null; debtorId: string | null; debtorPhone: string | null; fileId?: string | null; createdAt: string;
}
interface ClaimCheck { name?: string; key?: string; passed: boolean; detail?: string }
interface ClaimRow {
  id: string; debtorId: string; debtorName: string; amountMinor: string; currency?: string;
  method: string; receivedOn: string; referenceNo: string | null; evidenceFileId?: string | null;
  confidence?: number | null; matchKind?: string | null; checks?: ClaimCheck[];
}
interface DebtorLite { id: string; displayName: string }
interface SuggestedReplyState {
  generationMode: "ai" | "rules";
  replyAr: string;
  replyEn: string;
  recommendedActionAr: string;
  recommendedActionEn: string;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const SUPPORTED_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

function resolveImageMime(file: File): string | null {
  const raw = file.type.toLowerCase().trim();
  const normalized = raw === "image/jpg" ? "image/jpeg" : raw;
  if (SUPPORTED_IMAGE_MIMES.has(normalized)) return normalized;
  if (!normalized) {
    const ext = file.name.split(".").pop()?.toLowerCase();
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
    if (ext === "png") return "image/png";
    if (ext === "webp") return "image/webp";
    if (ext === "heic") return "image/heic";
    if (ext === "heif") return "image/heif";
  }
  return null;
}

function confidenceBadgeClass(confidence: number): string {
  if (confidence >= 0.85) return "border-status-paid-fg/25 bg-status-paid-bg text-status-paid-fg";
  if (confidence >= 0.6) return "border-status-due-fg/25 bg-status-due-bg text-status-due-fg";
  return "border-danger/30 bg-danger-bg text-danger";
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

export function AiInboxClient() {
  const t = useTranslations("aiInbox");
  const locale = useLocale();
  const isAr = locale === "ar";
  const { format } = useCurrency();
  const [intents, setIntents] = useState<IntentRow[]>([]);
  const [claims, setClaims] = useState<ClaimRow[]>([]);
  const [debtors, setDebtors] = useState<DebtorLite[]>([]);
  const [debtorId, setDebtorId] = useState("");
  const [msg, setMsg] = useState<{ text: string; isError: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [aiReplies, setAiReplies] = useState<Record<string, SuggestedReplyState>>({});
  const [generatingReplyFor, setGeneratingReplyFor] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // F-17: first-load flag only — see DebtorsClient.
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setLoadError(null);
      const [i, c, ds] = await Promise.all([
        trpc.replies.listIntents.query({ onlyHuman: true }),
        trpc.receipts.listClaims.query(),
        trpc.debtors.list.query({ limit: 50 }),
      ]);
      setIntents(i as unknown as IntentRow[]);
      setClaims(c as unknown as ClaimRow[]);
      setDebtors((ds.items as DebtorLite[]).map((x) => ({ id: x.id, displayName: x.displayName })));
    } catch (err: unknown) {
      setLoadError(err instanceof Error && err.message ? err.message : t("failed"));
    } finally {
      setLoading(false);
    }
  }, [t]);
  useEffect(() => { void load(); }, [load]);

  async function onReceiptFile(file: File) {
    setMsg(null);
    const mime = resolveImageMime(file);
    if (!mime) {
      setMsg({
        text: isAr
          ? "صيغة الصورة غير مدعومة. يرجى رفع صورة بصيغة PNG أو JPG أو WebP أو HEIC."
          : "Unsupported image format. Please upload a PNG, JPG, WebP, or HEIC image.",
        isError: true,
      });
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setMsg({
        text: isAr
          ? "حجم الصورة يتجاوز الحد الأقصى (8 ميجابايت)."
          : "Image size exceeds the 8 MB limit.",
        isError: true,
      });
      return;
    }
    setBusy(true);
    try {
      const out = await trpc.receipts.uploadAndProcess.mutate({
        debtorId: debtorId || undefined,
        fileName: file.name,
        mime,
        contentBase64: await fileToBase64(file),
      });
      if (out.outcome === "unreadable") {
        setMsg({
          text: isAr
            ? "تعذرت قراءة الإيصال. تأكد من وضوح الصورة والإضاءة ثم أعد المحاولة."
            : "Receipt could not be read. Please ensure the image is clear and try again.",
          isError: true,
        });
      } else if (out.outcome === "not_receipt") {
        setMsg({
          text: isAr
            ? "لا يبدو هذا الملف إيصال تحويل. يرجى رفع صورة إيصال واضحة."
            : "This image does not appear to be a transfer receipt.",
          isError: true,
        });
      } else if (out.outcome === "claimed" && !out.paymentId) {
        setMsg({
          text: isAr
            ? "تمت قراءة الإيصال، لكن تعذر تحديد العميل تلقائياً. اختر العميل من القائمة ثم أعد الرفع."
            : "Receipt read, but no matching customer was found. Select the customer and upload again.",
          isError: true,
        });
      } else if (out.matchedDebtorName) {
        setMsg({
          text: isAr
            ? `✨ تم التعرف على العميل «${out.matchedDebtorName}» وتسجيل الإشعار للمراجعة.`
            : `Identified customer "${out.matchedDebtorName}" and logged receipt for review.`,
          isError: false,
        });
      } else {
        setMsg({
          text: t("receiptOutcome", { outcome: out.outcome }),
          isError: false,
        });
      }
      await load();
    } catch (err) {
      setMsg({
        text: err instanceof Error && err.message ? err.message : t("failed"),
        isError: true,
      });
    } finally { setBusy(false); }
  }

  async function actOnClaim(paymentId: string, action: "confirm" | "reject") {
    if (busy) return;
    setBusy(true); setMsg(null);
    try {
      if (action === "confirm") await trpc.payments.confirm.mutate({ paymentId });
      else await trpc.payments.reject.mutate({ paymentId });
      await load();
    } catch (err) {
      setMsg({
        text: err instanceof Error && err.message ? err.message : t("failed"),
        isError: true,
      });
    } finally { setBusy(false); }
  }

  async function onResolveIntent(id: string, decision: string) {
    if (busy) return;
    setBusy(true); setMsg(null);
    try {
      await trpc.replies.resolveIntent.mutate({ intentId: id, decision });
      setMsg({ text: t("resolved"), isError: false });
      await load();
    } catch (err) {
      setMsg({
        text: err instanceof Error && err.message ? err.message : t("failed"),
        isError: true,
      });
    } finally { setBusy(false); }
  }

  async function onSuggestReply(item: IntentRow) {
    setGeneratingReplyFor(item.id);
    try {
      const res = await trpc.aiWorkspace.suggestInboxReply.mutate({
        intentId: item.id,
        debtorId: item.debtorId ?? undefined,
        intent: item.intent,
        debtorName: item.debtorName ?? undefined,
        customerMessage: item.text ?? undefined,
      });
      setAiReplies((prev) => ({
        ...prev,
        [item.id]: {
          generationMode: res.generationMode === "ai" ? "ai" : "rules",
          replyAr: res.replyAr,
          replyEn: res.replyEn,
          recommendedActionAr: res.recommendedActionAr,
          recommendedActionEn: res.recommendedActionEn,
        },
      }));
    } catch (err) {
      setMsg({
        text: err instanceof Error && err.message ? err.message : t("failed"),
        isError: true,
      });
    } finally {
      setGeneratingReplyFor(null);
    }
  }

  async function onCopyReply(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  }

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
      {/* Main Review Column (8 cols) */}
      <section className="flex min-w-0 flex-col gap-6 lg:col-span-8">
        {loadError && (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-danger/30 bg-danger-bg px-4 py-3 text-sm font-semibold text-danger">
            <span>{loadError}</span>
            <button type="button" onClick={() => void load()} className={cn(buttonVariants({ variant: "ghost", size: "xs" }), "underline")}>
              {isAr ? "إعادة المحاولة" : "Retry"}
            </button>
          </div>
        )}
        {msg && (
          <div
            role={msg.isError ? "alert" : "status"}
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-bold ${
              msg.isError
                ? "border-danger/30 bg-danger-bg text-danger"
                : "border-status-paid-fg/25 bg-status-paid-bg text-status-paid-fg"
            }`}
          >
            <span>{msg.text}</span>
            <button
              type="button"
              onClick={() => setMsg(null)}
              aria-label={isAr ? "إغلاق التنبيه" : "Dismiss message"}
              className="shrink-0 rounded-md p-1 opacity-75 transition-opacity hover:opacity-100"
            >
              <X size={15} strokeWidth={2.5} aria-hidden />
            </button>
          </div>
        )}

        {/* Claims Section */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold text-text">{t("claimsTitle")}</h2>
            <span className="rounded bg-callout px-3 py-1 text-xs font-bold text-primary tabular-nums">
              {claims.length} {isAr ? "مطالبات" : "Claims"}
            </span>
          </div>

          {loading ? (
            <LoadingState isAr={isAr} />
          ) : claims.length === 0 ? (
            <div className="panel-shadow flex items-start gap-3 rounded-xl border border-border bg-surface p-6 text-sm">
              <Clock size={22} aria-hidden className="mt-0.5 shrink-0 text-text-subtle" />
              <div className="flex flex-col gap-1">
                <p className="font-bold text-text">{t("claimsEmpty")}</p>
                <p className="text-xs text-text-muted">
                  {isAr
                    ? "ارفع صورة إيصال تحويل من اللوحة الجانبية أو انتظر إيصالات العملاء الواردة عبر واتساب."
                    : "Upload a transfer receipt from the side panel or wait for incoming customer receipts on WhatsApp."}
                </p>
              </div>
            </div>
          ) : (
            <div className="panel-shadow overflow-hidden rounded-xl border border-border bg-surface">
              <ul className="flex flex-col divide-y divide-border">
                {claims.map((c) => (
                  <li key={c.id} data-testid={`claim-${c.id}`} className="flex flex-col gap-3 p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div className="flex min-w-0 items-center gap-3">
                        {c.evidenceFileId ? (
                          <a href={`/api/files/${c.evidenceFileId}`} target="_blank" rel="noreferrer" className="shrink-0 overflow-hidden rounded-lg border border-border bg-surface-muted transition hover:opacity-85" title={isAr ? "عرض صورة الإيصال" : "View receipt image"}>
                            <img src={`/api/files/${c.evidenceFileId}`} alt={c.debtorName} className="size-14 object-cover" />
                          </a>
                        ) : (
                          <InitialAvatar name={c.debtorName} size={40} />
                        )}
                        <div className="min-w-0">
                          <Link href={`/${locale}/debtors/${c.debtorId}`} className="break-words font-bold text-text hover:underline">{c.debtorName}</Link>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-text-muted">
                            <span>{c.method}</span>
                            <span aria-hidden>·</span>
                            <span className="tabular-nums" dir="ltr">{c.receivedOn}</span>
                            {c.referenceNo && (
                              <>
                                <span aria-hidden>·</span>
                                <span className="font-mono tabular-nums" dir="ltr">#{c.referenceNo}</span>
                              </>
                            )}
                            {typeof c.confidence === "number" && (
                              <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold tabular-nums", confidenceBadgeClass(c.confidence))} dir="ltr">
                                {Math.round(c.confidence * 100)}% {isAr ? "ثقة" : "conf"}
                              </span>
                            )}
                          </div>
                          {c.evidenceFileId && (
                            <a href={`/api/files/${c.evidenceFileId}`} target="_blank" rel="noreferrer" className="mt-1 inline-block text-[11px] font-bold text-primary underline underline-offset-4">
                              {isAr ? "فتح الصورة بحجم كامل ↗" : "Open full receipt ↗"}
                            </a>
                          )}
                        </div>
                      </div>
                    <div className="flex flex-wrap items-center gap-3 sm:gap-4">
                      <span className="tnum tabular-nums text-lg font-extrabold text-primary" dir="ltr">{format(BigInt(c.amountMinor), c.currency ? { currency: c.currency } : undefined)}</span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          aria-busy={busy}
                          className={`${btnPrimary} px-3 py-1.5 text-xs font-bold`}
                          onClick={() => void actOnClaim(c.id, "confirm")}
                        >
                          <CheckCircle size={15} aria-hidden />
                          {t("confirm")}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          aria-busy={busy}
                          className={cn(buttonVariants({ variant: "outline", size: "sm" }), "text-text-muted hover:border-danger hover:text-danger")}
                          onClick={() => void actOnClaim(c.id, "reject")}
                        >
                          <XCircle size={15} aria-hidden />
                          {t("reject")}
                        </button>
                      </div>
                    </div>
                  </div>
                  {c.checks && c.checks.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 border-t border-border/60 pt-2.5">
                        {c.checks.map((chk) => (
                          <span key={chk.key ?? chk.name ?? "chk"} className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-semibold", chk.passed ? "bg-status-paid-bg text-status-paid-fg" : "bg-danger-bg text-danger")}>
                            {chk.passed ? "✓" : "!"} {chk.name ?? chk.key}
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Customer Replies / Intents Section */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-text">
              <Robot size={22} aria-hidden className="text-primary" />
              <span>{t("intentsTitle")}</span>
            </h2>
            <span className="rounded bg-callout px-3 py-1 text-xs font-bold text-primary tabular-nums">
              {intents.length} {isAr ? "رسائل" : "Messages"}
            </span>
          </div>

          {loading ? (
            <LoadingState isAr={isAr} />
          ) : intents.length === 0 ? (
            <div className="panel-shadow flex items-start gap-3 rounded-xl border border-border bg-surface p-6 text-sm">
              <CheckCircle size={22} aria-hidden className="mt-0.5 shrink-0 text-status-paid-fg" />
              <div className="flex flex-col gap-1">
                <p className="font-bold text-text">{t("intentsEmpty")}</p>
                <p className="text-xs text-text-muted">
                  {isAr
                    ? "ستظهر هنا أي ردود عملاء تحتاج مراجعة بشرية مع اقتراح رد ذكي فوري."
                    : "Customer replies that need human review will appear here with 1-click AI smart reply suggestions."}
                </p>
              </div>
            </div>
          ) : (
            <div className="panel-shadow overflow-hidden rounded-xl border border-border bg-surface">
              <ul className="flex flex-col divide-y divide-border">
                {intents.map((i) => {
                  const suggested = aiReplies[i.id];
                  const replyText = suggested ? (isAr ? suggested.replyAr : suggested.replyEn) : "";
                  const waHref = i.debtorPhone
                    ? `https://wa.me/${i.debtorPhone.replace(/\D/g, "")}${replyText ? `?text=${encodeURIComponent(replyText)}` : ""}`
                    : null;

                  return (
                    <li key={i.id} data-testid={`intent-${i.id}`} className="flex flex-col gap-2.5 p-4 transition-colors hover:bg-callout/40 sm:p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2 font-bold text-text">
                          <span>{i.debtorName ?? (isAr ? "عميل غير محدد" : "Unassigned")}</span>
                          <span className="rounded-full border border-primary/20 bg-callout px-2.5 py-0.5 text-xs font-bold text-primary">{i.intent}</span>
                        </div>
                        <span className={cn("tnum tabular-nums rounded-full border px-2.5 py-0.5 text-xs font-bold", confidenceBadgeClass(i.confidence))} dir="ltr">
                          {Math.round(i.confidence * 100)}% {isAr ? "ثقة" : "confidence"}
                        </span>
                      </div>
                      {i.text && <p className="break-words rounded-xl bg-surface-muted/60 p-3 text-sm text-text">{i.text}</p>}

                      {/* AI Suggested Smart Reply Box */}
                      {suggested && (
                        <div
                          data-testid={`intent-ai-reply-${i.id}`}
                          className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-callout/50 p-3.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 font-bold text-primary">
                              <Sparkle size={13} aria-hidden />
                              {isAr ? "الرد المقترح:" : "Suggested Reply:"}
                              <span className="rounded bg-surface px-2 py-0.5 text-[10px] font-semibold text-text-muted">
                                {suggested.generationMode === "ai" ? (isAr ? "صياغة AI" : "AI-written") : (isAr ? "قالب آمن" : "Safe template")}
                              </span>
                            </span>
                            <span className="max-w-full break-words rounded bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-text-muted">
                              {isAr ? suggested.recommendedActionAr : suggested.recommendedActionEn}
                            </span>
                          </div>
                          <p className="leading-relaxed text-text">{replyText}</p>
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => void onCopyReply(i.id, replyText)}
                              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                            >
                              {copiedId === i.id ? <Check size={12} strokeWidth={2.5} className="text-primary" /> : <Copy size={12} />}
                              <span>{copiedId === i.id ? (isAr ? "تم النسخ" : "Copied") : (isAr ? "نسخ الرد" : "Copy Reply")}</span>
                            </button>
                            {waHref && (
                              <a
                                href={waHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded bg-status-paid-bg px-3 py-1 text-[11px] font-bold text-status-paid-fg hover:opacity-90"
                              >
                                <ChatCircleDots size={13} />
                                <span>{isAr ? "إرسال الرد عبر واتساب" : "Send Reply on WhatsApp"}</span>
                              </a>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <p className="text-xs text-text-muted">
                          {i.actionTaken ?? (isAr ? "بانتظار قرارك" : "Awaiting action")} · <span className="tabular-nums" dir="ltr">{i.createdAt.slice(0, 10)}</span>
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            data-testid={`intent-suggest-reply-${i.id}`}
                            disabled={generatingReplyFor === i.id}
                            onClick={() => void onSuggestReply(i)}
                            className={cn(buttonVariants({ variant: "soft", size: "sm" }))}
                          >
                            <Sparkle size={13} aria-hidden />
                            <span>
                              {generatingReplyFor === i.id
                                ? isAr
                                  ? "جاري التوليد..."
                                  : "Drafting..."
                                : isAr
                                  ? "اقتراح رد ذكي"
                                  : "AI Smart Reply"}
                            </span>
                          </button>
                          {waHref && (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg bg-status-paid-bg px-2.5 py-1 text-xs font-bold text-status-paid-fg transition-[background-color,border-color,color,box-shadow,transform,opacity] hover:opacity-90 active:scale-95"
                            >
                              <ChatCircleDots size={14} />
                              <span>{t("chatWhatsapp")}</span>
                            </a>
                          )}
                          {i.debtorId && (
                            <Link
                              href={`/${locale}/debtors/${i.debtorId}`}
                              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-bold text-text transition-colors hover:border-primary hover:bg-callout hover:text-primary active:scale-95"
                            >
                              <User size={13} strokeWidth={2.5} />
                              <span>{t("viewDebtor")}</span>
                            </Link>
                          )}
                          <button
                            type="button"
                            onClick={() => void onResolveIntent(i.id, "reviewed_by_merchant")}
                            disabled={busy}
                            className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "text-text-muted")}
                          >
                            <Check size={13} strokeWidth={2.5} />
                            <span>{t("resolve")}</span>
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </section>

      {/* Side Column: Upload Receipt (4 cols) */}
      <aside className="flex min-w-0 flex-col gap-6 lg:col-span-4">
        <Panel title={t("receiptUploadTitle")} icon={UploadSimple}>
          <div className="flex flex-col gap-4">
            <label className={labelCls}>
              <span>{isAr ? "العميل (اختياري — يتعرف الذكاء الاصطناعي عليه تلقائياً)" : "Debtor (Optional — AI auto-detects)"}</span>
              <select
                data-testid="receipt-debtor"
                className={inputCls}
                value={debtorId}
                onChange={(e) => setDebtorId(e.target.value)}
              >
                <option value="">{isAr ? "— كشف تلقائي بالذكاء الاصطناعي —" : "— Auto-detect via AI —"}</option>
                {debtors.map((x) => <option key={x.id} value={x.id}>{x.displayName}</option>)}
              </select>
            </label>

            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-border/80 bg-surface-muted/40 p-6 text-center transition-[background-color,border-color,color,box-shadow,transform,opacity] hover:border-primary/60 hover:bg-surface-muted/70">
              <UploadSimple size={28} aria-hidden className="text-primary" />
              <span className="font-bold text-sm text-text">{t("receiptUploadTitle")}</span>
              <span className="text-xs text-text-muted">
                {isAr
                  ? "يدعم صور التحويلات البنكية ومحافظ الهاتف (PNG, JPG)"
                  : "Supports bank transfers and mobile wallets (PNG, JPG)"}
              </span>
              <input
                data-testid="receipt-file"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/heic,image/heif"
                disabled={busy}
                className="sr-only"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void onReceiptFile(f); }}
              />
            </label>
          </div>
        </Panel>

      </aside>
    </div>
  );
}
