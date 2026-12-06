"use client";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations, useLocale } from "next-intl";
import { CheckCircle, Eye, EyeSlash, LockKey, SpinnerGap } from "@/components/ui/solid-icons";
import { BRAND } from "@tahseel/brand/brand";
import { signIn, signUp } from "@/lib/auth-client";
import { BrandLockup } from "./BrandMark";
import { ThemeToggle } from "./ThemeToggle";
import { LocaleToggle } from "./LocaleToggle";
import { SecurityNotice, btnPrimary, inputCls, labelCls } from "./ui";
import { SecurityLockBadge } from "./illustrations";

// Public demo account (synthetic data only — see packages/db seed-rich).
// Shown on the login page so visitors can enter the demo without signing up.
const DEMO_EMAIL = process.env.NEXT_PUBLIC_DEMO_EMAIL ?? "demo@dafqly.app";
const DEMO_PASSWORD = process.env.NEXT_PUBLIC_DEMO_PASSWORD ?? "demo1234";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const t = useTranslations("auth");
  const locale = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialBiz = searchParams.get("business") ?? "";
  const initialEmail = searchParams.get("email") ?? "";
  const selectedPlan = searchParams.get("plan") ?? "";
  const verifyRequired = searchParams.get("verify") === "1";
  const [name, setName] = useState(initialBiz);
  const [email, setEmail] = useState(initialEmail);

  useEffect(() => {
    if (initialBiz || initialEmail) return;
    try {
      const raw = window.localStorage.getItem("dafqly:workspace-card");
      if (!raw) return;
      const parsed = JSON.parse(raw) as { businessName?: string; email?: string };
      if (parsed.businessName) setName((prev) => prev || parsed.businessName || "");
      if (parsed.email) setEmail((prev) => prev || parsed.email || "");
    } catch (err) { console.warn("[AuthForm] saved workspace card unreadable, ignoring it", err); }
  }, [initialBiz, initialEmail]);
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const ar = locale === "ar";
  const strength = Math.min(4, (password.length >= 8 ? 1 : 0) + (password.length >= 12 ? 1 : 0) + (/[A-Za-z]/.test(password) && /\d/.test(password) ? 1 : 0) + (/[^A-Za-z0-9]/.test(password) ? 1 : 0));
  const strengthLabel = [ar ? "ضعيفة جداً" : "Very weak", ar ? "ضعيفة" : "Weak", ar ? "مقبولة" : "Fair", ar ? "جيدة" : "Good", ar ? "قوية" : "Strong"][strength];

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const trimmedEmail = email.trim();
    const trimmedName = name.trim();
    if (mode === "signup" && trimmedName.length < 2) {
      setError(ar ? "يرجى إدخال الاسم الكامل (حرفان على الأقل)." : "Please enter your name (at least 2 characters).");
      setShake((n) => n + 1);
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError(ar ? "يرجى إدخال بريد إلكتروني صحيح." : "Please enter a valid email address.");
      setShake((n) => n + 1);
      return;
    }
    if (password.length < 8) {
      setError(ar ? "كلمة المرور يجب أن تكون 8 أحرف على الأقل." : "Password must be at least 8 characters.");
      setShake((n) => n + 1);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = mode === "signup"
        ? await signUp.email({ name: name.trim(), email: email.trim(), password })
        : await signIn.email({ email: email.trim(), password });
      if (result.error) {
        const errCode = (result.error as { code?: string; status?: number; message?: string })?.code ?? "";
        const errMsg = (result.error as { message?: string })?.message ?? "";
        if (errCode === "EMAIL_NOT_VERIFIED" || /verify|verif/i.test(errMsg)) {
          setError(ar ? "يرجى تأكيد بريدك الإلكتروني أولاً عبر رابط التحقق المرسل إليك." : "Please verify your email address first using the link sent to your inbox.");
        } else {
          setError(t("failed"));
        }
        setShake((n) => n + 1);
        return;
      }
      const target = mode === "signup"
        ? `/${locale}/onboarding${selectedPlan ? `?plan=${encodeURIComponent(selectedPlan)}` : ""}`
        : `/${locale}/dashboard`;
      router.push(target);
      router.refresh();
    } catch {
      setError(t("failed"));
      setShake((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  async function onDemoLogin() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await signIn.email({ email: DEMO_EMAIL, password: DEMO_PASSWORD });
      if (result.error) {
        setError(t("failed"));
        setShake((n) => n + 1);
        return;
      }
      router.push(`/${locale}/dashboard`);
      router.refresh();
    } catch {
      setError(t("failed"));
      setShake((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  const perks = [
    { t: ar ? "جدولة تذكيرات سداد ذكية ومؤتمتة" : "Smart automated payment reminders" },
    { t: ar ? "مساعد ذكي على بياناتك الحقيقية" : "A copilot on your real data" },
    { t: ar ? "موافقتك قبل أي إجراء مهم" : "Your approval before any action" },
  ];

  return (
    <main className="relative grid min-h-dvh bg-background text-foreground lg:grid-cols-[1.05fr_1fr]">
      <div className="fixed top-4 end-4 z-30 flex items-center gap-2 sm:top-6 sm:end-6">
        <ThemeToggle />
        <LocaleToggle currentLocale={locale} className="rounded-full" />
      </div>

      <aside className="relative hidden flex-col justify-between overflow-hidden border-e border-border bg-primary p-12 text-primary-foreground lg:flex">
        <div className="relative">
          <Link href={`/${locale}`} aria-label={ar ? "العودة للرئيسية" : "Back to home"}>
            <BrandLockup size="md" onDark showTagline locale={locale} />
          </Link>
        </div>

        <div className="relative flex flex-col gap-8">
          <div className="flex flex-col gap-3">
            <h2 className="text-4xl font-semibold leading-tight text-balance">{ar ? BRAND.taglineAr : BRAND.tagline}</h2>
            <p className="max-w-md leading-8 opacity-80">{ar ? "إدارة ذكية للمستحقات وتدفق نقدي أسرع." : BRAND.supportingLine}</p>
          </div>
          <ul className="flex flex-col gap-3">
            {perks.map((p, i) => (
              <li key={p.t} className="ai-step flex items-center gap-3 text-sm font-medium" style={{ ["--i" as string]: i }}>
                <CheckCircle size={20} className="text-[var(--chart-1)]" aria-hidden />{p.t}
              </li>
            ))}
          </ul>
          <div className="float-slow relative w-full max-w-sm rounded-2xl border border-current/20 bg-current/5 p-5 backdrop-blur-md" aria-hidden>
            <div className="flex items-center gap-3">
              <SecurityLockBadge size={40} />
              <div>
                <p className="text-sm font-bold">{ar ? "دخول آمن لمساحة العمل" : "Secure workspace access"}</p>
                <p className="text-xs opacity-75">{ar ? "معزولة بصلاحيات المنشأة وقابلة للمراجعة" : "Tenant-isolated and auditable"}</p>
              </div>
            </div>
          </div>
        </div>
        <p className="relative font-mono text-xs opacity-70">{ar ? BRAND.descriptionAr : BRAND.descriptionEn}</p>
      </aside>

      <div className="flex items-center justify-center p-6 sm:p-10">
        <div key={mode} className="ai-rise flex w-full max-w-md flex-col gap-6">
          <div className="flex flex-col gap-4">
            <div className="lg:hidden"><BrandLockup size="md" locale={locale} /></div>
            <div className="relative grid w-full grid-cols-2 rounded-full border border-border bg-muted p-1 text-sm font-bold">
              <span
                aria-hidden
                className="absolute inset-y-1 w-[calc(50%-4px)] rounded-full bg-card shadow-xs transition-transform duration-500 [transition-timing-function:var(--ease-spring)]"
                style={{ insetInlineStart: 4, transform: `translateX(${mode === "login" ? "0%" : (ar ? "-100%" : "100%")})` }}
              />
              <Link href={`/${locale}/login`} aria-current={mode === "login" ? "page" : undefined} className={`relative z-10 flex min-h-11 items-center justify-center rounded-full ${mode === "login" ? "text-foreground" : "text-muted-foreground hover:text-foreground"}`}>{t("loginTitle")}</Link>
              <Link href={`/${locale}/signup`} aria-current={mode === "signup" ? "page" : undefined} className={`relative z-10 flex min-h-11 items-center justify-center rounded-full ${mode === "signup" ? "text-foreground" : "text-muted-foreground hover:text-foreground"}`}>{t("signupTitle")}</Link>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[32px] font-extrabold leading-tight">{mode === "signup" ? t("signupTitle") : t("loginTitle")}</h1>
              {mode === "signup" && selectedPlan && (
                <span className="inline-flex items-center rounded-full border border-border bg-muted px-3 py-1 text-xs font-bold text-foreground">
                  {ar ? `الباقة: ${selectedPlan}` : `Plan: ${selectedPlan}`}
                </span>
              )}
            </div>
            <p className="-mt-2 text-sm text-muted-foreground">{mode === "signup" ? (ar ? "ابدأ في دقيقة، من غير بطاقة." : "Get started in a minute.") : (ar ? "أهلاً بيك تاني، كمّل من حيث وقفت." : "Welcome back. Pick up where you left off.")}</p>
          </div>

          <form key={shake} onSubmit={onSubmit} noValidate className={`panel-shadow flex w-full flex-col gap-4 rounded-2xl border border-border bg-card p-6 sm:p-7 ${shake ? "shake" : ""}`}>
            {verifyRequired && !error && (
              <p role="status" className="rounded-lg border border-status-due-fg/25 bg-status-due-bg px-3.5 py-2.5 text-xs font-medium text-status-due-fg">
                {ar ? "يرجى تأكيد بريدك الإلكتروني أولاً عبر رابط التحقق المرسل إليك ثم تسجيل الدخول." : "Please verify your email via the link sent to your inbox, then sign in."}
              </p>
            )}
            {mode === "signup" && (
              <label className={labelCls}>
                <span>{t("name")}</span>
                <input data-testid="auth-name" autoComplete="name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required />
              </label>
            )}
            <label className={labelCls}>
              <span>{t("email")}</span>
              <input data-testid="auth-email" autoComplete="email" className={`${inputCls} text-start`} type="email" placeholder="name@example.com" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </label>
            <label className={labelCls}>
              <span>{t("password")}</span>
              <div className="relative block" dir="ltr">
                <input
                  data-testid="auth-password"
                  autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  className={`${inputCls} pe-12 ps-3.5 text-start`}
                  type={showPass ? "text" : "password"}
                  dir="ltr"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-pressed={showPass}
                  aria-label={ar ? (showPass ? "إخفاء كلمة المرور" : "إظهار كلمة المرور") : (showPass ? "Hide password" : "Show password")}
                  className={cn(buttonVariants({ variant: "ghost", size: "iconSm" }), "absolute end-2.5 top-1/2 size-9 -translate-y-1/2 text-muted-foreground hover:bg-accent hover:text-foreground")}
                >
                  {showPass ? <EyeSlash size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
                </button>
              </div>
              {mode === "signup" && password && (
                <div aria-live="polite" className="flex items-center gap-2 text-xs text-muted-foreground">
                  <div className="flex flex-1 gap-1" aria-hidden>
                    {[0, 1, 2, 3].map((i) => <span key={i} className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${i < strength ? (strength < 2 ? "bg-status-overdue-fg" : strength < 3 ? "bg-status-due-fg" : "bg-status-paid-fg") : "bg-muted"}`} />)}
                  </div>
                  <span>{strengthLabel}</span>
                </div>
              )}
            </label>
            {error && <p role="alert" className="ai-rise rounded-xl bg-danger-bg px-3.5 py-2.5 text-sm font-semibold text-danger">{error}</p>}
            <button data-testid="auth-submit" type="submit" disabled={busy} aria-busy={busy} className={`${btnPrimary} min-h-11 w-full rounded-full`}>
              {busy ? <SpinnerGap size={18} className="animate-spin" aria-hidden /> : <LockKey size={18} aria-hidden />}
              {mode === "signup" ? t("signupCta") : t("loginCta")}
            </button>
            {mode === "login" && (
              <div data-testid="demo-account-box" className="flex flex-col gap-2.5 rounded-xl border border-dashed border-border bg-muted/60 px-4 py-3.5">
                <p className="text-sm font-bold">{ar ? "عايز تتفرج على النظام؟ ادخل بحساب الديمو" : "Want to explore? Use the demo account"}</p>
                <div dir="ltr" className="flex flex-col gap-1 font-mono text-xs text-muted-foreground">
                  <span>{DEMO_EMAIL}</span>
                  <span>{DEMO_PASSWORD}</span>
                </div>
                <button type="button" data-testid="demo-login" onClick={onDemoLogin} disabled={busy} aria-busy={busy} className="min-h-10 rounded-full border border-border bg-card px-4 text-sm font-bold transition-colors hover:bg-accent disabled:opacity-60">
                  {ar ? "الدخول بحساب الديمو فورًا" : "Sign in with demo account"}
                </button>
                <p className="text-xs text-muted-foreground">{ar ? "بيانات وهمية لمعاينة النظام فقط — من غير إنشاء حساب." : "Synthetic data for previewing the system — no sign-up needed."}</p>
              </div>
            )}
          </form>

          <SecurityNotice compact body={ar ? "بيانات حسابك ومعاملاتك المالية مشفّرة ومحمية بالكامل." : "Your account and financial data are encrypted and protected."} />

          <Link className="text-center text-sm font-bold text-foreground underline-offset-4 hover:underline" href={`/${locale}/${mode === "signup" ? "login" : "signup"}`}>
            {mode === "signup" ? t("haveAccount") : t("noAccount")}
          </Link>
        </div>
      </div>
    </main>
  );
}
