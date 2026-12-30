"use client";
import { useEffect } from "react";
import { resolveMapSite } from "../data/mapSite";

// Shown instead of Next's bare "Application error" when the map crashes.
export default function MapError({ error }: { error: Error }) {
  const site = resolveMapSite();
  useEffect(() => { (window as any).__oops?.(error); }, [error]);
  return (
    <div className="flex h-[100dvh] w-full items-center justify-center bg-neutral-50 px-6">
      <div className="max-w-sm text-center">
        <h1 className="text-xl font-bold text-neutral-900">The map hit a problem</h1>
        <p className="mt-2 text-sm text-neutral-600">Reloading usually fixes it. What’s coming is also listed on {site.name}.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-3 text-sm font-semibold">
          <button onClick={() => window.location.reload()} className="rounded-full px-5 py-2.5 text-white" style={{ background: site.brand }}>Reload the map</button>
          <a href={`${site.homeUrl}/coming-soon`} className="rounded-full border border-neutral-300 px-5 py-2.5 text-neutral-700 hover:bg-white">See the list</a>
        </div>
      </div>
    </div>
  );
}
