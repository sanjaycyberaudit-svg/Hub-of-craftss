import { AdminDashboardSkeleton } from "@/components/admin/AdminPageSkeleton";
import { DashboardView } from "@/features/admin/dashboard/DashboardView";
import {
  getDashboardStats,
  getEmptyDashboardStats,
} from "@/lib/admin/getDashboardStats";
import { publicErrorMessage } from "@/lib/api/public-error";
import { Metadata } from "next";
import { Suspense } from "react";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Dashboard | Hub of craftss Admin",
  description: "Store overview, analytics, reports and notifications",
};

export default function DashboardPage() {
  return (
    <Suspense fallback={<AdminDashboardSkeleton />}>
      <DashboardPageContent />
    </Suspense>
  );
}

async function DashboardPageContent() {
  let stats = getEmptyDashboardStats();
  let statsError: string | null = null;

  try {
    stats = await getDashboardStats();
  } catch (err) {
    console.error("[admin/dashboard] getDashboardStats failed:", err);
    // Admin-only page: surface the real cause so empty zeros aren't a black box.
    const detail =
      err instanceof Error && err.message.trim()
        ? err.message.trim().slice(0, 280)
        : null;
    statsError = detail
      ? `Could not load dashboard data. ${detail}`
      : publicErrorMessage(
          err,
          "Could not load dashboard data. Please refresh the page.",
        );
  }

  return <DashboardView stats={stats} statsError={statsError} />;
}
