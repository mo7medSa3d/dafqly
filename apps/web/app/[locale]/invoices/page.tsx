import { getTranslations } from "next-intl/server";
import { requireWorkspaceContext } from "@/server/workspace-page";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui";
import { InvoicesClient } from "@/components/InvoicesClient";
export default async function Page({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ overdue?: string }> }) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  const { tenant, shellProps } = await requireWorkspaceContext(locale);
  const t = await getTranslations("invoices");
  return (
    <AppShell {...shellProps}>
      <PageHeader title={t("title")} />
      <InvoicesClient key={query.overdue === "true" ? "overdue" : "all"} businessName={tenant.businessNameAr} initialOverdueOnly={query.overdue === "true"} />
    </AppShell>
  );
}
