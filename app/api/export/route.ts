import { getSession } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { auditLog, clinic, member } from "@/server/db/schema";
import { clinicDb } from "@/server/db/scoped";
import { and, eq } from "drizzle-orm";

/** The owner's copy of all their clinic's data, as one JSON file. Every download is logged. */
export async function GET() {
  const session = await getSession();
  if (!session) return new Response(null, { status: 401 });
  const active = session.session.activeOrganizationId;
  const [row] = await db
    .select({ id: clinic.id, slug: clinic.slug, role: member.role })
    .from(member)
    .innerJoin(clinic, eq(clinic.id, member.organizationId))
    .where(active ? and(eq(member.userId, session.user.id), eq(member.organizationId, active)) : eq(member.userId, session.user.id))
    .limit(1);
  if (row?.role !== "owner") return new Response(null, { status: 403 });

  const data = await clinicDb(db, row.id).settings.exportAll();
  await db.insert(auditLog).values({ clinicId: row.id, actorUserId: session.user.id, action: "export", entityType: "clinic", entityId: row.id });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), ...data }, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${row.slug}-${day}.json"`,
      "cache-control": "no-store",
    },
  });
}
