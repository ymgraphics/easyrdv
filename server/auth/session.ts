import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "@/i18n/navigation";
import { db } from "../db/client";
import { clinic, member } from "../db/schema";
import { auth } from "./index";
import type { ClinicRole } from "./options";

export async function getSession() {
  return auth.api.getSession({ headers: await headers() });
}

/**
 * The signed-in user's clinic and role, checked against the database on every call.
 * Redirects to sign-in without a session, and to clinic creation without a clinic.
 */
export async function requireClinic(locale: string) {
  const session = await getSession();
  if (!session) return redirect({ href: "/sign-in", locale });

  const active = session.session.activeOrganizationId;
  const [row] = await db
    .select({ clinic, role: member.role })
    .from(member)
    .innerJoin(clinic, eq(clinic.id, member.organizationId))
    .where(active ? and(eq(member.userId, session.user.id), eq(member.organizationId, active)) : eq(member.userId, session.user.id))
    .limit(1);
  if (!row) return redirect({ href: "/new-clinic", locale });

  return { user: session.user, clinic: row.clinic, role: row.role as ClinicRole };
}
