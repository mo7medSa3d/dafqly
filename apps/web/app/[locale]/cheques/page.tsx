import { getTranslations } from "next-intl/server";
import { requireWorkspaceContext } from "@/server/workspace-page";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui";
import { ChequesClient } from "@/components/ChequesClient";
import { Reveal } from "@/components/motion";
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const { role, shellProps } = await requireWorkspaceContext(locale);
  const t = await getTranslations("cheques");
  return (
    <AppShell {...shellProps}>
      <PageHeader title={t("title")} />
      <Reveal><ChequesClient role={role} /></Reveal>
    </AppShell>
  );
}
