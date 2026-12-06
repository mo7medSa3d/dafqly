import { requireWorkspaceContext } from "@/server/workspace-page";
import { AppShell } from "@/components/AppShell";
import { BillingClient } from "@/components/BillingClient";

export default async function BillingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const { shellProps } = await requireWorkspaceContext(locale, { ownerOnly: true });

  return (
    <AppShell {...shellProps} testId="billing-page">
      <div className="flex w-full flex-col gap-6">
        <BillingClient locale={locale} />
      </div>
    </AppShell>
  );
}
