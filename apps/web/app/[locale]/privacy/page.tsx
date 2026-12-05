import Link from "next/link";
import { setRequestLocale } from "next-intl/server";
import { BrandMark } from "@/components/BrandMark";

export default async function PrivacyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const isAr = locale === "ar";

  const sections = isAr
    ? [
        {
          title: "1. البيانات التي نجمعها",
          body: "نجمع بيانات حسابك (الاسم، البريد الإلكتروني، بيانات المنشأة) وبيانات دفتر المستحقات التي تدخلها أو تستوردها (العملاء، الفواتير، المدفوعات، الشيكات، والمرفقات) لتشغيل مساحة عملك فقط.",
        },
        {
          title: "2. عزل البيانات وأمانها",
          body: "تخضع كل مساحة عمل لقواعد PostgreSQL Row Level Security الإلزامية. لا يمكن لأي مستأجر الوصول إلى بيانات مستأجر آخر، ويتم تسجيل العمليات الحساسة في سجل تدقيق غير قابل للتلاعب.",
        },
        {
          title: "3. الذكاء الاصطناعي ومزودو الخدمة",
          body: "عند استخدام قراءة الإيصالات أو الدفاتر أو المساعد الذكي، تُرسل فقط البيانات اللازمة للعملية دون استخدامها لتدريب نماذج عامة. لا ينفذ الذكاء الاصطناعي أي اعتماد مالي دون موافقتك الصريحة.",
        },
        {
          title: "4. حقوقك في البيانات",
          body: "يمكن لمالك مساحة العمل تصدير بياناته بالكامل أو حذف مساحة العمل نهائياً في أي وقت من صفحة الإعدادات.",
        },
      ]
    : [
        {
          title: "1. Data we collect",
          body: "We collect your account details (name, email, workspace profile) and the receivables records you enter or import (customers, invoices, payments, cheques, and attachments) strictly to operate your workspace.",
        },
        {
          title: "2. Tenant isolation and security",
          body: "Every workspace is protected by mandatory PostgreSQL Row Level Security policies. One company can never query or modify another company's rows, and sensitive actions are logged in an audit trail.",
        },
        {
          title: "3. AI processing and third party providers",
          body: "When you use receipt OCR, paper ledger import, or the collection copilot, only the minimum context required for that request is processed. AI never confirms payments or alters balances without your explicit approval.",
        },
        {
          title: "4. Your data rights",
          body: "Workspace owners can export all tenant data or permanently delete their workspace at any time from the Settings page.",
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
          {isAr ? "سياسة الخصوصية" : "Privacy policy"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {isAr
            ? "توضح هذه الصفحة كيفية جمع وحماية ومعالجة بيانات مساحة عملك داخل منصة دفقلي."
            : "This page explains how Dafqly collects, isolates, and processes your workspace data."}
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
