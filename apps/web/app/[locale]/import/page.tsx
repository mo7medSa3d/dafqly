import { getTranslations } from "next-intl/server";
import { requireWorkspaceContext } from "@/server/workspace-page";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui";
import { ImportClient } from "@/components/ImportClient";
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const { role, shellProps } = await requireWorkspaceContext(locale);
  const t = await getTranslations("import");
  return (
    <AppShell {...shellProps}>
      <PageHeader title={t("title")} />
      <ImportClient role={role} />
    </AppShell>
  );
}
