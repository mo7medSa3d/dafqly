import { getTranslations } from "next-intl/server";
import { requireWorkspaceContext } from "@/server/workspace-page";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui";
import { DebtorsClient } from "@/components/DebtorsClient";
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const { tenant, shellProps } = await requireWorkspaceContext(locale);
  const t = await getTranslations("debtors");
  return (
    <AppShell {...shellProps}>
      <PageHeader title={t("title")} />
      <DebtorsClient businessName={tenant.businessNameAr} />
    </AppShell>
  );
}
