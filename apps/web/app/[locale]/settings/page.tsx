import { requireWorkspaceContext } from "@/server/workspace-page";
import { AppShell } from "@/components/AppShell";
import { SettingsClient } from "@/components/SettingsClient";

export default async function SettingsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const { role, shellProps } = await requireWorkspaceContext(locale);

  return (
    <AppShell {...shellProps} testId="settings">
      <SettingsClient locale={locale} role={role} />
    </AppShell>
  );
}
