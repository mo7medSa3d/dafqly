import { requireWorkspaceContext } from "@/server/workspace-page";
import { AppShell } from "@/components/AppShell";
import { CollectionWorkspaceClient } from "@/components/CollectionWorkspaceClient";

export const dynamic = "force-dynamic";

export default async function TasksPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { locale } = await params;
  const { tab } = await searchParams;
  const { role, shellProps } = await requireWorkspaceContext(locale);
  return (
    <AppShell {...shellProps} testId="tasks">
      <CollectionWorkspaceClient locale={locale} role={role} initialTab={tab} />
    </AppShell>
  );
}
