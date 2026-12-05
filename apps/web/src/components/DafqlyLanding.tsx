"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import {
  LazyMotion,
  MotionConfig,
  domAnimation,
  m,
  AnimatePresence,
  useReducedMotion,
} from "motion/react";
import { ThemeToggle } from "./ThemeToggle";
import { LocaleToggle } from "./LocaleToggle";
import { BrandMark } from "./BrandMark";
import {
  ArrowLeft,
  ArrowRight,
  CaretDown,
  Check,
  List,
  LockKey,
  X,
  ShieldCheck,
  ChatCircleDots,
  Camera,
  CalendarCheck,
} from "@/components/ui/solid-icons";

interface CapabilityItem {
  icon: React.ComponentType<{ size?: number | string; className?: string }>;
  title: string;
  desc: string;
}

interface PlanItem {
  key: "trial" | "starter" | "growth";
  name: string;
  isFree: boolean;
  quota: string;
  featured?: boolean;
  features: string[];
}

interface FaqItem {
  q: string;
  a: string;
}

interface PreviewRow {
  customer: string;
  invoice: string;
  amount: string;
  stage: "reminder" | "receipt" | "cheque";
  status: string;
}

interface Copy {
  skipToContent: string;
  nav: {
    features: string;
    workflow: string;
    pricing: string;
    faq: string;
    login: string;
    start: string;
    menu: string;
    closeMenu: string;
    primaryLabel: string;
    mobileLabel: string;
  };
  hero: {
    title: string;
    sub: string;
    cta: string;
    proof: string;
  };
  preview: {
    tabs: { key: "all" | "reminder" | "receipt" | "cheque"; label: string }[];
    columns: { customer: string; invoice: string; amount: string; status: string };
    rows: PreviewRow[];
  };
  guarantees: {
    headline: string;
    items: { title: string; detail: string }[];
  };
  tagline: string;
  capabilities: {
    title: string;
    sub: string;
    items: CapabilityItem[];
  };
  workflow: {
    title: string;
    sub: string;
    steps: { title: string; desc: string }[];
  };
  pricing: {
    title: string;
    sub: string;
    freeLabel: string;
    freePeriod: string;
    tbdLabel: string;
    tbdHint: string;
    featured: string;
    ctaTrial: string;
    ctaWaitlist: string;
    plans: PlanItem[];
  };
  faq: {
    title: string;
    items: FaqItem[];
  };
  cta: {
    title: string;
    sub: string;
    placeholder: string;
    button: string;
    invalidEmail: string;
    guarantee: string;
  };
  footer: {
    tagline: string;
    privacy: string;
    terms: string;
  };
}

const COPY: Record<"ar" | "en", Copy> = {
  ar: {
    skipToContent: "تخطي إلى المحتوى الرئيسي",
    nav: {
      features: "المميزات",
      workflow: "كيف يعمل",
      pricing: "الباقات",
      faq: "الأسئلة",
      login: "دخول",
      start: "ابدأ مجاناً",
      menu: "فتح القائمة",
      closeMenu: "إغلاق القائمة",
      primaryLabel: "التنقل الرئيسي",
      mobileLabel: "قائمة الجوال",
    },
    hero: {
      title: "حصّل مستحقاتك\nفي موعدها بدقة.",
      sub: "تذكيرات واتساب برقم شركتك، مطابقة إيصالات التحويل، ومتابعة الشيكات المؤجلة في دفتر واحد معزول.",
      cta: "ابدأ تجربتك المجانية",
      proof: "تجربة مجانية لمدة 14 يوماً بدون بطاقة بنكية، وعزل بيانات إلزامي لكل شركة.",
    },
    preview: {
      tabs: [
        { key: "all", label: "كل العمليات" },
        { key: "reminder", label: "تذكيرات واتساب" },
        { key: "receipt", label: "إيصالات قيد المراجعة" },
        { key: "cheque", label: "شيكات مؤجلة" },
      ],
      columns: {
        customer: "العميل",
        invoice: "المرجع",
        amount: "القيمة",
        status: "الحالة",
      },
      rows: [
        { customer: "شركة النيل للتوريدات", invoice: "INV 2026 014", amount: "42,500.00 ج.م", stage: "reminder", status: "وعد بالسداد يوم الخميس" },
        { customer: "مؤسسة الأفق التجارية", invoice: "INV 2026 019", amount: "18,750.00 ج.م", stage: "receipt", status: "إيصال تحويل بانتظار تأكيدك" },
        { customer: "مجموعة الدلتا الصناعية", invoice: "CHQ 88412", amount: "65,000.00 ج.م", stage: "cheque", status: "يستحق الإيداع خلال 72 ساعة" },
      ],
    },
    guarantees: {
      headline: "مبني على معايير مالية وأمنية قابلة للتدقيق",
      items: [
        { title: "عزل كامل للبيانات", detail: "قواعد PostgreSQL Row Level Security إلزامية لكل شركة" },
        { title: "دقة محاسبية كاملة", detail: "حسابات بالوحدات الصغرى للعملات وفق معيار ISO 4217" },
        { title: "مراجعة بشرية إلزامية", detail: "الذكاء الاصطناعي لا يعتمد دفعة ولا يغير رصيداً دون موافقتك" },
        { title: "تحويل مباشر لحسابك", detail: "أموال عملائك تصل لحسابك البنكي مباشرة بدون وساطة" },
      ],
    },
    tagline: "كل فاتورة مفتوحة، كل شيك مؤجل، وكل إيصال تحويل في مكان واحد واضح، لتدير سيولتك بهدوء وبلا ملاحقة.",
    capabilities: {
      title: "كل ما تحتاجه لتنظيم التحصيل",
      sub: "أربع قدرات أساسية مترابطة داخل مساحة عمل واحدة.",
      items: [
        {
          icon: ChatCircleDots,
          title: "تذكيرات واتساب برقم شركتك",
          desc: "تكامل مباشر مع WhatsApp Cloud API وفق ساعات العمل الهادئة، مع تصنيف ذكي لردود العملاء لتأجيل التذكير عند الوعد بالسداد.",
        },
        {
          icon: Camera,
          title: "قراءة الإيصالات والدفاتر الورقية",
          desc: "ارفع صورة إيصال تحويل أو صفحة دفتر مديونيات ليقرأها النظام ويطابقها مع الفواتير المفتوحة مع كشف التكرار قبل اعتمادك.",
        },
        {
          icon: CalendarCheck,
          title: "متابعة الشيكات المؤجلة",
          desc: "تنبيهات قبل الاستحقاق بثلاثة أيام وفي يوم الاستحقاق، وعند الارتداد يعيد النظام فتح الفاتورة وينشئ مهمة متابعة فورية.",
        },
        {
          icon: ShieldCheck,
          title: "بوابة كشف حساب للعميل",
          desc: "رابط آمن يتيح لعميلك مراجعة فواتيره، رفع إيصال التحويل، تسجيل وعد بالسداد، أو فتح نزاع موثق في سجل واحد.",
        },
      ],
    },
    workflow: {
      title: "كيف تعمل دورة التحصيل",
      sub: "ثلاث خطوات واضحة من استيراد الفواتير حتى تأكيد السداد.",
      steps: [
        {
          title: "استورد دفتر فواتيرك",
          desc: "ارفع ملف Excel أو CSV أو صوّر دفتر مديونيات ورقي. النظام يطابق الأعمدة ويعرض معاينة قابلة للتعديل قبل الحفظ.",
        },
        {
          title: "جدول التذكيرات تلقائياً",
          desc: "يرسل النظام تذكيرات واتساب بقوالب معتمدة في الأوقات المناسبة، ويتوقف فوراً عند السداد أو فتح نزاع.",
        },
        {
          title: "اعتمد السداد وتابع التدفق",
          desc: "راجع الإيصالات الواردة والشيكات المستحقة بضغطة واحدة، وتابع مؤشرات التحصيل وتوقعات السيولة في لوحة التحكم.",
        },
      ],
    },
    pricing: {
      title: "ابدأ مجاناً وتوسّع حسب احتياجك",
      sub: "التجربة المجانية متاحة فوراً، والأسعار النهائية للباقات المدفوعة قيد الاعتماد.",
      freeLabel: "مجاناً",
      freePeriod: "لمدة 14 يوماً",
      tbdLabel: "السعر يُحدد قريباً",
      tbdHint: "الأسعار النهائية لم تُعتمد بعد",
      featured: "مناسب للنمو",
      ctaTrial: "ابدأ التجربة المجانية",
      ctaWaitlist: "ابدأ بالتجربة المجانية",
      plans: [
        {
          key: "trial",
          name: "التجريبية",
          isFree: true,
          quota: "100 رسالة واتساب",
          features: [
            "عملاء وفواتير غير محدودة",
            "بوابة كشف حساب إلكترونية للعملاء",
            "استيراد من Excel و CSV وقراءة الدفاتر",
            "مطابقة الإيصالات بمساعدة الذكاء الاصطناعي",
          ],
        },
        {
          key: "starter",
          name: "الأساسية",
          isFree: false,
          quota: "500 رسالة واتساب شهرياً",
          featured: true,
          features: [
            "كل مزايا الباقة التجريبية",
            "ربط رقم WhatsApp Cloud API الخاص بشركتك",
            "إدارة الشيكات المؤجلة وتنبيهات الاستحقاق",
            "تصدير تقارير CSV آمنة",
          ],
        },
        {
          key: "growth",
          name: "النمو",
          isFree: false,
          quota: "2,000 رسالة واتساب شهرياً",
          features: [
            "كل مزايا الباقة الأساسية",
            "صلاحيات متعددة للمالك والموظفين وسجل تدقيق كامل",
            "مساعد تحصيل ذكي على بياناتك الحقيقية",
            "توقعات تدفق نقدي ومؤشرات تحصيل متقدمة",
          ],
        },
      ],
    },
    faq: {
      title: "الأسئلة الشائعة",
      items: [
        {
          q: "هل تمر أموال العملاء عبر دفقلي؟",
          a: "لا. العملاء يحوّلون مباشرة إلى حسابك البنكي أو عبر بوابة الدفع الخاصة بك. دفقلي منصة إدارة ومتابعة تحصيل فقط بدون أي وساطة مالية.",
        },
        {
          q: "هل يمكنني استخدام رقم واتساب الخاص بشركتي؟",
          a: "نعم. ترتبط المنصة مباشرة مع WhatsApp Cloud API من Meta، فتُرسل التذكيرات باسم وهوية شركتك مع احترام ساعات الهدوء وعدم الإزعاج.",
        },
        {
          q: "هل يعتمد الذكاء الاصطناعي الإيصالات أو يغير الأرصدة تلقائياً؟",
          a: "لا. كل قراءة إيصال أو دفتر تنزل كمسودة أو مطالبة دفع بانتظار مراجعتك وموافقتك الصريحة قبل تعديل أي رصيد.",
        },
        {
          q: "كيف تضمن المنصة عزل وخصوصية بيانات شركتي؟",
          a: "كل استعلام يعمل داخل معاملات PostgreSQL محمية بقواعد Row Level Security الإلزامية، بحيث لا يمكن لأي شركة الوصول إلى صف واحد يخص شركة أخرى.",
        },
        {
          q: "ماذا يحدث عند ارتداد شيك مؤجل؟",
          a: "يعيد النظام فتح رصيد الفاتورة المرتبطة فوراً، ويرفع مؤشر المخاطر للعميل، وينشئ مهمة متابعة عاجلة لفريق التحصيل.",
        },
        {
          q: "هل يدعم النظام عملات متعددة؟",
          a: "نعم. يدعم النظام الجنيه المصري والريال السعودي والدرهم الإماراتي والدينار الكويتي والدولار واليورو والين بدقة الوحدات الصغرى لكل عملة دون خلط الأرصدة بين العملات.",
        },
      ],
    },
    cta: {
      title: "جاهز لتنظيم تحصيلاتك؟",
      sub: "أنشئ مساحة عملك في أقل من دقيقتين وابدأ بالتجربة المجانية.",
      placeholder: "بريدك الإلكتروني للعمل",
      button: "ابدأ مجاناً",
      invalidEmail: "يرجى إدخال بريد إلكتروني صحيح.",
      guarantee: "بدون بطاقة بنكية · تجربة مجانية لمدة 14 يوماً · إلغاء في أي وقت",
    },
    footer: {
      tagline: "دفقلي · منصة إدارة وتحصيل المستحقات للشركات",
      privacy: "سياسة الخصوصية",
      terms: "الشروط والأحكام",
    },
  },
  en: {
    skipToContent: "Skip to main content",
    nav: {
      features: "Features",
      workflow: "How it works",
      pricing: "Pricing",
      faq: "FAQ",
      login: "Sign in",
      start: "Start free",
      menu: "Open menu",
      closeMenu: "Close menu",
      primaryLabel: "Primary navigation",
      mobileLabel: "Mobile navigation",
    },
    hero: {
      title: "Collect every invoice\non schedule.",
      sub: "Send WhatsApp reminders from your business number, match transfer receipts, and track postdated cheques in one isolated ledger.",
      cta: "Start free trial",
      proof: "Free for 14 days with no credit card required and strict database isolation per company.",
    },
    preview: {
      tabs: [
        { key: "all", label: "All activity" },
        { key: "reminder", label: "WhatsApp reminders" },
        { key: "receipt", label: "Receipt claims" },
        { key: "cheque", label: "Postdated cheques" },
      ],
      columns: {
        customer: "Customer",
        invoice: "Reference",
        amount: "Amount",
        status: "Status",
      },
      rows: [
        { customer: "Nile Supply Co.", invoice: "INV 2026 014", amount: "EGP 42,500.00", stage: "reminder", status: "Promised payment Thursday" },
        { customer: "Horizon Trading LLC", invoice: "INV 2026 019", amount: "EGP 18,750.00", stage: "receipt", status: "Transfer receipt awaiting review" },
        { customer: "Delta Industrial Group", invoice: "CHQ 88412", amount: "EGP 65,000.00", stage: "cheque", status: "Matures within 72 hours" },
      ],
    },
    guarantees: {
      headline: "Built on verifiable accounting and security guarantees",
      items: [
        { title: "Mandatory tenant isolation", detail: "PostgreSQL Row Level Security enforced on every query" },
        { title: "Exact currency math", detail: "Integer minor units across ISO 4217 exponents" },
        { title: "Human approval first", detail: "AI never confirms payments or alters balances on its own" },
        { title: "Direct bank settlement", detail: "Customer transfers go straight to your bank account" },
      ],
    },
    tagline: "Every open invoice, every postdated cheque, and every transfer receipt in one clear ledger so your team collects calmly without chasing.",
    capabilities: {
      title: "Everything you need to collect reliably",
      sub: "Four connected workflows in one focused workspace.",
      items: [
        {
          icon: ChatCircleDots,
          title: "WhatsApp reminders from your number",
          desc: "Direct WhatsApp Cloud API integration with quiet hours enforcement and reply classification that pauses reminders when customers promise to pay.",
        },
        {
          icon: Camera,
          title: "Receipt and paper ledger reading",
          desc: "Upload a bank transfer receipt or photograph a paper ledger page. The system extracts rows, checks for duplicates, and queues them for your approval.",
        },
        {
          icon: CalendarCheck,
          title: "Postdated cheque tracking",
          desc: "Receive alerts three days before maturity and on the due date. If a cheque bounces, the linked invoice reopens and creates an urgent follow up task.",
        },
        {
          icon: ShieldCheck,
          title: "Customer statement portal",
          desc: "Share a secure link where customers review open invoices, upload transfer receipts, submit payment promises, or log disputes in one place.",
        },
      ],
    },
    workflow: {
      title: "How your collection cycle runs",
      sub: "Three clear steps from importing invoices to confirming cash.",
      steps: [
        {
          title: "Import your receivables",
          desc: "Upload an Excel or CSV file or snap a photo of a paper ledger. Review mapped columns and fix any row errors before committing.",
        },
        {
          title: "Schedule reminders automatically",
          desc: "Approved WhatsApp templates go out within your business hours and stop immediately when an invoice is paid or disputed.",
        },
        {
          title: "Confirm payments and forecast cash",
          desc: "Approve incoming transfer receipts, deposit maturing cheques, and track collection metrics from one live dashboard.",
        },
      ],
    },
    pricing: {
      title: "Start free and scale at your pace",
      sub: "The free trial is ready today. Paid tier pricing is being finalized.",
      freeLabel: "Free",
      freePeriod: "for 14 days",
      tbdLabel: "Pricing coming soon",
      tbdHint: "Final paid pricing has not been set yet",
      featured: "Built for teams",
      ctaTrial: "Start free trial",
      ctaWaitlist: "Start with free trial",
      plans: [
        {
          key: "trial",
          name: "Trial",
          isFree: true,
          quota: "100 WhatsApp messages",
          features: [
            "Unlimited customers and invoices",
            "Customer statement portal",
            "Excel, CSV, and paper ledger import",
            "AI assisted receipt verification",
          ],
        },
        {
          key: "starter",
          name: "Starter",
          isFree: false,
          quota: "500 messages per month",
          featured: true,
          features: [
            "Everything in Trial",
            "Your own WhatsApp Cloud API number",
            "Postdated cheque tracking and alerts",
            "Safe CSV ledger exports",
          ],
        },
        {
          key: "growth",
          name: "Growth",
          isFree: false,
          quota: "2,000 messages per month",
          features: [
            "Everything in Starter",
            "Owner and staff roles with full audit trail",
            "Collection copilot over your live ledger",
            "Cashflow forecasting and portfolio health",
          ],
        },
      ],
    },
    faq: {
      title: "Questions and answers",
      items: [
        {
          q: "Do customer payments pass through Dafqly?",
          a: "No. Customers transfer directly to your bank account or pay through your connected gateway. Dafqly manages receivables and reconciliation without holding funds.",
        },
        {
          q: "Can I send reminders from my own WhatsApp business number?",
          a: "Yes. Dafqly connects directly to Meta WhatsApp Cloud API so each company sends from its own verified number within configured quiet hours.",
        },
        {
          q: "Does AI confirm payments or change balances automatically?",
          a: "No. Extracted ledger rows and customer transfer receipts land as drafts or claims that require your explicit review before affecting any balance.",
        },
        {
          q: "How is my company data isolated from other accounts?",
          a: "Every database query executes inside PostgreSQL transactions protected by mandatory Row Level Security policies so no tenant can read or modify another tenant's rows.",
        },
        {
          q: "What happens when a postdated cheque bounces?",
          a: "The linked invoice reopens immediately, the customer risk flag updates, and an urgent collection task is generated for your team.",
        },
        {
          q: "Which currencies does the ledger support?",
          a: "Dafqly supports EGP, SAR, AED, KWD, USD, EUR, and JPY using exact ISO 4217 integer minor units without ever summing across different currencies.",
        },
      ],
    },
    cta: {
      title: "Ready to collect on schedule?",
      sub: "Create your workspace in under two minutes and begin your free trial.",
      placeholder: "Your work email",
      button: "Start free trial",
      invalidEmail: "Please enter a valid email address.",
      guarantee: "No credit card required · 14 day free trial · Cancel anytime",
    },
    footer: {
      tagline: "Dafqly · B2B Receivables and Collections Platform",
      privacy: "Privacy policy",
      terms: "Terms of service",
    },
  },
};

function TaglineReveal({ text, reducedMotion }: { text: string; reducedMotion: boolean }) {
  const words = React.useMemo(() => text.split(/\s+/).filter(Boolean), [text]);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [activeCount, setActiveCount] = React.useState(reducedMotion ? words.length : 0);

  React.useEffect(() => {
    if (reducedMotion) {
      setActiveCount(words.length);
      return;
    }
    const el = containerRef.current;
    if (!el) return;

    let rafId = 0;
    let isVisible = false;

    const update = () => {
      rafId = 0;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight || 800;
      const start = vh * 0.85;
      const end = vh * 0.25;
      const progress = Math.max(0, Math.min(1, (start - rect.top) / Math.max(1, start - end)));
      const next = Math.round(progress * words.length);
      setActiveCount((prev) => (next > prev ? next : prev));
    };

    const onScroll = () => {
      if (!isVisible || rafId) return;
      rafId = window.requestAnimationFrame(update);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        isVisible = Boolean(entries[0]?.isIntersecting);
        if (isVisible) update();
      },
      { threshold: 0.05 },
    );
    observer.observe(el);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [reducedMotion, words.length]);

  return (
    <section className="w-full py-20 sm:py-24">
      <div ref={containerRef} className="mx-auto w-full max-w-[680px] px-6 text-center">
        <p className="text-balance text-2xl font-semibold leading-snug tracking-tight sm:text-4xl sm:leading-tight">
          {words.map((word, idx) => {
            const active = reducedMotion || idx < activeCount;
            return (
              <span
                key={`${word}-${idx}`}
                className={`inline-block transition-[opacity,color] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  active ? "text-foreground opacity-100" : "text-foreground opacity-70"
                }`}
              >
                {word}
                {idx < words.length - 1 ? "\u00A0" : ""}
              </span>
            );
          })}
        </p>
      </div>
    </section>
  );
}

export function DafqlyLanding({ locale: propLocale }: { locale?: string }) {
  const router = useRouter();
  const intlLocale = useLocale();
  const locale =
    propLocale === "en" || propLocale === "ar"
      ? propLocale
      : intlLocale === "en"
        ? "en"
        : "ar";
  const isAr = locale === "ar";
  const c = COPY[locale];
  const Arrow = isAr ? ArrowLeft : ArrowRight;

  const shouldReduceMotion = Boolean(useReducedMotion());

  const [menuOpen, setMenuOpen] = React.useState(false);
  const [previewTab, setPreviewTab] = React.useState<"all" | "reminder" | "receipt" | "cheque">("all");
  const [openFaq, setOpenFaq] = React.useState<number | null>(0);
  const [email, setEmail] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const easeCurve: [number, number, number, number] = [0.22, 1, 0.36, 1];

  const visibleRows = React.useMemo(
    () => (previewTab === "all" ? c.preview.rows : c.preview.rows.filter((r) => r.stage === previewTab)),
    [c.preview.rows, previewTab],
  );

  React.useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError(c.cta.invalidEmail);
      return;
    }
    setError(null);
    router.push(`/${locale}/signup?email=${encodeURIComponent(trimmed)}`);
  }

  const btnPrimary =
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-foreground px-6 py-2 text-base font-semibold text-background transition-[background-color,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-foreground/90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
  const wrap = "mx-auto w-full max-w-[1200px] px-4 sm:px-8 lg:px-12";

  return (
    <LazyMotion features={domAnimation}>
      <MotionConfig reducedMotion="user">
        <div className="relative min-h-screen w-full bg-background text-foreground antialiased">
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-[100] focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-lg focus:border focus:border-border focus:bg-foreground focus:px-4 focus:py-2 text-sm font-semibold focus:text-background focus:outline-none focus:ring-2 focus:ring-ring"
          >
            {c.skipToContent}
          </a>

          <header className="sticky top-3 z-40 mx-auto w-full max-w-[1040px] px-4">
            <div className="flex h-14 items-center justify-between gap-4 rounded-2xl border border-border/80 bg-background/80 px-4 shadow-xs backdrop-blur-xl">
              <Link
                href={`/${locale}`}
                className="flex shrink-0 items-center gap-2 text-lg font-bold tracking-tight text-foreground"
              >
                <BrandMark size={24} />
                <span>{isAr ? "دفقلي" : "Dafqly"}</span>
              </Link>

              <nav aria-label={c.nav.primaryLabel} className="hidden items-center gap-6 text-sm font-medium text-muted-foreground md:flex">
                <a href="#features" className="transition-colors duration-300 hover:text-foreground">{c.nav.features}</a>
                <a href="#workflow" className="transition-colors duration-300 hover:text-foreground">{c.nav.workflow}</a>
                <a href="#pricing" className="transition-colors duration-300 hover:text-foreground">{c.nav.pricing}</a>
                <a href="#faq" className="transition-colors duration-300 hover:text-foreground">{c.nav.faq}</a>
              </nav>

              <div className="flex items-center gap-2">
                <ThemeToggle size="sm" />
                <LocaleToggle currentLocale={locale} compact />
                <Link
                  data-testid="landing-cta-login"
                  href={`/${locale}/login`}
                  className="hidden px-3 py-2 text-sm font-semibold text-muted-foreground transition-colors duration-300 hover:text-foreground sm:inline-flex"
                >
                  {c.nav.login}
                </Link>
                <Link
                  data-testid="landing-cta-signup"
                  href={`/${locale}/signup`}
                  className="inline-flex min-h-9 items-center rounded-full bg-foreground px-4 py-2 text-sm font-semibold text-background transition-[background-color,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-foreground/90 active:scale-[0.98]"
                >
                  {c.nav.start}
                </Link>
                <button
                  type="button"
                  aria-label={menuOpen ? c.nav.closeMenu : c.nav.menu}
                  aria-expanded={menuOpen}
                  aria-controls="mobile-nav"
                  onClick={() => setMenuOpen((v) => !v)}
                  className="inline-flex size-10 items-center justify-center rounded-xl border border-border text-foreground transition-colors duration-300 hover:bg-accent md:hidden"
                >
                  <span className={`inline-flex transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${menuOpen ? "rotate-90" : "rotate-0"}`}>
                    {menuOpen ? <X size={18} /> : <List size={18} />}
                  </span>
                </button>
              </div>
            </div>
          </header>

          <AnimatePresence>
            {menuOpen && (
              <m.nav
                id="mobile-nav"
                aria-label={c.nav.mobileLabel}
                initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -12 }}
                transition={{ duration: 0.35, ease: easeCurve }}
                className="fixed inset-0 z-50 flex flex-col justify-between bg-background/95 p-6 backdrop-blur-2xl md:hidden"
              >
                <div className="flex items-center justify-between">
                  <Link href={`/${locale}`} onClick={() => setMenuOpen(false)} className="flex items-center gap-2 text-lg font-bold">
                    <BrandMark size={24} />
                    <span>{isAr ? "دفقلي" : "Dafqly"}</span>
                  </Link>
                  <button
                    type="button"
                    aria-label={c.nav.closeMenu}
                    onClick={() => setMenuOpen(false)}
                    className="inline-flex size-10 items-center justify-center rounded-xl border border-border text-foreground"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="flex flex-col gap-4">
                  {[
                    { href: "#features", label: c.nav.features },
                    { href: "#workflow", label: c.nav.workflow },
                    { href: "#pricing", label: c.nav.pricing },
                    { href: "#faq", label: c.nav.faq },
                  ].map((item, idx) => (
                    <m.a
                      key={item.href}
                      href={item.href}
                      onClick={() => setMenuOpen(false)}
                      initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 24 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.4, delay: shouldReduceMotion ? 0 : idx * 0.06, ease: easeCurve }}
                      className="py-2 text-2xl font-semibold text-foreground"
                    >
                      {item.label}
                    </m.a>
                  ))}
                </div>

                <div className="flex flex-col gap-3 border-t border-border pt-6">
                  <Link
                    href={`/${locale}/signup`}
                    onClick={() => setMenuOpen(false)}
                    className={`${btnPrimary} w-full`}
                  >
                    {c.nav.start}
                  </Link>
                  <Link
                    href={`/${locale}/login`}
                    onClick={() => setMenuOpen(false)}
                    className="inline-flex min-h-11 w-full items-center justify-center rounded-full border border-border bg-card px-6 py-2 text-base font-semibold text-foreground"
                  >
                    {c.nav.login}
                  </Link>
                </div>
              </m.nav>
            )}
          </AnimatePresence>

          <main id="main-content" tabIndex={-1} className="w-full focus:outline-none">
            <section className="w-full pb-16 pt-16 sm:pb-24 sm:pt-24">
              <div className={`${wrap} flex flex-col items-center text-center`}>
                <m.h1
                  initial={shouldReduceMotion ? false : { opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.6, ease: easeCurve }}
                  className="max-w-[680px] whitespace-pre-line text-balance bg-gradient-to-r from-foreground to-muted-foreground bg-clip-text text-5xl font-semibold leading-none tracking-[-0.03em] text-transparent sm:text-6xl"
                >
                  {c.hero.title}
                </m.h1>

                <m.p
                  initial={shouldReduceMotion ? false : { opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.6, delay: 0.08, ease: easeCurve }}
                  className="mt-6 max-w-[680px] text-pretty text-base leading-relaxed text-muted-foreground sm:text-lg"
                >
                  {c.hero.sub}
                </m.p>

                <m.div
                  initial={shouldReduceMotion ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.6, delay: 0.14, ease: easeCurve }}
                  className="mt-8 flex flex-col items-center gap-3"
                >
                  <Link href={`/${locale}/signup`} className={btnPrimary}>
                    <span>{c.hero.cta}</span>
                    <Arrow size={16} aria-hidden />
                  </Link>
                  <p className="text-sm text-muted-foreground">{c.hero.proof}</p>
                </m.div>

                <m.div
                  initial={shouldReduceMotion ? false : { opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.7, delay: 0.2, ease: easeCurve }}
                  className="mt-12 w-full max-w-4xl rounded-2xl border border-border bg-card p-4 text-start shadow-xs sm:p-6"
                >
                  <div role="tablist" aria-label={c.nav.features} className="flex flex-wrap items-center gap-2 border-b border-border pb-4">
                    {c.preview.tabs.map((tab) => {
                      const active = previewTab === tab.key;
                      return (
                        <button
                          key={tab.key}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setPreviewTab(tab.key)}
                          className={`min-h-9 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors duration-300 ${
                            active
                              ? "bg-foreground text-background"
                              : "bg-muted text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-4 overflow-x-auto" role="region" aria-label={c.nav.features} tabIndex={0}>
                    <table className="w-full min-w-[520px] border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-border text-start text-xs font-medium text-muted-foreground">
                          <th className="bg-transparent py-2.5 pe-4 text-start">{c.preview.columns.customer}</th>
                          <th className="bg-transparent py-2.5 pe-4 text-start">{c.preview.columns.invoice}</th>
                          <th className="bg-transparent py-2.5 pe-4 text-start">{c.preview.columns.amount}</th>
                          <th className="bg-transparent py-2.5 text-start">{c.preview.columns.status}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {visibleRows.map((row) => (
                          <tr key={row.invoice}>
                            <td className="py-3 pe-4 font-medium text-foreground">{row.customer}</td>
                            <td className="py-3 pe-4 tabular-nums text-muted-foreground" dir="ltr">{row.invoice}</td>
                            <td className="py-3 pe-4 tabular-nums font-semibold text-foreground" dir="ltr">{row.amount}</td>
                            <td className="py-3 text-muted-foreground">{row.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </m.div>
              </div>
            </section>

            <section className="w-full border-y border-border/70 bg-muted/30">
              <div className={`${wrap} py-12 sm:py-16`}>
                <p className="text-center text-sm font-medium text-muted-foreground">
                  {c.guarantees.headline}
                </p>
                <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
                  {c.guarantees.items.map((item) => (
                    <div key={item.title} className="flex flex-col gap-1.5">
                      <h2 className="text-base font-semibold text-foreground">{item.title}</h2>
                      <p className="text-pretty text-sm text-muted-foreground">{item.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <TaglineReveal text={c.tagline} reducedMotion={shouldReduceMotion} />

            <section id="features" className="w-full py-16 sm:py-24">
              <div className={wrap}>
                <div className="max-w-xl">
                  <h2 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
                    {c.capabilities.title}
                  </h2>
                  <p className="mt-3 text-pretty text-base text-muted-foreground">
                    {c.capabilities.sub}
                  </p>
                </div>

                <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2">
                  {c.capabilities.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <article
                        key={item.title}
                        className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-6 sm:p-8"
                      >
                        <span className="inline-flex size-10 items-center justify-center rounded-lg bg-muted text-foreground">
                          <Icon size={20} />
                        </span>
                        <h3 className="text-lg font-semibold text-foreground">{item.title}</h3>
                        <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
                          {item.desc}
                        </p>
                      </article>
                    );
                  })}
                </div>
              </div>
            </section>

            <section id="workflow" className="w-full border-y border-border/70 bg-muted/30 py-16 sm:py-24">
              <div className={wrap}>
                <div className="mx-auto max-w-xl text-center">
                  <h2 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
                    {c.workflow.title}
                  </h2>
                  <p className="mt-3 text-pretty text-base text-muted-foreground">
                    {c.workflow.sub}
                  </p>
                </div>

                <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-3">
                  {c.workflow.steps.map((step, i) => (
                    <div key={step.title} className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-6">
                      <span
                        className="inline-flex size-8 items-center justify-center rounded-full bg-foreground text-sm font-semibold tabular-nums text-background"
                        aria-hidden
                      >
                        {i + 1}
                      </span>
                      <h3 className="text-base font-semibold text-foreground">{step.title}</h3>
                      <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
                        {step.desc}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section id="pricing" className="w-full py-16 sm:py-24">
              <div className={wrap}>
                <div className="mx-auto flex max-w-xl flex-col items-center text-center">
                  <h2 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
                    {c.pricing.title}
                  </h2>
                  <p className="mt-3 text-pretty text-base text-muted-foreground">
                    {c.pricing.sub}
                  </p>
                </div>

                <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-3">
                  {c.pricing.plans.map((p) => (
                    <div
                      key={p.key}
                      className={`flex flex-col justify-between rounded-2xl border p-6 sm:p-8 ${
                        p.featured
                          ? "border-foreground bg-foreground text-background"
                          : "border-border bg-card text-foreground"
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-lg font-semibold">{p.name}</h3>
                          {p.featured && (
                            <span className="text-xs font-semibold text-background/80">
                              {c.pricing.featured}
                            </span>
                          )}
                        </div>

                        <div className="mt-5">
                          {p.isFree ? (
                            <div className="flex items-baseline gap-2">
                              <span className="text-3xl font-semibold tracking-tight sm:text-4xl">
                                {c.pricing.freeLabel}
                              </span>
                              <span className="text-sm text-muted-foreground">
                                {c.pricing.freePeriod}
                              </span>
                            </div>
                          ) : (
                            <div className="flex flex-col gap-1">
                              <span className="text-2xl font-semibold tracking-tight">
                                {c.pricing.tbdLabel}
                              </span>
                              <span className={`text-xs ${p.featured ? "text-background/70" : "text-muted-foreground"}`}>
                                {c.pricing.tbdHint}
                              </span>
                            </div>
                          )}
                        </div>

                        <p className={`mt-3 text-sm font-medium ${p.featured ? "text-background/80" : "text-muted-foreground"}`}>
                          {p.quota}
                        </p>

                        <ul className={`mt-6 flex flex-col gap-3 border-t pt-6 text-sm ${p.featured ? "border-background/20" : "border-border"}`}>
                          {p.features.map((f) => (
                            <li key={f} className="flex items-start gap-2.5">
                              <Check
                                size={16}
                                className={`mt-0.5 shrink-0 ${p.featured ? "text-background/70" : "text-muted-foreground"}`}
                                aria-hidden
                              />
                              <span>{f}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <Link
                        href={`/${locale}/signup?plan=${p.key}`}
                        className={`mt-8 inline-flex min-h-11 items-center justify-center rounded-full px-4 py-2 text-sm font-semibold transition-[background-color,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] ${
                          p.featured
                            ? "bg-background text-foreground hover:bg-background/90"
                            : "border border-border bg-background text-foreground hover:bg-accent"
                        }`}
                      >
                        {p.isFree ? c.pricing.ctaTrial : c.pricing.ctaWaitlist}
                      </Link>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section id="faq" className="w-full border-t border-border/70 py-16 sm:py-24">
              <div className={wrap}>
                <h2 className="text-center text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
                  {c.faq.title}
                </h2>

                <div className="mx-auto mt-10 max-w-2xl divide-y divide-border rounded-2xl border border-border bg-card">
                  {c.faq.items.map((item, idx) => {
                    const open = openFaq === idx;
                    return (
                      <div key={item.q}>
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-controls={`faq-panel-${idx}`}
                          onClick={() => setOpenFaq(open ? null : idx)}
                          className="flex min-h-12 w-full items-center justify-between gap-4 px-5 py-4 text-start text-base font-medium transition-colors duration-300 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          <span>{item.q}</span>
                          <CaretDown
                            size={16}
                            className={`shrink-0 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${open ? "rotate-180" : ""}`}
                            aria-hidden
                          />
                        </button>
                        {open && (
                          <div id={`faq-panel-${idx}`} className="px-5 pb-5">
                            <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
                              {item.a}
                            </p>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            <section className="w-full border-t border-border/70 bg-foreground py-16 text-background sm:py-24">
              <div className={`${wrap} flex flex-col items-center text-center`}>
                <h2 className="max-w-[680px] text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
                  {c.cta.title}
                </h2>
                <p className="mt-3 max-w-md text-pretty text-base text-background/75">
                  {c.cta.sub}
                </p>

                <form
                  onSubmit={onSubmit}
                  className="mt-8 flex w-full max-w-md flex-col gap-3 sm:flex-row"
                  noValidate
                >
                  <input
                    type="email"
                    dir="ltr"
                    autoComplete="email"
                    aria-invalid={error ? true : undefined}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setError(null);
                    }}
                    placeholder={c.cta.placeholder}
                    aria-label={c.cta.placeholder}
                    className="min-h-11 flex-1 rounded-full border border-background/25 bg-background/10 px-5 text-start text-sm text-background placeholder:text-background/50 transition-colors duration-300 focus:border-background/60"
                  />
                  <button
                    type="submit"
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-background px-6 py-2 text-sm font-semibold text-foreground transition-[background-color,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-background/90 active:scale-[0.98]"
                  >
                    <span>{c.cta.button}</span>
                    <Arrow size={15} aria-hidden />
                  </button>
                </form>
                {error && (
                  <p role="alert" className="mt-3 text-sm font-medium text-status-overdue-bg">
                    {error}
                  </p>
                )}
                <p className="mt-4 flex items-center gap-1.5 text-xs text-background/70">
                  <LockKey size={13} aria-hidden />
                  {c.cta.guarantee}
                </p>
              </div>
            </section>
          </main>

          <footer className="w-full border-t border-border/70">
            <div className={`${wrap} flex flex-wrap items-center justify-between gap-4 py-6 text-xs text-muted-foreground`}>
              <span className="flex items-center gap-2">
                <BrandMark size={18} />
                <span>© {new Date().getFullYear()} {c.footer.tagline}</span>
              </span>
              <div className="flex flex-wrap items-center gap-5">
                <Link href={`/${locale}/privacy`} className="font-medium transition-colors duration-300 hover:text-foreground">
                  {c.footer.privacy}
                </Link>
                <Link href={`/${locale}/terms`} className="font-medium transition-colors duration-300 hover:text-foreground">
                  {c.footer.terms}
                </Link>
                <Link href={`/${locale}/login`} className="font-medium transition-colors duration-300 hover:text-foreground">
                  {c.nav.login}
                </Link>
                <Link href={`/${locale}/signup`} className="font-medium transition-colors duration-300 hover:text-foreground">
                  {c.nav.start}
                </Link>
              </div>
            </div>
          </footer>
        </div>
      </MotionConfig>
    </LazyMotion>
  );
}
