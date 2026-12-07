type Mail = { to: string; subject: string; text: string };

// shortcut: emails are printed to the server log instead of being sent, replace with Cloudflare
// Email Service before the first deploy. Without it nobody can verify an account in production.
export async function sendEmail({ to, subject, text }: Mail) {
  if (import.meta.env.DEV) console.log(`[email] to=${to} subject=${subject}\n${text}`);
  else console.warn("[email] not sent: no email provider is configured");
}
