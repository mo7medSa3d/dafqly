import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth, emailVerificationEnabled } from "@/server/auth";
import { ownerDb } from "@/server/db";
import { runtimeModeFlags } from "@/server/env";
import {
  ACTIVE_TENANT_COOKIE, listTenantsForUser, pickActiveTenant, todayInTimezone,
} from "@/server/services";

export interface WorkspaceTenantOption {
  tenantId: string;
  businessName: string;
  role: "owner" | "staff";
}

export async function requireWorkspaceContext(
  locale: string,
  options: { ownerOnly?: boolean } = {},
) {
  const [reqHeaders, cookieStore] = await Promise.all([headers(), cookies()]);
  const session = await auth.api.getSession({ headers: reqHeaders });
  if (!session?.user) redirect(`/${locale}/login`);
  if (emailVerificationEnabled() && !session.user.emailVerified) {
    redirect(`/${locale}/login?verify=1`);
  }

  const mine = await listTenantsForUser(ownerDb(), session.user.id);
  const requested = reqHeaders.get("x-tenant-id") ?? cookieStore.get(ACTIVE_TENANT_COOKIE)?.value;
  const tenant = pickActiveTenant(mine, requested);
  if (!tenant) redirect(`/${locale}/onboarding`);

  if (options.ownerOnly && tenant.role !== "owner") {
    redirect(`/${locale}/dashboard`);
  }

  const currency = tenant.settings?.currency ?? "EGP";
  const digits: "latin" | "eastern" = tenant.settings?.easternDigits ? "eastern" : "latin";
  const today = todayInTimezone(tenant.timezone);
  const tenants: WorkspaceTenantOption[] = mine.map((m) => ({
    tenantId: m.tenantId,
    businessName: m.businessNameAr,
    role: m.role,
  }));

  return {
    session,
    tenant,
    tenants,
    currency,
    digits,
    today,
    role: tenant.role,
    shellProps: {
      locale,
      demoMode: runtimeModeFlags(),
      digits,
      businessName: tenant.businessNameAr,
      currency,
      role: tenant.role,
      activeTenantId: tenant.tenantId,
      tenants,
    },
  };
}
