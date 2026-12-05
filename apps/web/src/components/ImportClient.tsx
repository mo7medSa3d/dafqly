"use client";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations, useLocale } from "next-intl";
import { useCurrency } from "./CurrencyContext";
import { ArrowCounterClockwise, CheckCircle, DownloadSimple, Eye, FileCsv, FileText, Trash, UploadSimple, WarningCircle } from "@/components/ui/solid-icons";
import { trpc } from "@/lib/trpc-client";
import { LoadingState, Panel, StatusPill, btnGhost, btnPrimary, inputCls } from "./ui";
import { ImportIllustration } from "./illustrations";

const FIELDS = ["name", "phone", "amount", "dueDate", "issuedDate", "reference", "description", "notes"] as const;
type Field = (typeof FIELDS)[number];

interface JobRow { rowNumber: number; status: string; errors: { field: string; reason: string }[]; data: { name: string; phoneE164: string; amountMinor: string; dueOn: string | null } | null }
interface Job { id: string; fileName: string; status: string; stats: Record<string, number> | null; headerLabels?: string[]; rows: JobRow[]; undoExpiresAt: string | null }
interface JobLite { id: string; fileName: string; status: string; stats: Record<string, number> | null; undoExpiresAt: string | null }

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

export function ImportClient() {
  const t = useTranslations("import");
  const locale = useLocale();
  const isAr = locale === "ar";
  const { formatAmountOnly } = useCurrency();
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [jobs, setJobs] = useState<JobLite[]>([]);
  const [mapping, setMapping] = useState<Partial<Record<Field, number>>>({});
  const [columns, setColumns] = useState(0);
  const [msg, setMsg] = useState<{ text: string; isError: boolean } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const initialLoadedRef = useRef(false);

  const loadJobs = useCallback(async () => {
    try {
      setLoadError(null);
      const list = await trpc.imports.list.query();
      setJobs(list as JobLite[]);
      return list as JobLite[];
    } catch (err: unknown) {
      setLoadError(err instanceof Error && err.message ? err.message : t("failed"));
      return [];
    } finally {
      setLoading(false);
    }
  }, [t]);

  const loadJob = useCallback(async (id: string) => {
    try {
      const j = await trpc.imports.job.query({ jobId: id });
      setJob(j as Job);
      if (j.mapping) {
        setMapping(j.mapping as Partial<Record<Field, number>>);
        const maxCol = Math.max(-1, ...Object.values(j.mapping as Record<string, number>));
        setColumns(Math.max(maxCol + 1, 4));
      }
    } catch (err: unknown) {
      setMsg({ text: err instanceof Error && err.message ? err.message : t("failed"), isError: true });
    }
  }, [t]);

  useEffect(() => {
    if (initialLoadedRef.current) return;
    initialLoadedRef.current = true;
    void loadJobs().then((list) => {
      const pending = list.find((j) => j.status === "pending_review");
      if (pending) {
        setJobId(pending.id);
        void loadJob(pending.id);
      }
    });
  }, [loadJobs, loadJob]);

  async function onFile(file: File) {
    if (busy) return;
    setMsg(null);
    if (file.size === 0) {
      setMsg({ text: isAr ? "الملف المرفوع فارغ." : "The uploaded file is empty.", isError: true });
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setMsg({ text: isAr ? "حجم الملف يتجاوز الحد الأقصى (8 ميجابايت)." : "Import file exceeds 8 MB.", isError: true });
      return;
    }
    setBusy(true);
    setProgress(isAr ? `جارٍ رفع وفحص «${file.name}»…` : `Uploading and validating "${file.name}"…`);
    try {
      const contentBase64 = await fileToBase64(file);
      const preview = await trpc.imports.preview.mutate({ fileName: file.name, contentBase64 });
      setJobId(preview.jobId);
      await loadJob(preview.jobId);
      await loadJobs();
    } catch (err: unknown) {
      setMsg({ text: (err instanceof Error && err.message ? err.message : null) || t("failed"), isError: true });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function onRemap() {
    if (busy || !jobId || job?.status !== "pending_review") return;
    setBusy(true); setMsg(null);
    try {
      const clean = Object.fromEntries(Object.entries(mapping).filter(([, v]) => v !== undefined && v >= 0));
      await trpc.imports.remap.mutate({ jobId, mapping: clean as never });
      await loadJob(jobId);
    } catch (err: unknown) {
      setMsg({ text: (err instanceof Error && err.message ? err.message : null) || t("failed"), isError: true });
    } finally {
      setBusy(false);
    }
  }

  async function onCommit() {
    if (busy || !jobId || job?.status !== "pending_review") return;
    setBusy(true); setMsg(null);
    try {
      await trpc.imports.commit.mutate({ jobId });
      setMsg({ text: t("committed"), isError: false });
      await loadJob(jobId);
      await loadJobs();
    } catch (err: unknown) {
      setMsg({ text: (err instanceof Error && err.message ? err.message : null) || t("failed"), isError: true });
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(id: string) {
    if (busy) return;
    setBusy(true); setMsg(null);
    try {
      await trpc.imports.delete.mutate({ jobId: id });
      setMsg({ text: t("deleted"), isError: false });
      if (jobId === id) {
        setJobId(null);
        setJob(null);
      }
      await loadJobs();
    } catch (err: unknown) {
      setMsg({ text: (err instanceof Error && err.message ? err.message : null) || t("failed"), isError: true });
    } finally {
      setBusy(false);
    }
  }

  function downloadSampleCsv(lang?: "ar" | "en") {
    const useArabic = lang ? lang === "ar" : isAr;
    // F-14: the sample rows are SYNTHETIC by construction — reserved
    // test names/phones, labelled as samples in the notes column — so the
    // file can never be mistaken for real customer data if forwarded.
    const csvContent = useArabic
      ? "\uFEFFاسم العميل,رقم الهاتف,المبلغ المستحق,تاريخ الاستحقاق,رقم الفاتورة,ملاحظات\nعميل تجريبي 1,+15550100001,1500,2026-12-01,INV-1001,بيانات تجريبية — ليست عميلاً حقيقياً\nعميل تجريبي 2,+15550100002,4200.50,2026-12-15,INV-1002,بيانات تجريبية — ليست عميلاً حقيقياً\n"
      : "Customer Name,Phone Number,Amount,Due Date,Invoice No,Notes\nSample Customer 1,+15550100001,1500,2026-12-01,INV-1001,Sample data — not a real customer\nSample Customer 2,+15550100002,4200.50,2026-12-15,INV-1002,Sample data — not a real customer\n";
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", useArabic ? "نموذج_استيراد_دافقلي.csv" : "dafqly_import_template.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  async function onUndo(id: string) {
    if (busy) return;
    setBusy(true); setMsg(null);
    try {
      await trpc.imports.undo.mutate({ jobId: id });
      setMsg({ text: t("undone"), isError: false });
      if (jobId === id) await loadJob(id);
      await loadJobs();
    } catch (err: unknown) {
      setMsg({ text: (err instanceof Error && err.message ? err.message : null) || t("failed"), isError: true });
    } finally { setBusy(false); }
  }

  const isErrorMsg = msg?.isError ?? false;

  return (
    <section className="flex flex-col gap-6">
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Upload Dropzone — WCAG 2.2 SC 2.5.7: keyboard + single-click + drag-and-drop */}
        <label
          aria-busy={busy}
          onDragOver={(e) => { e.preventDefault(); if (!busy) setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (busy) return;
            const f = e.dataTransfer.files?.[0];
            if (f) void onFile(f);
          }}
          className={cn(
            "panel-shadow relative flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border border-border/80 bg-surface/90 p-8 text-center transition-[background-color,border-color,color,box-shadow,transform,opacity] hover:border-primary/60 hover:bg-surface-muted/30 focus-within:border-primary focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 lg:col-span-7",
            isDragging && "border-primary bg-primary/5 ring-2 ring-primary/30",
            busy && "cursor-not-allowed opacity-70",
          )}
        >
          <ImportIllustration size={104} />
          <div className="flex flex-col items-center gap-1">
            <span className="flex items-center gap-2 text-lg font-extrabold text-text">
              <UploadSimple size={22} strokeWidth={2.5} aria-hidden className="text-primary" />
              {t("pick")}
            </span>
            <p className="text-xs text-text-muted">
              {isAr
                ? "يدعم ملفات إكسل (.xlsx) وجداول CSV حتى 8 ميجابايت"
                : "Supports Excel (.xlsx) and CSV spreadsheets up to 8 MB"}
            </p>
          </div>

          <div className="flex items-center gap-2 pt-2">
            <span className="rounded-md border border-border bg-surface-muted px-2.5 py-1 text-[11px] font-bold text-text-subtle">XLSX</span>
            <span className="rounded-md border border-border bg-surface-muted px-2.5 py-1 text-[11px] font-bold text-text-subtle">XLS</span>
            <span className="rounded-md border border-border bg-surface-muted px-2.5 py-1 text-[11px] font-bold text-text-subtle">CSV</span>
          </div>

          <input
            ref={fileInputRef}
            data-testid="import-file"
            type="file"
            accept=".xlsx,.xls,.csv"
            disabled={busy}
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void onFile(f);
            }}
          />
        </label>

        {/* Guidelines / Helper Column */}
        <div className="panel-shadow flex flex-col justify-between rounded-xl border border-border bg-surface p-6 lg:col-span-5">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2"><FileText size={20} className="text-primary" />
              <h2 className="text-base font-bold text-text">
                {isAr ? "استيراد ملفات الفواتير" : "Invoice File Import"}
              </h2></div>
            </div>
            <p className="text-xs leading-relaxed text-text-muted" dir={isAr ? "rtl" : "ltr"}>
              {isAr ? (
                <>
                  رفع مباشر لملفات <bdi className="font-semibold text-text">Excel</bdi> وجداول <bdi className="font-semibold text-text">CSV</bdi> مع مطابقة تلقائية للأعمدة وفحص فوري للمستحقات قبل الاعتماد.
                </>
              ) : (
                "Direct Excel and CSV spreadsheet upload with automated column detection and instant data validation before commit."
              )}
            </p>
            <ul className="flex flex-col gap-1.5 pt-1 text-xs text-text-muted">
              <li className="flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-status-paid-fg" />
                <span>{isAr ? "اسم العميل أو المنشأة" : "Customer or Business Name"}</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-status-paid-fg" />
                <span>{isAr ? "رقم الهاتف للتواصل والتذكيرات" : "Phone Number"}</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-status-paid-fg" />
                <span>{isAr ? "المبلغ المستحق" : "Amount Due"}</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-status-paid-fg" />
                <span>{isAr ? "تاريخ الاستحقاق (اختياري)" : "Due Date (Optional)"}</span>
              </li>
            </ul>
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => downloadSampleCsv(isAr ? "ar" : "en")}
                data-testid="import-sample-download"
                className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
              >
                <DownloadSimple size={15} strokeWidth={2.5} className="text-primary" />
                <span>{isAr ? "تحميل نموذج CSV العربي" : "Download Arabic CSV Template"}</span>
              </button>
              <button
                type="button"
                onClick={() => downloadSampleCsv("en")}
                data-testid="import-sample-download-en"
                className={cn(buttonVariants({ variant: "secondary", size: "sm" }))}
              >
                <DownloadSimple size={15} strokeWidth={2.5} />
                <span>{isAr ? "النموذج الإنجليزي (English CSV)" : "English CSV Template"}</span>
              </button>
            </div>
          </div>
          <div className="mt-4 rounded-xl bg-surface-muted/60 p-3 text-[11px] text-text-muted" dir={isAr ? "rtl" : "ltr"}>
            {isAr
              ? "فحص آلي لمنع تكرار السجلات وتأكيد الدقة قبل الاعتماد."
              : "Automated validation prevents duplicate records before commit."}
          </div>
        </div>
      </div>

      {loadError && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-danger/30 bg-danger-bg px-4 py-3 text-sm font-semibold text-danger">
          <span>{loadError}</span>
          <button type="button" onClick={() => void loadJobs()} className={cn(buttonVariants({ variant: "ghost", size: "xs" }), "underline")}>
            {isAr ? "إعادة المحاولة" : "Retry"}
          </button>
        </div>
      )}
      {progress && (
        <div role="status" aria-live="polite" className="flex items-center gap-2.5 rounded-xl border border-primary/25 bg-callout/60 px-4 py-3 text-sm font-semibold text-primary">
          <span className="size-2 animate-pulse rounded-full bg-primary" aria-hidden />
          <span>{progress}</span>
        </div>
      )}
      {msg && (
        <div
          role={isErrorMsg ? "alert" : "status"}
          data-testid="import-msg"
          className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-4 py-3 text-sm font-bold ${
            isErrorMsg
              ? "border-danger/30 bg-danger-bg text-danger"
              : "border-status-paid-fg/30 bg-status-paid-bg text-status-paid-fg"
          }`}
        >
          <div className="flex items-center gap-2.5">
            {isErrorMsg ? (
              <WarningCircle size={18} aria-hidden />
            ) : (
              <CheckCircle size={18} aria-hidden />
            )}
            <span>{msg.text}</span>
          </div>
          {isErrorMsg && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMsg(null);
                fileInputRef.current?.click();
              }}
              className={cn(buttonVariants({ variant: "ghost", size: "xs" }), "underline")}
            >
              {isAr ? "اختيار ملف آخر" : "Try another file"}
            </button>
          )}
        </div>
      )}

      {job && (
        <Panel title={`${t("preview")} — ${job.fileName}`} icon={FileCsv}>
          <div className="flex flex-col gap-5">
            {job.stats && (
              <p data-testid="import-stats" className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
                <span>{t("total")}: <b className="tnum tabular-nums" dir="ltr">{job.stats.total}</b></span>
                <span>{t("valid")}: <b className="tnum tabular-nums" dir="ltr">{job.stats.valid}</b></span>
                <span>{t("invalid")}: <b className="tnum tabular-nums" dir="ltr">{job.stats.invalid}</b></span>
                <span>{t("duplicate")}: <b className="tnum tabular-nums" dir="ltr">{job.stats.duplicate}</b></span>
                <span>{t("emptyRows")}: <b className="tnum tabular-nums" dir="ltr">{job.stats.empty}</b></span>
              </p>
            )}
            <fieldset disabled={busy || job.status !== "pending_review"} className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <legend className="mb-1 font-bold">{t("mapping")}</legend>
                {job.status !== "pending_review" && (
                  <span className="rounded bg-surface-muted px-3 py-1 text-xs font-semibold text-text-muted">
                    {isAr ? "للقراءة فقط (معتمد)" : "Read-only (committed)"}
                  </span>
                )}
              </div>
              {job.status === "pending_review" && ((mapping.name === undefined || mapping.name < 0) ||
                (mapping.phone === undefined || mapping.phone < 0) ||
                (mapping.amount === undefined || mapping.amount < 0)) && (
                <div className="rounded-xl border border-status-due-fg/40 bg-status-due-bg p-3 text-xs font-bold text-status-due-fg dark:text-status-due-fg">
                  {isAr
                    ? "حدّد أعمدة الاسم والهاتف والمبلغ للمتابعة."
                    : "Name, phone, and amount columns are required to continue."}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {FIELDS.map((f) => (
                  <label key={f} className="flex min-w-0 flex-col gap-1.5 text-sm font-semibold"><span>{t(`fields.${f}`)}</span>
                    <select data-testid={`import-map-${f}`} className={inputCls} value={mapping[f] ?? -1}
                      disabled={busy || job.status !== "pending_review"}
                      onChange={(e) => setMapping((m) => ({ ...m, [f]: Number(e.target.value) }))}>
                      <option value={-1}>{t("fields.none")}</option>
                      {Array.from({ length: columns }, (_, i) => {
                        const lbl = job.headerLabels?.[i];
                        const text = lbl ? `${i + 1} - ${lbl}` : `${i + 1}`;
                        return <option key={i} value={i}>{text}</option>;
                      })}
                    </select></label>
                ))}
              </div>
              {job.status === "pending_review" && (
                <div>
                  <button data-testid="import-remap" onClick={() => void onRemap()} disabled={busy} className={btnGhost}>{t("mapping")}</button>
                </div>
              )}
            </fieldset>

            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="sticky top-0">
                  <tr className="bg-surface-muted text-start">
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">{t("row")}</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">{t("fields.name")}</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">{t("fields.phone")}</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">{t("fields.amount")}</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">{t("errors")}</th>
                  </tr>
                </thead>
                <tbody>
                  {job.rows.slice(0, 100).map((r) => (
                    <tr key={r.rowNumber} data-testid="import-row" data-status={r.status} className="border-t border-border">
                      <td className="px-3 py-2 tabular-nums" dir="ltr">{r.rowNumber}</td>
                      <td className="px-3 py-2 font-semibold">{r.data?.name ?? "—"}</td>
                      <td className="px-3 py-2 tabular-nums" dir="ltr">{r.data?.phoneE164 ?? "—"}</td>
                      <td className="tnum tabular-nums px-3 py-2 font-semibold" dir="ltr">{r.data ? formatAmountOnly(BigInt(r.data.amountMinor)) : "—"}</td>
                      <td className="px-3 py-2">
                        <span className="me-2"><StatusPill status={r.status === "valid" ? "paid" : r.status === "duplicate" ? "disputed" : "open"} label={r.status} /></span>
                        {r.errors.length > 0 ? r.errors.map((e) => `${e.field}: ${e.reason}`).join("; ") : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {job.status === "pending_review" ? (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button
                  data-testid="import-commit"
                  onClick={() => void onCommit()}
                  disabled={busy}
                  className={`${btnPrimary} flex items-center gap-2`}
                >
                  <CheckCircle size={18} />
                  <span>{t("commit")}</span>
                </button>
                <button
                  type="button"
                  data-testid="import-discard"
                  onClick={() => void onDelete(job.id)}
                  disabled={busy}
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "text-text-muted hover:border-danger hover:text-danger")}
                >
                  <Trash size={16} strokeWidth={2.5} />
                  <span>{t("discard")}</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 pt-2">
                <span className="text-xs font-semibold text-text-muted">
                  {job.status === "committed" ? t("statusCommitted") : t("statusUndone")}
                </span>
                {job.status === "committed" && (
                  <button
                    data-testid="import-undo"
                    onClick={() => void onUndo(job.id)}
                    disabled={busy}
                    className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                  >
                    <ArrowCounterClockwise size={16} strokeWidth={2.5} />
                    <span>{t("undo")}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </Panel>
      )}

      <div className="flex flex-col gap-3">
        <h2 className="text-lg font-extrabold">{t("jobs")}</h2>
        {loading ? (
          <LoadingState isAr={isAr} />
        ) : jobs.length === 0 && !loadError ? (
          <div className="panel-shadow flex flex-col items-center justify-center gap-2 rounded-xl border border-border bg-surface p-8 text-center">
            <FileText size={32} className="text-text-subtle" />
            <p className="font-bold text-text">{isAr ? "لا توجد عمليات استيراد سابقة" : "No previous import jobs"}</p>
            <p className="max-w-md text-xs leading-relaxed text-text-muted">
              {isAr
                ? "عند رفع أي ملف إكسل أو CSV، ستظهر هنا سجلات المعالجة وحالة الفواتير المستوردة وإمكانية التراجع عنها."
                : "When you upload an Excel or CSV file, processing history and rollback options will appear here."}
            </p>
          </div>
        ) : jobs.length === 0 ? null : (
          <div className="panel-shadow overflow-hidden rounded-xl border border-border bg-surface">
            <ul className="flex flex-col divide-y divide-border">
              {jobs.map((j) => {
                const isSelected = jobId === j.id;
                const isPendingReview = j.status === "pending_review";
                const isCommitted = j.status === "committed";
                const isUndone = j.status === "undone";

                return (
                  <li
                    key={j.id}
                    data-testid="import-job"
                    className={`flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5 transition-colors ${
                      isSelected ? "bg-primary/5 border-s-4 border-s-primary" : "hover:bg-surface-muted/40"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-status-paid-bg text-status-paid-fg dark:text-status-paid-fg">
                        <FileCsv size={22} aria-hidden />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-bold text-text">{j.fileName}</p>
                          {isSelected && (
                            <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
                              {t("currentlyReviewing")}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 pt-0.5 text-xs text-text-muted">
                          <span className="sr-only">{j.status}</span>
                          {isPendingReview && (
                            <span className="inline-flex items-center rounded bg-status-due-bg px-2.5 py-0.5 text-xs font-bold text-status-due-fg dark:text-status-due-fg">
                              {t("statusPending")}
                            </span>
                          )}
                          {isCommitted && (
                            <span className="inline-flex items-center rounded bg-status-paid-bg px-2.5 py-0.5 text-xs font-bold text-status-paid-fg dark:text-status-paid-fg">
                              {t("statusCommitted")}
                            </span>
                          )}
                          {isUndone && (
                            <span className="inline-flex items-center rounded bg-surface-muted px-2.5 py-0.5 text-xs font-bold text-text-muted">
                              {t("statusUndone")}
                            </span>
                          )}
                          {j.stats && (
                            <span className="tnum tabular-nums" dir="ltr">
                              ({j.stats.valid ?? 0}/{j.stats.total ?? 0})
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 ms-auto">
                      {isPendingReview ? (
                        <>
                          <button
                            type="button"
                            data-testid="import-review-btn"
                            onClick={() => {
                              setJobId(j.id);
                              void loadJob(j.id);
                            }}
                            disabled={busy}
                            className={cn(buttonVariants({ variant: "default", size: "sm" }))}
                          >
                            <Eye size={15} strokeWidth={2.5} />
                            <span>{t("review")}</span>
                          </button>
                          <button
                            type="button"
                            data-testid="import-delete-btn"
                            onClick={() => void onDelete(j.id)}
                            disabled={busy}
                            title={t("deleteDraft")}
                            aria-label={t("deleteDraft")}
                            className={cn(buttonVariants({ variant: "outline", size: "icon" }), "size-9 text-text-muted hover:border-danger hover:text-danger")}
                          >
                            <Trash size={16} strokeWidth={2.5} />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            data-testid="import-view-btn"
                            onClick={() => {
                              setJobId(j.id);
                              void loadJob(j.id);
                            }}
                            disabled={busy}
                            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                          >
                            <Eye size={15} strokeWidth={2.5} />
                            <span>{t("viewDetails")}</span>
                          </button>
                          {isCommitted && (
                            <button
                              type="button"
                              data-testid="import-undo"
                              onClick={() => void onUndo(j.id)}
                              disabled={busy}
                              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "text-text-muted hover:border-danger hover:text-danger")}
                            >
                              <ArrowCounterClockwise size={15} strokeWidth={2.5} />
                              <span>{t("undo")}</span>
                            </button>
                          )}
                          {isUndone && (
                            <button
                              type="button"
                              onClick={() => void onDelete(j.id)}
                              disabled={busy}
                              title={t("deleteDraft")}
                              aria-label={t("deleteDraft")}
                              className={cn(buttonVariants({ variant: "outline", size: "icon" }), "size-9 text-text-muted hover:border-danger hover:text-danger")}
                            >
                              <Trash size={16} strokeWidth={2.5} />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
