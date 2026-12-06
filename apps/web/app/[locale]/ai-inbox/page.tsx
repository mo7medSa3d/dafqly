import { getTranslations } from "next-intl/server";
import { requireWorkspaceContext } from "@/server/workspace-page";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui";
import { AiInboxClient } from "@/components/AiInboxClient";
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const { role, shellProps } = await requireWorkspaceContext(locale);
  const t = await getTranslations("aiInbox");
  return (
    <AppShell {...shellProps}>
      <PageHeader title={t("title")} />
      <AiInboxClient role={role} />
    </AppShell>
  );
}
