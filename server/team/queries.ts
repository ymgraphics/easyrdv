import { and, eq, gt } from "drizzle-orm";
import { db } from "../db/client";
import { clinic, invitation, member, user } from "../db/schema";

/** Everyone with a login in this clinic, oldest first. */
export const clinicMembers = (clinicId: string) =>
  db
    .select({ id: member.id, userId: member.userId, name: user.name, email: user.email, role: member.role })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, clinicId))
    .orderBy(member.createdAt);

const open = () => and(eq(invitation.status, "pending"), gt(invitation.expiresAt, new Date()));

/** Invitations of this clinic that can still be accepted. */
export const pendingInvitations = (clinicId: string) =>
  db
    .select({ id: invitation.id, email: invitation.email, role: invitation.role, expiresAt: invitation.expiresAt })
    .from(invitation)
    .where(and(eq(invitation.organizationId, clinicId), open()))
    .orderBy(invitation.createdAt);

/** One invitation that can still be accepted, with the clinic's name. The id in the emailed link is the key. */
export async function openInvitation(id: string) {
  const [row] = await db
    .select({ id: invitation.id, email: invitation.email, role: invitation.role, clinicName: clinic.name })
    .from(invitation)
    .innerJoin(clinic, eq(clinic.id, invitation.organizationId))
    .where(and(eq(invitation.id, id), open()));
  return row;
}

/** The first open invitation sent to this address, if any. */
export async function invitationFor(email: string) {
  const [row] = await db.select({ id: invitation.id }).from(invitation).where(and(eq(invitation.email, email.toLowerCase()), open())).limit(1);
  return row;
}
