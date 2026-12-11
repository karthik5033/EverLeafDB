import { redirect } from "next/navigation";

export default async function ReportTrackRedirect({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const { code } = await searchParams;
  redirect(code ? `/report?code=${encodeURIComponent(code)}` : "/report");
}
