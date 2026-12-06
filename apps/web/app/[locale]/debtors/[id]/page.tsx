import { getTranslations } from "next-intl/server";
import { requireWorkspaceContext } from "@/server/workspace-page";
import { AppShell } from "@/components/AppShell";
import { BackLink } from "@/components/ui";
import { DebtorDetailClient } from "@/components/DebtorDetailClient";

export default async function DebtorDetailPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  const { tenant, role, shellProps } = await requireWorkspaceContext(locale);
  const tc = await getTranslations("common");
  const t = await getTranslations("debtors");
  return (
    <AppShell {...shellProps}>
      <div className="flex flex-col gap-2">
        <BackLink href={`/${locale}/debtors`} label={tc("back")} />
        <h1 className="text-2xl font-extrabold leading-snug sm:text-[28px]">{t("title")}</h1>
      </div>
      <DebtorDetailClient debtorId={id} businessName={tenant.businessNameAr} role={role} />
    </AppShell>
  );
}
