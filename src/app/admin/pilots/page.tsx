import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PilotsView } from "#/components/admin/pilots-view";
import { AdminNav } from "#/components/moderation";
import { getConfig } from "#/lib/site-config";
import { loadPilots } from "#/lib/site/loaders";
import { pageViewer, siteDeps } from "#/lib/site/server";

export const metadata: Metadata = { title: "Pilots · hardpoint.fit", robots: { index: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function PilotsPage({ searchParams }: { searchParams: SearchParams }) {
  const viewer = await pageViewer();
  // Like the report queue: not there for anyone but a moderator.
  if (!viewer.isAdmin) notFound();
  const data = await loadPilots(siteDeps(), await searchParams);
  return (
    <main className="page">
      <div className="page-title">
        <h1>PILOTS</h1>
      </div>
      <AdminNav current="pilots" />
      <PilotsView data={data} viewerId={viewer.userId!} siteAdmins={getConfig().adminUserIds} />
    </main>
  );
}
