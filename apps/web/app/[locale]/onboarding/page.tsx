import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/server/auth";
import { ownerDb } from "@/server/db";
import { listTenantsForUser } from "@/server/services";
import { OnboardingWizard } from "@/components/OnboardingWizard";

export default async function OnboardingPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ new?: string; plan?: string }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) redirect(`/${locale}/login`);
  const mine = await listTenantsForUser(ownerDb(), session.user.id);
  if (mine.length > 0 && query.new !== "1") redirect(`/${locale}/dashboard`);
  return <OnboardingWizard initialPlan={query.plan} />;
}
