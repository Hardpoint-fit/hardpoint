import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TestFlight } from "#/components/sim/test-flight";
import { EngineBanner, UnavailableState } from "#/components/ui";
import { isEditableFit } from "#/lib/engine/open-fit";
import { loadFitPage } from "#/lib/site/loaders";
import { pageViewer, siteDeps } from "#/lib/site/server";

export const metadata: Metadata = {
  title: "Test flight · hardpoint.fit",
  description: "Fly a Citadel fit in a top-down arena against a test dummy: movement, turrets, missiles, heat and modules on the fit's own numbers.",
  robots: { index: false, follow: true },
};

type Search = Promise<Record<string, string | string[] | undefined>>;

/** `/fly?fit=<id>` flies a fit the viewer can see; `/fly` flies what the builder handed over in this browser. */
export default async function FlyPage({ searchParams }: { searchParams: Search }) {
  const { fit: id } = await searchParams;
  if (id === undefined) return <TestFlight source={{ kind: "builder" }} />;
  if (typeof id !== "string" || !/^[A-Za-z0-9]{1,40}$/.test(id)) notFound();
  const data = await loadFitPage(siteDeps(), id, await pageViewer());
  if (data.status === "not_found") notFound();
  if (data.status === "unavailable")
    return (
      <main className="page">
        <EngineBanner engine={data.engine} />
        <UnavailableState what="THIS FIT" />
      </main>
    );
  if (!isEditableFit(data.fit.fit)) notFound();
  return <TestFlight source={{ kind: "fit", id, title: data.fit.title, fit: data.fit.fit }} />;
}
