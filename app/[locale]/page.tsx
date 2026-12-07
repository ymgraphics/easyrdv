import { redirect } from "@/i18n/navigation";

// Until the public landing page exists, the root opens the dashboard.
export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  redirect({ href: "/dashboard", locale });
}
