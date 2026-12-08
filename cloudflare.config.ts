import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "easyrdv",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-07",
    compatibilityFlags: ["nodejs_compat"],
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      BETTER_AUTH_SECRET: bindings.secret(),
      // Shared with the WhatsApp gateway. While it is empty, automatic sending is off.
      GATEWAY_SECRET: bindings.secret(),
      ENCRYPTION_KEY: bindings.secret(),
      // Public address of the app, used in the links inside emails.
      APP_URL: bindings.text(process.env.APP_URL ?? "http://localhost:5173"),
      // Cloudflare Email Service. EMAIL_FROM must be an address on a domain onboarded there;
      // while it is empty no email is sent.
      EMAIL: bindings.sendEmail(),
      EMAIL_FROM: bindings.text(process.env.EMAIL_FROM ?? ""),
      // Locally the placeholder id names the simulated database. For a deploy, set
      // D1_DATABASE_ID to the id printed by `cf d1 create`.
      DB: bindings.d1({ name: "easyrdv", id: process.env.D1_DATABASE_ID ?? "00000000-0000-4000-8000-000000000001" }),
    },
  }),
});
