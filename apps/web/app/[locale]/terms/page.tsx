import Link from "next/link";
import { setRequestLocale } from "next-intl/server";
import { BrandMark } from "@/components/BrandMark";

export default async function TermsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const isAr = locale === "ar";

  const sections = isAr
    ? [
        {
          title: "1. نطاق الخدمة",
          body: "دفقلي منصة لإدارة المستحقات ومتابعة التحصيل للشركات. لا تعمل المنصة كوسيط مالي ولا تستقبل أو تحتفظ بأموال العملاء، حيث تتم التحويلات مباشرة إلى حسابك البنكي أو بوابة الدفع المعتمدة لديك.",
        },
        {
          title: "2. مسؤولية المستخدم عن التواصل",
          body: "يقر صاحب مساحة العمل بوجود علاقة تجارية مشروعة مع العملاء الذين يتم إرسال التذكيرات إليهم، ويلتزم باحترام طلبات إيقاف الرسائل والقوانين المحلية المنظمة للاتصالات.",
        },
        {
          title: "3. مراجعة المخرجات المحاسبية",
          body: "المسودات المستخرجة من الصور أو الإيصالات أو المساعد الذكي هي أدوات مساعدة فقط، وتقع مسؤولية مراجعتها واعتمادها النهائي على مالك مساحة العمل أو الموظفين المخولين.",
        },
        {
          title: "4. الباقات والتجربة المجانية",
          body: "تتيح المنصة فترة تجربة مجانية لمدة 14 يوماً بحصة رسائل محددة. تُطبق أي ترقية مدفوعة فقط بعد اعتماد الأسعار النهائية وموافقتك الصريحة.",
        },
      ]
    : [
        {
          title: "1. Scope of service",
          body: "Dafqly is a B2B receivables and collections management platform. Dafqly is not a financial intermediary and never holds customer funds; settlements go directly to your bank account or connected payment gateway.",
        },
        {
          title: "2. Lawful customer communication",
          body: "Workspace owners confirm a legitimate business relationship with every customer contacted through the platform and agree to honor opt out requests and applicable messaging rules.",
        },
        {
          title: "3. Accounting review responsibility",
          body: "Draft rows extracted from receipts, paper ledgers, or copilot suggestions are assistive only. Final verification and approval remain the responsibility of your authorized team.",
        },
        {
          title: "4. Trial and subscription terms",
          body: "New workspaces start on a 14 day free trial with a defined monthly message quota. Paid plan upgrades apply only once final pricing is published and explicitly confirmed by you.",
        },
      ];

  return (
    <main id="main-content" className="mx-auto min-h-dvh w-full max-w-3xl px-5 py-12 sm:px-8">
      <div className="flex items-center justify-between border-b border-border pb-6">
        <Link href={`/${locale}`} className="flex items-center gap-2 text-base font-bold text-foreground">
          <BrandMark size={22} />
          <span>{isAr ? "دفقلي" : "Dafqly"}</span>
        </Link>
        <Link href={`/${locale}`} className="text-sm font-medium text-muted-foreground hover:text-foreground">
          {isAr ? "العودة للرئيسية" : "Back to home"}
        </Link>
      </div>

      <article className="mt-10 flex flex-col gap-6">
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">
          {isAr ? "الشروط والأحكام" : "Terms of service"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {isAr
            ? "تحكم هذه الشروط استخدامك لمنصة دفقلي لإدارة المستحقات والتحصيل."
            : "These terms govern your use of the Dafqly receivables and collections platform."}
        </p>

        <div className="flex flex-col gap-6 pt-2">
          {sections.map((s) => (
            <section key={s.title} className="rounded-xl border border-border bg-card p-6">
              <h2 className="text-base font-semibold text-foreground">{s.title}</h2>
              <p className="mt-2 text-pretty text-sm leading-relaxed text-muted-foreground">{s.body}</p>
            </section>
          ))}
        </div>
      </article>
    </main>
  );
}
