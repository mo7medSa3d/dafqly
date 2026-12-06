"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations, useLocale } from "next-intl";
import { ArrowLeft, CheckCircle, SpinnerGap } from "@/components/ui/solid-icons";
import { trpc } from "@/lib/trpc-client";
import { BrandLockup } from "./BrandMark";
import { ThemeToggle } from "./ThemeToggle";
import { LocaleToggle } from "./LocaleToggle";
import { btnGhost, btnPrimary, inputCls, labelCls } from "./ui";
import { OnboardingIllustration } from "./illustrations";

/** Tenant onboarding wizard (BUILD_PLAN F0): business → schedule policy → tone + consent. */
export function OnboardingWizard({ initialPlan }: { initialPlan?: string } = {}) {
  const t = useTranslations("onboarding");
  const tc = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [businessNameAr, setBusinessNameAr] = useState("");
  const [businessNameEn, setBusinessNameEn] = useState("");
  const [currency, setCurrency] = useState<"EGP" | "SAR" | "USD" | "AED" | "EUR" | "KWD" | "JPY">("EGP");
  const [currencyTouched, setCurrencyTouched] = useState(false);
  const [timezone, setTimezone] = useState("Africa/Cairo");

  const defaultCurrencyForTimezone = (tz: string): "EGP" | "SAR" | "USD" | "AED" | "EUR" | "KWD" | "JPY" => {
    if (tz === "Asia/Riyadh") return "SAR";
    if (tz === "Asia/Dubai") return "AED";
    if (tz === "Asia/Kuwait") return "KWD";
    if (tz === "Asia/Tokyo") return "JPY";
    if (tz.startsWith("Europe/Paris") || tz.startsWith("Europe/Berlin")) return "EUR";
    if (tz.startsWith("America/")) return "USD";
    return "EGP";
  };
  const [quietStart, setQuietStart] = useState("21:00");
  const [quietEnd, setQuietEnd] = useState("09:00");
  const [fridayMorningSkip, setFridayMorningSkip] = useState(false);
  const [defaultTermsDays, setDefaultTermsDays] = useState(14);

  useEffect(() => {
    try {
      const detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (detectedTz) {
        setTimezone(detectedTz);
        setCurrency(defaultCurrencyForTimezone(detectedTz));
      }
    } catch { /* fallback to UTC */ }
    try {
      const cardRaw = window.localStorage.getItem("dafqly:workspace-card");
      if (cardRaw) {
        const card = JSON.parse(cardRaw) as { businessName?: string };
        if (card.businessName) {
          setBusinessNameAr((prev) => prev || card.businessName || "");
          if (/^[A-Za-z0-9\s.,&-]+$/.test(card.businessName)) {
            setBusinessNameEn((prev) => prev || card.businessName || "");
          }
        }
      }
      const policyRaw = window.localStorage.getItem("dafqly:cycle-policy");
      if (policyRaw) {
        const policy = JSON.parse(policyRaw) as { defaultTermsDays?: number };
        if (typeof policy.defaultTermsDays === "number" && policy.defaultTermsDays >= 0 && policy.defaultTermsDays <= 120) {
          setDefaultTermsDays(policy.defaultTermsDays);
        }
      }
    } catch (err) { console.warn("[OnboardingWizard] saved cycle policy unreadable, using defaults", err); }
  }, []);
  const [tone, setTone] = useState<"polite" | "firm">("polite");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onCreate() {
    if (busy) return;
    if (!consent) { setError(t("consentRequired")); return; }
    setBusy(true);
    setError(null);
    try {
      const created = await trpc.tenant.create.mutate({
        businessNameAr: businessNameAr.trim(),
        businessNameEn: businessNameEn.trim() || undefined,
        currency,
        timezone, quietStart, quietEnd, fridayMorningSkip, defaultTermsDays, tone,
        consent: true,
      });
      if (created?.tenantId) {
        document.cookie = `tahseel_tenant=${encodeURIComponent(created.tenantId)}; path=/; max-age=31536000; samesite=lax`;
      }
      router.push(initialPlan ? `/${locale}/billing?plan=${encodeURIComponent(initialPlan)}` : `/${locale}/dashboard`);
      router.refresh();
    } catch {
      setBusy(false);
      setError(t("failed"));
    }
  }

  const steps = [t("stepBusiness"), t("stepSchedule"), t("stepTone")];
  const backBtn = `${btnGhost} min-h-11 min-w-11 px-3`;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-6 p-4 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <BrandLockup size="md" locale={locale} />
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <LocaleToggle currentLocale={locale} />
        </div>
      </div>
      <div className="flex flex-col items-center gap-2 text-center sm:flex-row sm:text-start"><OnboardingIllustration size={150} /><div><h1 className="text-xl font-extrabold">{t("title")}</h1><p className="mt-1 text-sm text-text-muted">{locale === "ar" ? "جهّز مساحة عملك لإدارة الفواتير والتحصيل والمتابعة." : "Set up your workspace for invoices, collections and follow-ups."}</p></div></div>

      {/* Stepper: numbered/filled nodes joined by a progress track */}
      <ol className="flex items-center gap-2" aria-label={locale === "ar" ? "خطوات الإعداد" : "Setup steps"}>
        {steps.map((label, i) => {
          const done = i < step;
          const current = i === step;
          return (
            <li key={label} aria-current={current ? "step" : undefined} className="flex flex-1 items-center gap-2 last:flex-none">
              <span className={`flex size-8 shrink-0 items-center justify-center rounded text-sm font-extrabold ${done || current ? "bg-primary text-primary-fg" : "bg-surface-muted text-text-muted"}`}>
                {done ? <CheckCircle size={17} aria-hidden /> : <span className="tnum tabular-nums" dir="ltr">{i + 1}</span>}
              </span>
              <span className={`hidden text-sm sm:block ${current ? "font-bold" : done ? "font-semibold" : "text-text-muted"}`}>{label}</span>
              {i < steps.length - 1 && <span className={`mx-1 h-0.5 flex-1 rounded ${done ? "bg-status-paid-fg" : "bg-border"}`} aria-hidden />}
            </li>
          );
        })}
      </ol>

      <section className="panel-shadow rounded-xl border border-border bg-surface p-5 sm:p-7">
        {step === 0 && (
          <div className="flex flex-col gap-4">
            <label className={labelCls}><span>{t("businessNameAr")}</span>
              <input data-testid="ob-name-ar" autoComplete="organization" className={inputCls} maxLength={120} value={businessNameAr} onChange={(e) => setBusinessNameAr(e.target.value)} required /></label>
            <label className={labelCls}><span>{t("businessNameEn")}</span>
              <input data-testid="ob-name-en" autoComplete="organization" className={`${inputCls} text-start`} dir="ltr" maxLength={120} value={businessNameEn} onChange={(e) => setBusinessNameEn(e.target.value)} /></label>
            <label className={labelCls}><span>{locale === "ar" ? "العملة الافتراضية" : "Default currency"}</span>
              <select
                data-testid="ob-currency"
                className={inputCls}
                value={currency}
                onChange={(e) => {
                  setCurrencyTouched(true);
                  setCurrency(e.target.value as "EGP" | "SAR" | "USD" | "AED" | "EUR" | "KWD" | "JPY");
                }}
              >
                <option value="EGP">{locale === "ar" ? "جنيه مصري (EGP)" : "Egyptian Pound (EGP)"}</option>
                <option value="SAR">{locale === "ar" ? "ريال سعودي (SAR)" : "Saudi Riyal (SAR)"}</option>
                <option value="AED">{locale === "ar" ? "درهم إماراتي (AED)" : "UAE Dirham (AED)"}</option>
                <option value="KWD">{locale === "ar" ? "دينار كويتي (KWD)" : "Kuwaiti Dinar (KWD)"}</option>
                <option value="USD">{locale === "ar" ? "دولار أمريكي (USD)" : "US Dollar (USD)"}</option>
                <option value="EUR">{locale === "ar" ? "يورو (EUR)" : "Euro (EUR)"}</option>
                <option value="JPY">{locale === "ar" ? "ين ياباني (JPY)" : "Japanese Yen (JPY)"}</option>
              </select>
            </label>
            <label className={labelCls}><span>{t("timezone")}</span>
              <select
                data-testid="ob-timezone"
                className={inputCls}
                value={timezone}
                onChange={(e) => {
                  const nextTz = e.target.value;
                  setTimezone(nextTz);
                  if (!currencyTouched) setCurrency(defaultCurrencyForTimezone(nextTz));
                }}
              >
                {![
                  "Africa/Cairo", "Africa/Casablanca", "Africa/Johannesburg",
                  "Europe/London", "Europe/Paris", "Europe/Berlin", "Europe/Istanbul",
                  "Asia/Riyadh", "Asia/Dubai", "Asia/Kuwait", "Asia/Amman",
                  "Asia/Karachi", "Asia/Kolkata", "Asia/Singapore", "Asia/Tokyo",
                  "Australia/Sydney", "America/New_York", "America/Chicago",
                  "America/Los_Angeles", "UTC",
                ].includes(timezone) && <option value={timezone}>{timezone}</option>}
                <option value="Africa/Cairo">القاهرة — Africa/Cairo</option>
                <option value="Africa/Casablanca">الدار البيضاء — Africa/Casablanca</option>
                <option value="Africa/Johannesburg">جوهانسبرغ — Africa/Johannesburg</option>
                <option value="Europe/London">London — Europe/London</option>
                <option value="Europe/Paris">Paris — Europe/Paris</option>
                <option value="Europe/Berlin">Berlin — Europe/Berlin</option>
                <option value="Europe/Istanbul">Istanbul — Europe/Istanbul</option>
                <option value="Asia/Riyadh">الرياض — Asia/Riyadh</option>
                <option value="Asia/Dubai">دبي — Asia/Dubai</option>
                <option value="Asia/Kuwait">الكويت — Asia/Kuwait</option>
                <option value="Asia/Amman">عمّان — Asia/Amman</option>
                <option value="Asia/Karachi">Karachi — Asia/Karachi</option>
                <option value="Asia/Kolkata">Kolkata — Asia/Kolkata</option>
                <option value="Asia/Singapore">Singapore — Asia/Singapore</option>
                <option value="Asia/Tokyo">Tokyo — Asia/Tokyo</option>
                <option value="Australia/Sydney">Sydney — Australia/Sydney</option>
                <option value="America/New_York">New York — America/New_York</option>
                <option value="America/Chicago">Chicago — America/Chicago</option>
                <option value="America/Los_Angeles">Los Angeles — America/Los_Angeles</option>
                <option value="UTC">UTC</option>
              </select></label>
            <div>
              <button type="button" data-testid="ob-next" className={`${btnPrimary} min-h-11 w-full sm:w-auto`} disabled={businessNameAr.trim().length < 2} onClick={() => setStep(1)}>{tc("continue")}</button>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={labelCls}><span>{t("quietStart")}</span>
                <input data-testid="ob-quiet-start" className={`${inputCls} tabular-nums text-start`} type="time" dir="ltr" value={quietStart} onChange={(e) => setQuietStart(e.target.value)} /></label>
              <label className={labelCls}><span>{t("quietEnd")}</span>
                <input data-testid="ob-quiet-end" className={`${inputCls} tabular-nums text-start`} type="time" dir="ltr" value={quietEnd} onChange={(e) => setQuietEnd(e.target.value)} /></label>
            </div>
            <label className="flex min-h-touch items-center gap-2.5">
              <input data-testid="ob-friday" type="checkbox" className="size-[18px] accent-primary" checked={fridayMorningSkip} onChange={(e) => setFridayMorningSkip(e.target.checked)} />
              <span className="font-semibold">{t("fridaySkip")}</span></label>
            <label className={labelCls}><span>{t("defaultTermsDays")}</span>
              <input
                data-testid="ob-terms"
                className={`${inputCls} tabular-nums text-start`}
                type="number"
                dir="ltr"
                min={0}
                max={120}
                value={defaultTermsDays}
                onChange={(e) => setDefaultTermsDays(Math.max(0, Math.min(120, Math.trunc(Number(e.target.value) || 0))))}
              />
            </label>
            <div className="flex gap-2">
              <button type="button" className={backBtn} onClick={() => setStep(0)} aria-label={tc("back")}>
                <ArrowLeft size={18} aria-hidden className="rtl:-scale-x-100" />
              </button>
              <button
                type="button"
                data-testid="ob-next"
                className={`${btnPrimary} min-h-11 flex-1`}
                disabled={!/^\d{2}:\d{2}$/.test(quietStart) || !/^\d{2}:\d{2}$/.test(quietEnd)}
                onClick={() => setStep(2)}
              >
                {t("stepTone")}
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="flex flex-col gap-4">
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 font-bold">{t("tone")}</legend>
              {([
                { value: "polite" as const, label: t("tonePolite") },
                { value: "firm" as const, label: t("toneFirm") },
              ]).map((o) => (
                <label key={o.value} className={`flex min-h-touch cursor-pointer items-center gap-2.5 rounded-lg border px-4 py-2.5 font-semibold transition-colors ${tone === o.value ? "border-primary bg-muted text-foreground" : "border-border hover:border-border-strong"}`}>
                  <input type="radio" name="tone" className="size-[18px] accent-primary" checked={tone === o.value} onChange={() => setTone(o.value)} />
                  <span>{o.label}</span>
                </label>
              ))}
            </fieldset>
            <label className="flex items-start gap-2.5 rounded-lg bg-surface-muted/60 px-4 py-3">
              <input data-testid="ob-consent" type="checkbox" className="mt-1 size-[18px] shrink-0 accent-primary" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span className="text-sm">{t("consent")}</span></label>
            {error && <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm font-semibold text-danger">{error}</p>}
            <div className="flex gap-2">
              <button type="button" className={backBtn} disabled={busy} onClick={() => setStep(1)} aria-label={tc("back")}>
                <ArrowLeft size={18} aria-hidden className="rtl:-scale-x-100" />
              </button>
              <button type="button" data-testid="ob-create" disabled={busy} aria-busy={busy} onClick={onCreate} className={`${btnPrimary} min-h-11 flex-1`}>
                {busy && <SpinnerGap size={18} className="animate-spin" aria-hidden />}
                {t("createCta")}
              </button>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
