// Better Auth options shared by the running app and by the schema generator.
// Nothing here may import "cloudflare:workers": the generator runs in plain Node.
import type { BetterAuthOptions } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements, memberAc, ownerAc } from "better-auth/plugins/organization/access";

const ac = createAccessControl(defaultStatements);

// A clinic is a Better Auth organization. Only the owner may manage members and delete the clinic.
// Finer rules (who may touch which patient data) live in server/auth/permissions.ts.
export const roles = {
  owner: ac.newRole(ownerAc.statements),
  practitioner: ac.newRole(memberAc.statements),
  staff: ac.newRole(memberAc.statements),
};
export type ClinicRole = keyof typeof roles;

type Mail = { to: string; template: "verify" | "invite" | "reset" | "whatsappDown"; url: string };

export function authOptions(sendEmail: (mail: Mail) => Promise<void>) {
  return {
    appName: "easyrdv",
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 10,
      revokeSessionsOnPasswordReset: true,
      // The link goes straight to our own page, which posts the token back with the new password.
      sendResetPassword: async ({ user, token }) => {
        await sendEmail({ to: user.email, template: "reset", url: `/reset-password?token=${token}` });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await sendEmail({ to: user.email, template: "verify", url });
      },
    },
    session: { expiresIn: 60 * 60 * 24 * 14 },
    rateLimit: { enabled: true, storage: "database" },
    // Cloudflare puts the visitor's address here; without it every visitor shares one rate limit.
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    plugins: [
      organization({
        ac,
        roles,
        creatorRole: "owner",
        sendInvitationEmail: async ({ email, id }) => {
          await sendEmail({ to: email, template: "invite", url: `/accept-invitation/${id}` });
        },
      }),
      nextCookies(), // must stay last
    ],
  } satisfies BetterAuthOptions;
}
