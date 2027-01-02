"use client";

import { useEffect, useRef, useState } from "react";
import type { DevelopmentSite, SiteStatus } from "../data/sites";
import { resolveMapSite } from "../data/mapSite";
import { searchWords, hasAll, hasAny, looser } from "../data/match";
import { likelySlip } from "../data/signup";
import { BackCloses, keepAddress } from "../data/backCloses";
import { fetchParcels, fetchTenantIndex, slugFromArticles, leadSignal, ownerName, isInvestorOwned, usd, num, fmtMonth, distMeters, cleanAddr, Parcel } from "../data/atlas";

// Module-level brand colour (used by SiteDetail/SiteList too). Resolved from the
// build-time NEXT_PUBLIC_MAP_SITE; the header/center also re-resolve per render.
const BRAND = resolveMapSite().brand;
const GRID_URL = "https://thegridre.com";
// GRID's zoning lookup reads the City of Norman's own map, so it's Norman only.
const ZONING_URL = "https://buynormanok.com/zoning/";
const ALERTS_URL = "https://investnorman.com/contact";

const STATUS_CONFIG: Record<SiteStatus, { label: string; color: string; dot: string; tip: string }> = {
  proposed:             { label: "Proposed",           color: "bg-amber-50 text-amber-800 border-amber-200",         dot: "#f59e0b", tip: "Announced or rumored — no city filing yet" },
  planned:              { label: "Planned",             color: "bg-blue-50 text-blue-800 border-blue-200",           dot: "#3b82f6", tip: "Platted, city council approved, or permits filed" },
  "under-construction": { label: "Under Construction",  color: "bg-orange-50 text-orange-800 border-orange-200",     dot: "#f97316", tip: "Actively being built" },
  completed:            { label: "Completed",           color: "bg-emerald-50 text-emerald-800 border-emerald-200",  dot: "#3a8a6e", tip: "Open / finished" },
  cancelled:            { label: "Cancelled",           color: "bg-neutral-100 text-neutral-600 border-neutral-200", dot: "#9ca3af", tip: "Officially withdrawn or abandoned" },
  "no-plans":           { label: "No Active Plans",     color: "bg-violet-50 text-violet-800 border-violet-200",     dot: "#8b5cf6", tip: "Vacant/known site with nothing filed yet" },
  closed:               { label: "Closed",              color: "bg-rose-50 text-rose-800 border-rose-200",           dot: "#e11d48", tip: "Business has shut down" },
};

const ALL_STATUSES = Object.keys(STATUS_CONFIG) as SiteStatus[];

// Update the address bar without Analytics counting it as a page view (see
// GA_SCRIPT in layout.tsx). Readable commas, and Next's history state is kept.
function quietUrl(u: URL) {
  const w = window as any;
  const href = u.toString().replace(/%2C/gi, ",");
  keepAddress(href);
  if (href === window.location.href) return;
  if (w.__quietReplace) w.__quietReplace(window.history.state, "", href);
  else window.history.replaceState(window.history.state, "", href);
}
function track(name: string, params: Record<string, string>) {
  try { (window as any).gtag?.("event", name, params); } catch { /* analytics is optional */ }
}

// Pin stacking by status: completed and closed sit at the bottom, cancelled above it, and
// every active status ("the others") on top — so a finished or dead project
// never covers a live one. Offsets are large enough to dominate Leaflet's
// latitude-based z within each tier; the selected pin overrides all of them.
const STATUS_Z: Partial<Record<SiteStatus, number>> = { completed: -100000, closed: -100000, cancelled: -50000 };
const zForStatus = (status: SiteStatus) => STATUS_Z[status] ?? 0;
const SELECTED_Z = 200000;

// Marker glyph. The selected site gets a larger dot with a soft ring so it
// stands out from the field and ties the list/detail selection to the map.
function markerHtml(dot: string, selected: boolean): string {
  return selected
    ? `<div style="width:22px;height:22px;background:${dot};border:3px solid #fff;border-radius:50%;box-shadow:0 0 0 4px ${dot}55,0 2px 6px rgba(0,0,0,.5)"></div>`
    : `<div style="width:14px;height:14px;background:${dot};border:2.5px solid #fff;border-radius:50%;box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>`;
}
function markerIcon(L: any, dot: string, selected: boolean) {
  // The dot sits in a clear 28px circle, so a thumb can hit it.
  return L.divIcon({ className: "pin-tap", html: markerHtml(dot, selected), iconSize: [28, 28], iconAnchor: [14, 14] });
}

// On phones the detail sheet covers the bottom 60% of the map, so a pin centred
// on the map sits behind it. Aim the camera so the pin lands in the middle of
// the strip still showing above the sheet. Desktop (sidebar layout) is unchanged.
function cameraTarget(map: any, lat: number, lng: number, zoom: number): [number, number] {
  try {
    if (typeof window === "undefined" || window.innerWidth >= 768) return [lat, lng];
    const sheetH = window.innerHeight * 0.6;
    const p = map.project([lat, lng], zoom).add([0, sheetH / 2]);
    const c = map.unproject(p, zoom);
    return Number.isFinite(c.lat) && Number.isFinite(c.lng) ? [c.lat, c.lng] : [lat, lng];
  } catch { return [lat, lng]; }
}

// 640 m → "0.4 mi"; under a tenth → "under 0.1 mi"; far → whole miles.
function milesLabel(m: number): string {
  const mi = m / 1609.344;
  if (!Number.isFinite(mi)) return "";
  if (mi < 0.1) return "under 0.1 mi";
  return mi < 10 ? `${mi.toFixed(1)} mi` : `${Math.round(mi)} mi`;
}

// "2026-11-14" → "Nov 14, 2026"; "2026-11" → "Nov 2026" (parsed by hand so
// no time zone can shift the day).
function closedOnLabel(v?: string): string {
  const m = String(v || "").match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (!m) return "";
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m[2] - 1];
  return m[3] ? `${mon} ${+m[3]}, ${m[1]}` : `${mon} ${m[1]}`;
}
// Stage label, with the closing date for a closed business ("Closed Nov 2026").
function statusLabel(site: Pick<DevelopmentSite, "status" | "closedOn">): string {
  const base = STATUS_CONFIG[site.status]?.label || "Development";
  const when = site.status === "closed" ? closedOnLabel(site.closedOn) : "";
  return when ? `${base} ${when}` : base;
}

// "Expected to open Spring 2027": only while it isn't open yet (the API also
// drops it once a pin is open, closed or cancelled).
function opensText(site: Pick<DevelopmentSite, "status" | "opens">): string {
  const o = (site.opens || "").trim();
  return o && ["proposed", "planned", "under-construction"].includes(site.status) ? `Expected to open ${o}` : "";
}

function StatusBadge({ status, closedOn }: { status: SiteStatus; closedOn?: string }) {
  const cfg = STATUS_CONFIG[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${cfg.color}`}>
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: cfg.dot }} />
      {statusLabel({ status, closedOn })}
    </span>
  );
}

// A pin added in the last 30 days gets an "Added Dec 7" badge (addedOn is a plain date, parsed by
// hand so no time zone can shift it).
const NEW_DAYS = 30;
function addedDate(v?: string): Date | null {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
function isNew(site: Pick<DevelopmentSite, "addedOn">): boolean {
  const d = addedDate(site.addedOn);
  return !!d && (Date.now() - d.getTime()) / 86400000 < NEW_DAYS;
}
function NewBadge({ addedOn }: { addedOn?: string }) {
  const d = addedDate(addedOn);
  if (!d) return null;
  const when = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return (
    <span className="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold"
      style={{ borderColor: BRAND, color: BRAND }} title={`Added to the map ${when}`}>
      Added {when}
    </span>
  );
}

// "101" / "A" → "Suite 101" / "Suite A"; "C & D" → "Suites C & D"; "Unit 4" stays as typed.
function suiteLabel(s: string) {
  const v = String(s).trim();
  if (/^(suite|ste|unit|bldg|building|#)/i.test(v) || v.length > 12) return v;
  return /[&,]|\band\b/i.test(v) ? `Suites ${v}` : `Suite ${v}`;
}

// One static build serves every city's map, and the city comes from the
// hostname, which only the browser knows. The prerendered HTML is built with no
// window (so it would say Norman everywhere), and hydrating Norman markup on
// map.bixby… / map.noble… threw React #418/#423/#425 and flashed Norman's name.
// So the prerender (and the first client render) is a city-neutral loading
// screen; the real map renders right after mount, when the hostname is known.
// Head tags (title, canonical, structured data) are set per city by the Pages
// middleware and are unaffected.
export default function Page() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!mounted) {
    return (
      <div className="flex h-[100dvh] w-full items-center justify-center bg-neutral-50" aria-busy="true">
        <p className="text-sm text-neutral-500">Loading the development map…</p>
      </div>
    );
  }
  return <MapPage />;
}

function MapPage() {
  // Which city's map is this? (build env or hostname)
  const SITE = resolveMapSite();
  const PARCEL_SERVICE = SITE.parcelService;
  const mapRef        = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const markersRef    = useRef<Record<string, any>>({});
  const baseLayerRef  = useRef<any>(null);
  const aerialLayerRef = useRef<any>(null);
  const parcelLayerRef = useRef<any>(null);
  const gridLayerRef  = useRef<any>(null);
  const userMarkerRef = useRef<any>(null);
  const clusterRef    = useRef<any>(null);

  const [selected, setSelected]     = useState<DevelopmentSite | null>(null);
  const [pdfOpen, setPdfOpen]       = useState(false);
  const [listOpen, setListOpen]     = useState(true);           // desktop sidebar
  const [sheet, setSheet]           = useState<"hidden" | "list" | "detail">("hidden"); // mobile
  const [activeFilters, setActiveFilters] = useState<Set<SiteStatus>>(new Set(ALL_STATUSES));
  const [search, setSearch]         = useState("");
  const [baseMap, setBaseMap]       = useState<"street" | "aerial">("street");
  const [showParcels, setShowParcels] = useState(false);
  const [parcelLoading, setParcelLoading] = useState(false);
  const [showGrid, setShowGrid]     = useState(false);
  const [SITES, setSITES]           = useState<DevelopmentSite[]>([]);
  const [mapFailed, setMapFailed]   = useState(false); // the map software itself didn't load
  const [mapReady, setMapReady]     = useState(false);
  const [dataState, setDataState]   = useState<"loading" | "ok" | "error">("loading");
  const [locating, setLocating]     = useState(false);
  const [keyOpen, setKeyOpen]   = useState(false);
  // The map's current viewport — the sidebar list follows it (only pins you can
  // see, nearest the centre first) unless the reader asks for every site.
  const [viewport, setViewport]     = useState<{ s: number; w: number; n: number; e: number; lat: number; lng: number } | null>(null);
  const [inViewOnly, setInViewOnly] = useState(true);
  const [newOnly, setNewOnly]       = useState(false); // "What's new": only pins added recently
  const [geoState, setGeoState]     = useState<"idle" | "busy" | "none">("idle");
  const addrMarkerRef = useRef<any>(null);
  // Where distances are measured from: an address the reader looked up, or
  // their own location. Null until they ask.
  const [anchor, setAnchor] = useState<{ lat: number; lng: number; label: string } | null>(null);

  // ── LIVE DATA ─────────────────────────────────────────────────────────────
  // Pull sites from the news-site backend so they can be managed from one admin.
  // Track loading/error so a blank map can explain itself (e.g. the backend being
  // unreachable) and offer a retry, instead of silently showing zero projects.
  // A miss is tried twice more by itself before the reader is told.
  const loadSites = (again = 0) => {
    setDataState("loading");
    const url = process.env.NEXT_PUBLIC_SITES_API || `${SITE.apiOrigin}/api/sites`;
    // The page itself starts this request (functions/_middleware.js); use that
    // answer the first time, and ask again only if it didn't arrive.
    const W = window as any;
    const early: Promise<Response> | undefined = process.env.NEXT_PUBLIC_SITES_API ? undefined : W.__ND_SITES__;
    W.__ND_SITES__ = undefined;
    const ask = () => fetch(url, { cache: "no-store" });
    (early ? early.then(r => (r.ok ? r : ask()), ask) : ask())
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(data => {
        const list = Array.isArray(data) ? data : data?.sites;
        // Use the API result even when empty (a city with no sites yet).
        // A status this build doesn't know (added in the admin before the map
        // redeployed) shows as Proposed rather than breaking the whole map.
        if (Array.isArray(list)) setSITES(list.map((s: DevelopmentSite) => (STATUS_CONFIG[s.status] ? s : { ...s, status: "proposed" as SiteStatus })));
        setDataState("ok");
      })
      .catch((e) => {
        if (again < 2) { setTimeout(() => loadSites(again + 1), 2000 * (again + 1)); return; }
        setDataState("error");
        // A number is an answer from our server; anything else is the reader's connection.
        if (/^\d+$/.test(e?.message)) (window as any).__oops?.(`The pins answered ${e.message}`);
      });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadSites(); }, []);

  // The static export bakes Norman's <title>/description; the Pages middleware
  // rewrites them per host, but Next re-applies the build-time (Norman) metadata
  // on hydration. Re-assert the resolved city's title/description on the client
  // so Bixby/Noble tabs don't read "Norman Development Map".
  // A selected project (incl. a ?site= deep link) titles the tab with its name —
  // matching what the middleware serves — so Google's rendered title for each
  // pin URL in the sitemap is the project, not the generic map. Hydration also
  // restores Norman's favicon, so point the icon links back at this city's.
  useEffect(() => {
    document.title = selected ? `${selected.name} — ${SITE.name} Map` : `${SITE.name} Map — ${SITE.place}`;
    const desc = document.querySelector('meta[name="description"]');
    if (desc) desc.setAttribute("content", selected
      ? `${selected.name}${selected.address ? ` · ${selected.address}` : ""} — ${statusLabel(selected)} in ${SITE.place}.${selected.description ? " " + selected.description.replace(/\s+/g, " ").trim() : ""}`.slice(0, 300)
      : `Interactive map of commercial and residential development projects across ${SITE.place}. Track proposed, planned, and under-construction projects with site plans and coverage from ${SITE.name}.`);
    const icon = SITE.key === "norman" ? "/icon.png" : `/icon-${SITE.key}.png`;
    document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]')
      .forEach((l) => l.setAttribute("href", icon));
  }, [SITE.key, selected]);

  // ── MAP INIT ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!mapRef.current || mapInstanceRef.current) return;

    function initMap(L: any) {
      const map = L.map(mapRef.current!, { scrollWheelZoom: true, zoomControl: false })
        .setView(SITE.center, SITE.zoom);
      // ?v=lat,lng,zoom restores a shared/reloaded view. A ?site= deep link
      // wins (it flies to the pin itself).
      try {
        const q = new URLSearchParams(window.location.search);
        const [vl, vg, vz] = (q.get("v") || "").split(",").map(Number);
        if (!q.get("site") && Number.isFinite(vl) && Number.isFinite(vg) && Number.isFinite(vz)
            && Math.abs(vl) <= 90 && Math.abs(vg) <= 180 && vz >= 3 && vz <= 19) {
          map.setView([vl, vg], vz, { animate: false });
        }
      } catch { /* bad ?v= — keep the city view */ }
      mapInstanceRef.current = map;

      L.control.zoom({ position: "bottomright" }).addTo(map);

      const street = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
      });
      street.addTo(map);
      baseLayerRef.current = street;

      aerialLayerRef.current = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { attribution: "Tiles © Esri", maxZoom: 19 }
      );

      // Cluster overlapping markers so dense areas (e.g. University North Park)
      // read as one labelled bubble until you zoom in. Branded cluster icon;
      // falls back to a plain layer group if the plugin didn't load.
      clusterRef.current = L.markerClusterGroup
        ? L.markerClusterGroup({
            maxClusterRadius: 45,
            showCoverageOnHover: false,
            spiderfyOnMaxZoom: true,
            disableClusteringAtZoom: 17,
            iconCreateFunction: (cluster: any) => {
              const n = cluster.getChildCount();
              const size = n < 10 ? 32 : n < 50 ? 38 : 44;
              return L.divIcon({
                className: "",
                html: `<div style="width:${size}px;height:${size}px;background:${BRAND};color:#fff;border:2.5px solid #fff;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;box-shadow:0 2px 6px rgba(0,0,0,.4);font-family:Arial,Helvetica,sans-serif">${n}</div>`,
                iconSize: [size, size],
              });
            },
          })
        : L.layerGroup();
      map.addLayer(clusterRef.current);
      // Cluster bubbles are Leaflet buttons with only a number in them: give each
      // one a spoken name ("5 sites, zoom in") whenever the map settles.
      const labelClusters = () => {
        map.getContainer().querySelectorAll(".leaflet-marker-icon").forEach((el: Element) => {
          const n = (el.textContent || "").trim();
          if (/^\d+$/.test(n) && el.getAttribute("aria-label") !== `${n} sites, zoom in`) {
            el.setAttribute("aria-label", `${n} sites, zoom in`);
            el.setAttribute("title", `${n} sites, zoom in`);
          }
        });
      };
      map.on("moveend zoomend layeradd", () => setTimeout(labelClusters, 0));
      clusterRef.current.on?.("animationend", labelClusters);

      // Keep the sidebar in step with what's on screen (moveend also fires
      // after zooms, flyTo and resizes).
      const syncViewport = () => {
        try {
          const b = map.getBounds(); const c = map.getCenter();
          setViewport({ s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast(), lat: c.lat, lng: c.lng });
        } catch { /* zero-size map (hidden tab) — try again on the next move */ }
      };
      map.on("moveend", syncViewport);
      // Keep the view in the address bar once the reader moves the map, so a
      // copied link (or a reload) opens on the same area and list.
      map.on("moveend", () => {
        try {
          const c = map.getCenter();
          const u = new URL(window.location.href);
          u.searchParams.set("v", `${c.lat.toFixed(5)},${c.lng.toFixed(5)},${map.getZoom()}`);
          quietUrl(u);
        } catch { /* hidden tab — skip */ }
      });
      syncViewport();

      setMapReady(true);
    }

    // Leaflet + MarkerCluster stylesheets.
    ([
      ["leaflet-css", "/vendor/leaflet-1.9.4/leaflet.css"],
      ["mcluster-css", "/vendor/markercluster-1.5.3/MarkerCluster.css"],
      ["mcluster-css-default", "/vendor/markercluster-1.5.3/MarkerCluster.Default.css"],
    ] as const).forEach(([id, href]) => {
      if (!document.querySelector(`#${id}`)) {
        document.head.appendChild(Object.assign(document.createElement("link"), { id, rel: "stylesheet", href }));
      }
    });

    const loadScript = (src: string) => new Promise<void>((resolve) => {
      if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
      // A failed load resolves too, so the map still starts (unclustered if
      // only the cluster plugin is missing) instead of waiting forever.
      document.head.appendChild(Object.assign(document.createElement("script"), { src, onload: () => resolve(), onerror: () => resolve() }));
    });

    (async () => {
      const W = window as any;
      if (!W.L) await loadScript("/vendor/leaflet-1.9.4/leaflet.js");
      // MarkerCluster augments the global L; load it before we init the map. If
      // it fails, initMap still runs and falls back to an unclustered group.
      if (W.L && !W.L.markerClusterGroup) {
        await loadScript("/vendor/markercluster-1.5.3/leaflet.markercluster.js");
      }
      if (W.L) initMap(W.L); else setMapFailed(true);
    })();
    return () => { mapInstanceRef.current?.remove(); mapInstanceRef.current = null; };
  }, []);

  // ── BUILD / REBUILD MARKERS (runs once the map is ready, and whenever the
  //    live SITES list loads or changes) ──────────────────────────────────────
  useEffect(() => {
    const map = mapInstanceRef.current;
    const L = (window as any).L;
    const cluster = clusterRef.current;
    if (!mapReady || !map || !L || !cluster) return;
    cluster.clearLayers();
    markersRef.current = {};
    SITES.forEach((site) => {
      const cfg = STATUS_CONFIG[site.status];
      const marker = L.marker([site.lat, site.lng], { icon: markerIcon(L, cfg.dot, false), title: site.name, zIndexOffset: zForStatus(site.status) });
      // Hover label so a dot is identifiable without opening it.
      marker.bindTooltip(site.name, { direction: "top", offset: [0, -8], opacity: 0.95 });
      marker.on("click", () => {
        setSelected(site); setSheet("detail");
        try {
          if (window.innerWidth < 768) {
            const z = map.getZoom();
            map.panTo(cameraTarget(map, site.lat, site.lng, z), { animate: true, duration: 0.4 });
          }
        } catch { /* never crash on a camera move */ }
      });
      cluster.addLayer(marker); // filter effect prunes to the active statuses
      markersRef.current[site.id] = marker;
    });
  }, [mapReady, SITES]);

  // ── EMPHASISE THE SELECTED MARKER ─────────────────────────────────────────
  // Kept separate from the build effect so changing selection just re-skins the
  // affected markers instead of rebuilding the whole field.
  useEffect(() => {
    const L = (window as any).L;
    if (!L) return;
    SITES.forEach((site) => {
      const m = markersRef.current[site.id];
      if (!m) return;
      const sel = selected?.id === site.id;
      m.setIcon(markerIcon(L, STATUS_CONFIG[site.status].dot, sel));
      m.setZIndexOffset(sel ? SELECTED_Z : zForStatus(site.status));
    });
  }, [selected, SITES, mapReady]);

  // ── INVALIDATE SIZE ───────────────────────────────────────────────────────
  useEffect(() => {
    const t = setTimeout(() => mapInstanceRef.current?.invalidateSize(), 80);
    return () => clearTimeout(t);
  }, [listOpen, sheet]);

  // ── DEEP LINKING ──────────────────────────────────────────────────────────
  // Capture ?site=<id> at first render, BEFORE the URL-sync effect below can
  // clear it (that race was silently dropping incoming deep links).
  const initialSiteId = useRef(
    typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("site") : null
  );
  const deepLinkApplied = useRef(false);
  // A pin opened by a link (from a news story, say): Back should return to that story,
  // not close the sheet, until the reader closes it and opens something themselves.
  const openedByLink = useRef(false);
  useEffect(() => { if (sheet === "hidden") openedByLink.current = false; }, [sheet]);

  // Open the deep-linked project once its data is available. Norman's sites are
  // bundled and present on first render; other cities arrive from the API.
  useEffect(() => {
    if (deepLinkApplied.current) return;
    const id = initialSiteId.current;
    if (!id) { deepLinkApplied.current = true; return; }
    if (SITES.length === 0) return; // wait for data
    const s = SITES.find(x => x.id === id);
    // Norman starts from the bundled list, which lacks pins added in the admin
    // since the last build — keep waiting for the live API before giving up.
    if (!s && dataState === "loading") return;
    deepLinkApplied.current = true;
    if (s) {
      openedByLink.current = true;
      setSelected(s);
      setSheet("detail");
      // flyTo needs a laid-out map; in a hidden/zero-size tab Leaflet computes a
      // NaN path and throws, which would take the whole page down. Jump instead,
      // and never let a camera move crash the app.
      const fly = () => {
        const map = mapInstanceRef.current;
        if (!map) return;
        try {
          const size = map.getSize();
          if (size.x > 0 && size.y > 0) map.flyTo(cameraTarget(map, s.lat, s.lng, 17), 17, { duration: 0.8 });
          else map.setView([s.lat, s.lng], 17, { animate: false });
        } catch { try { map.setView([s.lat, s.lng], 17, { animate: false }); } catch { /* ignore */ } }
      };
      mapReady ? fly() : setTimeout(fly, 400);
    }
  }, [SITES, mapReady, dataState]);

  // When the live list replaces the bundled one, swap a selection made from the
  // bundle for its live copy (current status, edits, photo).
  useEffect(() => {
    if (!selected) return;
    const fresh = SITES.find(x => x.id === selected.id);
    if (fresh && fresh !== selected) setSelected(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [SITES]);

  // Keep ?site=<id> in sync with the selection so a project is shareable — but
  // only after the initial deep link is resolved, so we never wipe the incoming
  // ?site= before it can be applied.
  useEffect(() => {
    if (typeof window === "undefined" || !deepLinkApplied.current) return;
    const u = new URL(window.location.href);
    if (selected) u.searchParams.set("site", selected.id);
    else u.searchParams.delete("site");
    quietUrl(u);
    if (selected) track("open_project", { project_id: selected.id, project_name: selected.name });
  }, [selected]);

  // ── BASE LAYER ────────────────────────────────────────────────────────────
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !baseLayerRef.current || !aerialLayerRef.current) return;
    if (baseMap === "aerial") {
      map.removeLayer(baseLayerRef.current);
      aerialLayerRef.current.addTo(map);
    } else {
      map.removeLayer(aerialLayerRef.current);
      baseLayerRef.current.addTo(map);
    }
  }, [baseMap]);

  // ── PLSS GRID ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const map = mapInstanceRef.current;
    const L = (window as any).L;
    if (!map || !L) return;
    if (showGrid) {
      gridLayerRef.current = L.tileLayer(
        "https://gis.blm.gov/arcgis/rest/services/Cadastral/BLM_Natl_PLSS_CadNSDI/MapServer/tile/{z}/{y}/{x}",
        { attribution: "BLM PLSS", maxZoom: 19, opacity: 0.55 }
      ).addTo(map);
    } else {
      if (gridLayerRef.current) { map.removeLayer(gridLayerRef.current); gridLayerRef.current = null; }
    }
  }, [showGrid]);

  // ── PARCELS ───────────────────────────────────────────────────────────────
  const showParcelsRef = useRef(false);
  const baseMapRef     = useRef<"street" | "aerial">("street");
  showParcelsRef.current = showParcels;
  baseMapRef.current     = baseMap;

  async function fetchParcels() {
    const map = mapInstanceRef.current;
    const L = (window as any).L;
    if (!map || !L) return;
    const b = map.getBounds();
    const bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].join(",");
    const color = baseMapRef.current === "aerial" ? "#ffffff" : "#e67e22";
    setParcelLoading(true);
    try {
      const res = await fetch(
        `${PARCEL_SERVICE}/query?where=1%3D1&geometry=${encodeURIComponent(bbox)}` +
        `&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects` +
        `&outFields=F_ADD,STREET_NAME&f=geojson&resultRecordCount=500`
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const geojson = await res.json();
      if (parcelLayerRef.current) { map.removeLayer(parcelLayerRef.current); parcelLayerRef.current = null; }
      if (!showParcelsRef.current) return;
      parcelLayerRef.current = L.geoJSON(geojson, {
        style: { color, weight: 1, opacity: 0.8, fillOpacity: 0.05, fillColor: color },
        onEachFeature: (f: any, layer: any) => {
          const p = f.properties;
          if (p?.STREET_NAME) layer.bindTooltip(`${p.F_ADD ?? ""} ${p.STREET_NAME}`.trim(), { sticky: true });
        },
      }).addTo(map);
    } catch (e) { console.error("Parcel fetch error", e); }
    setParcelLoading(false);
  }

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (!showParcels) {
      if (parcelLayerRef.current) { map.removeLayer(parcelLayerRef.current); parcelLayerRef.current = null; }
      return;
    }
    fetchParcels();
    map.on("moveend", fetchParcels);
    return () => { map.off("moveend", fetchParcels); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showParcels]);

  useEffect(() => {
    if (showParcelsRef.current) fetchParcels();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseMap]);

  // ── HELPERS ───────────────────────────────────────────────────────────────
  // Jump to a linked pin; turn its stage's filter back on if it was hidden,
  // or the selection would be dropped straight away.
  function goToSite(site: DevelopmentSite) {
    if (!activeFilters.has(site.status)) setActiveFilters(prev => new Set([...Array.from(prev), site.status]));
    flyTo(site);
  }

  function flyTo(site: DevelopmentSite) {
    setSelected(site);
    const map = mapInstanceRef.current;
    if (!map) return;
    try { map.flyTo(cameraTarget(map, site.lat, site.lng, 17), 17, { duration: 0.8 }); } catch { /* never crash on a camera move */ }
  }

  // Frame a point with its nearest project, so the list is never empty:
  // street level when something is close, wider when the nearest is farther.
  function frameNear(lat: number, lng: number) {
    const map = mapInstanceRef.current;
    const L = (window as any).L;
    if (!map || !L) return;
    const k = Math.cos((lat * Math.PI) / 180);
    const nearest = SITES
      .filter(x => activeFilters.has(x.status) && Number.isFinite(x.lat) && Number.isFinite(x.lng) && !(x.lat === 0 && x.lng === 0))
      .sort((p1, p2) => ((p1.lat - lat) ** 2 + ((p1.lng - lng) * k) ** 2) - ((p2.lat - lat) ** 2 + ((p2.lng - lng) * k) ** 2))[0];
    try {
      if (nearest) {
        const dLat = Math.abs(nearest.lat - lat) * 1.3 + 0.002, dLng = Math.abs(nearest.lng - lng) * 1.3 + 0.002;
        map.flyToBounds(L.latLngBounds([[lat - dLat, lng - dLng], [lat + dLat, lng + dLng]]), { maxZoom: 15, padding: [30, 30], duration: 0.8 });
      } else {
        map.flyTo([lat, lng], 15, { duration: 0.8 });
      }
    } catch { /* a camera move never takes the page down */ }
  }
  function clearAnchor() {
    if (addrMarkerRef.current) { addrMarkerRef.current.remove(); addrMarkerRef.current = null; }
    if (userMarkerRef.current) { userMarkerRef.current.remove(); userMarkerRef.current = null; }
    setAnchor(null);
  }

  // A typed street address that isn't a project: look it up (OpenStreetMap's
  // Nominatim, only on a button press, never per keystroke, per its usage
  // policy), mark it, and let the list show the projects nearest it.
  async function goToAddress(text: string) {
    const map = mapInstanceRef.current;
    const L = (window as any).L;
    const q = text.trim();
    if (!map || !L || !q) return;
    setGeoState("busy");
    try {
      const town = SITE.place.split(",")[0];
      const full = new RegExp(`\\b${town}\\b`, "i").test(q) ? q : `${q}, ${SITE.place}`;
      const [lat0, lng0] = SITE.center;
      const u = new URL("https://nominatim.openstreetmap.org/search");
      u.searchParams.set("format", "jsonv2");
      u.searchParams.set("limit", "1");
      u.searchParams.set("countrycodes", "us");
      u.searchParams.set("viewbox", `${lng0 - 0.3},${lat0 + 0.3},${lng0 + 0.3},${lat0 - 0.3}`);
      u.searchParams.set("q", full);
      const r = await fetch(u.toString(), { headers: { Accept: "application/json" } });
      const hits = r.ok ? await r.json() : [];
      const lat = Number(hits?.[0]?.lat), lng = Number(hits?.[0]?.lon);
      // Only accept a spot near this city, so "Main St" can't fly to Ohio.
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat - lat0) > 0.5 || Math.abs(lng - lng0) > 0.5) {
        setGeoState("none");
        return;
      }
      if (addrMarkerRef.current) addrMarkerRef.current.remove();
      if (userMarkerRef.current) { userMarkerRef.current.remove(); userMarkerRef.current = null; }
      addrMarkerRef.current = L.circleMarker([lat, lng], {
        radius: 9, color: "#ffffff", weight: 3, fillColor: "#111827", fillOpacity: 1,
      }).addTo(map).bindTooltip(q, { direction: "top", offset: [0, -10], permanent: true });
      setGeoState("idle");
      setSelected(null);
      setSearch("");          // the list goes back to following the map…
      setInViewOnly(true);    // …nearest this address first
      if (window.innerWidth < 768) setSheet("hidden"); // show the map; "N sites here" opens the list
      setAnchor({ lat, lng, label: q });
      frameNear(lat, lng);
    } catch {
      setGeoState("none");
    }
  }
  // ?new=1 (the news sites' "New on the map" link) opens the recently-added
  // view once the live pins, which carry the dates, have arrived.
  const newLinkApplied = useRef(false);
  useEffect(() => {
    if (newLinkApplied.current || !mapReady || dataState === "loading") return;
    newLinkApplied.current = true;
    if (new URLSearchParams(window.location.search).get("new") === "1" && !initialSiteId.current && SITES.some(isNew)) toggleNewOnly();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, dataState, SITES]);

  // Typing a search leaves the "What's new" view (the chip hides while searching).
  useEffect(() => { setGeoState("idle"); if (search.trim() && newOnly) toggleNewOnly(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [search]);
  function toggleNewOnly() {
    const on = !newOnly;
    setNewOnly(on);
    // Keep ?new=1 in step, so the view can be linked to and survives a reload.
    try {
      const u = new URL(window.location.href);
      on ? u.searchParams.set("new", "1") : u.searchParams.delete("new");
      quietUrl(u);
    } catch { /* ignore */ }
    if (!on) return;
    setSearch("");
    const map = mapInstanceRef.current;
    const L = (window as any).L;
    const pts = SITES.filter(s => isNew(s) && activeFilters.has(s.status) && Number.isFinite(s.lat) && !(s.lat === 0 && s.lng === 0));
    if (!map || !L || !pts.length) return;
    try {
      if (pts.length === 1) map.flyTo([pts[0].lat, pts[0].lng], 15, { duration: 0.8 });
      else map.flyToBounds(L.latLngBounds(pts.map(s => [s.lat, s.lng])), { padding: [40, 40], maxZoom: 15, duration: 0.8 });
    } catch { /* a camera move never takes the page down */ }
  }

  // Center the map on the visitor so they can see what's developing near them.
  function locateMe() {
    const map = mapInstanceRef.current;
    const L = (window as any).L;
    if (!map || !L || typeof navigator === "undefined" || !navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const { latitude, longitude } = pos.coords;
        if (userMarkerRef.current) userMarkerRef.current.remove();
        userMarkerRef.current = L.circleMarker([latitude, longitude], {
          radius: 8, color: "#ffffff", weight: 3, fillColor: "#2563eb", fillOpacity: 1,
        }).addTo(map).bindTooltip("You are here", { direction: "top", offset: [0, -8] });
        if (addrMarkerRef.current) { addrMarkerRef.current.remove(); addrMarkerRef.current = null; }
        setAnchor({ lat: latitude, lng: longitude, label: "your location" });
        setSearch("");
        setInViewOnly(true);
        frameNear(latitude, longitude);
      },
      () => setLocating(false), // permission denied / unavailable — silently no-op
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }

  function toggleFilter(s: SiteStatus) {
    setActiveFilters(prev => { const n = new Set(prev); n.has(s) ? n.delete(s) : n.add(s); return n; });
  }

  // Tenants in each pin's building (from ATLAS), loaded the first time a reader searches.
  const [tenantIndex, setTenantIndex] = useState<Record<string, string[]> | null>(null);
  useEffect(() => {
    if (search.trim() === "" || tenantIndex) return;
    let alive = true;
    fetchTenantIndex(SITE.key).then(ix => { if (alive) setTenantIndex(ix); });
    return () => { alive = false; };
  }, [search, tenantIndex, SITE.key]);
  const q = search.trim().toLowerCase();
  // Every word somewhere, however it's punctuated ("mcdonalds", "7brew").
  const pinText = (s: { name: string; address: string }) => `${s.name} ${s.address}`;
  const byId = new Map(SITES.map(s => [s.id, s]));
  // A business in the building: one of the words in its name, the rest in
  // its name or the project's ("velvet nail lindsey").
  const tenantIn = (id: string, names: string[], ws: string[]) => {
    const pin = byId.get(id);
    return names.find(n => hasAny(n, ws) && hasAll(`${n} ${pin ? pinText(pin) : ""}`, ws));
  };
  const findsAny = (ws: string[]) => SITES.some(s => hasAll(pinText(s), ws)) ||
    Object.entries(tenantIndex || {}).some(([id, names]) => !!tenantIn(id, names, ws));
  let words = searchWords(q);
  let instead = "";
  // Nothing by that name: try the name inside a question, or its right spelling.
  if (q.length >= 4 && SITES.length && !findsAny(words)) {
    const other = looser(q, SITES);
    if (other && findsAny(other)) { words = other; instead = other.join(" "); }
  }
  const tenantHits: Record<string, string> = {};
  if (q.length >= 3 && tenantIndex) {
    for (const [id, names] of Object.entries(tenantIndex)) {
      const hit = tenantIn(id, names, words);
      if (hit) tenantHits[id] = hit;
    }
  }
  const newCount = SITES.filter(isNew).length;
  const filteredSites = SITES.filter(s =>
    activeFilters.has(s.status) &&
    (!newOnly || isNew(s)) &&
    (q === "" || hasAll(pinText(s), words) || !!tenantHits[s.id])
  );

  // ── FILTER MARKERS ────────────────────────────────────────────────────────
  // Add/remove from the cluster group (not the map) so filtered-out sites also
  // drop out of the cluster counts. A search narrows the dots too, so the map
  // shows what the list found.
  const shownKey = filteredSites.map(s => s.id).join("|");
  useEffect(() => {
    const cluster = clusterRef.current;
    if (!cluster) return;
    const shownIds = new Set(shownKey ? shownKey.split("|") : []);
    SITES.forEach((site) => {
      const m = markersRef.current[site.id];
      if (!m) return;
      const shown = shownIds.has(site.id);
      const inCluster = cluster.hasLayer(m);
      if (shown && !inCluster) cluster.addLayer(m);
      else if (!shown && inCluster) cluster.removeLayer(m);
    });
    if (selected && !activeFilters.has(selected.status)) setSelected(null);
  }, [shownKey, activeFilters, selected, SITES, mapReady]);

  // After a pause in typing, frame what the search found: one match centres on
  // it, a handful fits them all. Nothing moves for an empty or very broad search.
  useEffect(() => {
    if (!q || !mapReady) return;
    const t = setTimeout(() => {
      const map = mapInstanceRef.current;
      const L = (window as any).L;
      const pts = filteredSites.filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng) && !(s.lat === 0 && s.lng === 0));
      if (!map || !L || pts.length === 0 || pts.length > 40) return;
      try {
        const size = map.getSize();
        if (!(size.x > 0 && size.y > 0)) return;
        if (pts.length === 1) map.flyTo([pts[0].lat, pts[0].lng], Math.max(map.getZoom(), 15), { duration: 0.6 });
        else map.flyToBounds(L.latLngBounds(pts.map(s => [s.lat, s.lng])), { padding: [40, 40], maxZoom: 16, duration: 0.6 });
      } catch { /* a camera move never takes the page down */ }
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownKey, q, mapReady]);


  // Sidebar list: by default only the pins inside the map view, nearest the
  // centre first, so the list moves with the map. A search looks everywhere
  // (so you can find a project that's off-screen).
  const searching = search.trim() !== "";
  const followMap = inViewOnly && !searching && !newOnly && !!viewport;
  const inView = (s: DevelopmentSite) => !!viewport &&
    s.lat >= viewport.s && s.lat <= viewport.n && s.lng >= viewport.w && s.lng <= viewport.e;
  const listSites = followMap
    ? (() => {
        const k = Math.cos((viewport!.lat * Math.PI) / 180);
        const o = anchor || viewport!;
        const d = (s: DevelopmentSite) => (s.lat - o.lat) ** 2 + ((s.lng - o.lng) * k) ** 2;
        return filteredSites.filter(inView).sort((a, b) => d(a) - d(b));
      })()
    : newOnly
      ? [...filteredSites].sort((a, b) => String(b.addedOn || "").localeCompare(String(a.addedOn || "")))
      : filteredSites;
  // Stage counts in the filter panel follow the list: pins in the map view
  // while the list follows the map, otherwise the whole map.
  const countBase = followMap ? SITES.filter(inView) : SITES;
  const stageCounts = countBase.reduce((m, s) => { m[s.status] = (m[s.status] || 0) + 1; return m; }, {} as Record<string, number>);
  const listMode = { followMap, inViewOnly, searching, totalMatching: filteredSites.length, instead, viewport, stageCounts };

  // Hovering a row in the list points out its pin on the map (when the pin is
  // drawn on its own rather than folded into a cluster bubble).
  function hoverSite(site: DevelopmentSite | null) {
    Object.values(markersRef.current).forEach((m: any) => m?.closeTooltip?.());
    if (!site) return;
    const m = markersRef.current[site.id];
    const cluster = clusterRef.current;
    try {
      const shown = cluster?.getVisibleParent ? cluster.getVisibleParent(m) === m : !!m?._map;
      if (shown) m.openTooltip();
    } catch { /* marker not on the map */ }
  }

  const sans = { fontFamily: "Arial, Helvetica, sans-serif" };
  const sheetOpen = sheet !== "hidden";

  // Does another pin cover the same story? If so, a parcel must sit right at the
  // selected pin to show (so one development's sale price never bleeds onto a
  // sibling pin); a story with a single pin has no such ambiguity.
  const selectedSlug = selected ? slugFromArticles(selected.articles, SITE.homeUrl) : null;
  const articleShared = !!selectedSlug &&
    SITES.filter((s) => slugFromArticles(s.articles, SITE.homeUrl) === selectedSlug).length > 1;

  return (
    <div className="flex flex-col bg-white overflow-hidden" style={{ ...sans, height: "100dvh" }}>

      {/* Crawlable/screen-reader page heading (the UI itself is a full-screen map) */}
      <h1 className="sr-only">
        {SITE.name} Map — commercial and residential development projects
      </h1>

      {/* ── HEADER ── */}
      <header className="shrink-0 z-50" style={{ background: BRAND }}>
        <div className="px-4 py-3 flex items-center justify-between gap-2">
          <button
            onClick={() => { setSelected(null); setSheet("hidden"); mapInstanceRef.current?.setView(SITE.center, SITE.zoom); }}
            className="flex items-center gap-2.5 hover:opacity-85 transition-opacity min-w-0">
            <img src={SITE.icon} alt="" className="h-7 w-7 object-contain rounded shrink-0" />
            <div className="min-w-0">
              <div className="text-white font-bold text-sm leading-tight tracking-tight">{SITE.name}</div>
              <div className="text-white text-[10px] tracking-wide uppercase hidden sm:block">Development Map</div>
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex rounded-lg border border-white/30 bg-black/10 overflow-hidden text-xs font-medium">
              <button onClick={() => setBaseMap("street")}
                className={`px-2.5 py-1.5 transition-colors ${baseMap === "street" ? "bg-white text-black" : "text-white hover:bg-black/20"}`}>
                Map
              </button>
              <button onClick={() => setBaseMap("aerial")}
                className={`px-2.5 py-1.5 transition-colors ${baseMap === "aerial" ? "bg-white text-black" : "text-white hover:bg-black/20"}`}>
                Aerial
              </button>
            </div>
            {PARCEL_SERVICE && (
              <button onClick={() => setShowParcels(!showParcels)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors flex items-center gap-1 ${showParcels ? "bg-white text-black border-white" : "border-white/30 bg-black/10 text-white hover:bg-black/20"}`}>
                {parcelLoading && <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin inline-block" />}
                Parcels
              </button>
            )}
            <a href={GRID_URL} target="_blank" rel="noopener noreferrer"
              className="hidden sm:flex items-center rounded-lg border border-white/20 bg-black/10 hover:bg-black/20 px-3 py-1.5 transition-opacity opacity-80 hover:opacity-100">
              <img src="/grid-logo-white-small.png" alt="GRID Real Estate" className="h-5 object-contain" />
            </a>
            <a href={SITE.homeUrl} target="_blank" rel="noopener noreferrer"
              className="hidden sm:flex items-center rounded-lg border border-white/20 bg-black/10 hover:bg-black/20 px-3 py-1.5 transition-opacity opacity-80 hover:opacity-100">
              <img src={SITE.logo} alt={SITE.name} className="h-5 object-contain" />
            </a>
            <button onClick={() => setListOpen(!listOpen)}
              className="hidden md:block rounded-lg border border-white/30 bg-black/10 hover:bg-black/20 px-2.5 py-1.5 text-xs font-medium text-white transition-colors">
              {listOpen ? "Hide List" : "List View"}
            </button>
          </div>
        </div>
      </header>

      {/* ── BODY ── */}
      <main className="flex flex-row flex-1 overflow-hidden">

        {/* Desktop sidebar */}
        {listOpen && (
          <aside className="hidden md:flex w-80 shrink-0 border-r border-black/10 bg-white flex-col overflow-hidden z-40">
            {selected ? (
              <div className="flex flex-col h-full overflow-y-auto">
                <button onClick={() => setSelected(null)}
                  className="flex items-center gap-2 px-4 py-3 border-b border-black/10 text-sm font-medium hover:bg-black/[0.03] transition-colors shrink-0 text-left w-full"
                  style={{ color: BRAND }}>
                  ← All sites
                </button>
                <SiteDetail site={selected} articleShared={articleShared} onClose={() => setSelected(null)} onPdf={() => setPdfOpen(true)} allSites={SITES} onGo={goToSite} />
              </div>
            ) : (
              <SiteList
                filteredSites={listSites} allSites={SITES}
                listMode={listMode} onToggleInView={() => setInViewOnly(v => !v)} onHover={hoverSite}
                activeFilters={activeFilters} search={search} selected={selected} tenantHits={tenantHits}
                onSearch={setSearch} onToggleFilter={toggleFilter}
                onToggleAll={() => setActiveFilters(p => p.size === ALL_STATUSES.length ? new Set() : new Set(ALL_STATUSES))}
                onSelect={flyTo}
                dataState={dataState} onRetry={() => loadSites()}
                geoState={geoState} onGoToAddress={goToAddress} anchor={anchor} onClearAnchor={clearAnchor}
                newCount={newCount} newOnly={newOnly} onToggleNew={toggleNewOnly}
              />
            )}
          </aside>
        )}

        {/* Map — always fills remaining space */}
        <div className="relative flex-1 min-h-0">
          <div ref={mapRef} className="w-full h-full" />

          {/* On a phone the list is tucked away, so say on the map itself that something is missing. */}
          {(mapFailed || (dataState === "error" && SITES.length === 0)) && (
            <div role="alert" className="absolute left-1/2 top-16 z-[1000] w-[min(20rem,calc(100%-2rem))] -translate-x-1/2 rounded-xl border border-black/10 bg-white p-4 text-center text-sm text-neutral-800 shadow-lg">
              <p>{mapFailed ? "The map didn’t load." : "The projects didn’t load."} Check your connection and try again.</p>
              <button onClick={() => (mapFailed ? window.location.reload() : loadSites())} className="mt-3 rounded-full px-5 py-2 font-semibold text-white" style={{ background: BRAND }}>Try again</button>
            </div>
          )}

          {/* Key: what the pin colours mean. Only the stages that have pins. */}
          {(() => {
            const counts = SITES.reduce((m, s) => { m[s.status] = (m[s.status] || 0) + 1; return m; }, {} as Record<string, number>);
            const stages = ALL_STATUSES.filter(st => counts[st]);
            if (!stages.length) return null;
            return (
              <div className="absolute top-3 left-3 z-[1000]">
                <button
                  onClick={() => setKeyOpen(o => !o)}
                  aria-expanded={keyOpen}
                  aria-controls="map-key"
                  className="flex h-10 items-center gap-1.5 rounded-full border border-black/10 bg-white px-3 text-xs font-semibold text-neutral-800 shadow-md hover:bg-neutral-50">
                  <span className="flex -space-x-1" aria-hidden="true">
                    {stages.slice(0, 4).map(st => (
                      <span key={st} className="h-2.5 w-2.5 rounded-full border border-white" style={{ background: STATUS_CONFIG[st].dot }} />
                    ))}
                  </span>
                  Key
                </button>
                {keyOpen && (
                  <ul id="map-key" className="mt-2 w-56 rounded-xl border border-black/10 bg-white p-2 text-xs shadow-lg">
                    {stages.map(st => (
                      <li key={st} className="flex items-start gap-2 rounded-lg px-2 py-1.5" title={STATUS_CONFIG[st].tip}>
                        <span className="mt-0.5 h-3 w-3 shrink-0 rounded-full border-2 border-white shadow" style={{ background: STATUS_CONFIG[st].dot }} aria-hidden="true" />
                        <span className="flex-1">
                          <span className="font-semibold text-neutral-900">{STATUS_CONFIG[st].label}</span>
                          <span className="block text-[11px] leading-snug text-neutral-500">{STATUS_CONFIG[st].tip}</span>
                        </span>
                        <span className="tabular-nums text-neutral-500">{counts[st]}</span>
                      </li>
                    ))}
                    <li className="flex items-center gap-2 px-2 pt-1.5 pb-1 text-[11px] text-neutral-500 border-t border-black/5 mt-1">
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white" style={{ background: BRAND }} aria-hidden="true">5</span>
                      A number is a group of sites. Tap it to zoom in.
                    </li>
                  </ul>
                )}
              </div>
            );
          })()}

          {/* Locate me — center on the visitor */}
          <button
            onClick={locateMe}
            disabled={locating}
            aria-label="Show my location"
            title="Show my location"
            className="absolute top-3 right-3 z-[1000] flex h-10 w-10 items-center justify-center rounded-full border border-black/10 bg-white shadow-md transition-colors hover:bg-neutral-50 disabled:opacity-60">
            {locating ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-neutral-400 border-t-transparent" />
            ) : (
              <svg viewBox="0 0 24 24" className="h-5 w-5" style={{ color: BRAND }} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3.5" /><path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22" />
              </svg>
            )}
          </button>

          {/* Mobile: floating Sites button — only when sheet is hidden */}
          {!sheetOpen && (
            <button
              onClick={() => setSheet("list")}
              className="md:hidden absolute bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-2 px-5 py-2.5 rounded-full shadow-lg text-sm font-semibold z-[1000]"
              style={{ background: BRAND, color: "white" }}>
              ☰ {followMap ? `${listSites.length} site${listSites.length === 1 ? "" : "s"} here` : "Sites"}
            </button>
          )}

          {/* Mobile bottom sheet — slides up over the map */}
          {sheetOpen && <BackCloses onClose={() => setSheet("hidden")} skip={() => openedByLink.current || window.innerWidth >= 768} />}
          <div
            className={`md:hidden absolute inset-x-0 bottom-0 bg-white rounded-t-2xl shadow-2xl flex flex-col z-[1000] transition-transform duration-300 ease-out ${sheetOpen ? "translate-y-0" : "translate-y-full"}`}
            // Fixed heights: an "auto" sheet grew upward as a pin's details filled in,
            // which Cloudflare's real-visitor data showed as layout shift.
            style={{ height: sheet === "list" ? "82vh" : "60vh", maxHeight: "90vh" }}
          >
            {/* Drag handle */}
            <div className="flex justify-center pt-3 pb-1 shrink-0 cursor-pointer" onClick={() => setSheet("hidden")}>
              <div className="w-10 h-1 rounded-full bg-black/20" />
            </div>

            {/* List view */}
            {sheet === "list" && (
              <>
                <div className="flex items-center justify-between px-4 py-2 shrink-0">
                  <span className="text-base font-bold">Development Sites</span>
                  <button onClick={() => setSheet("hidden")} className="w-8 h-8 flex items-center justify-center rounded-full text-black/60 hover:bg-black/5 text-lg">✕</button>
                </div>
                <div className="flex-1 overflow-hidden flex flex-col min-h-0">
                  <SiteList
                    filteredSites={listSites} allSites={SITES}
                    listMode={listMode} onToggleInView={() => setInViewOnly(v => !v)}
                    activeFilters={activeFilters} search={search} selected={selected} tenantHits={tenantHits}
                    onSearch={setSearch} onToggleFilter={toggleFilter}
                    onToggleAll={() => setActiveFilters(p => p.size === ALL_STATUSES.length ? new Set() : new Set(ALL_STATUSES))}
                    onSelect={(site) => { flyTo(site); setSheet("detail"); }}
                    dataState={dataState} onRetry={() => loadSites()}
                    geoState={geoState} onGoToAddress={goToAddress} anchor={anchor} onClearAnchor={clearAnchor}
                newCount={newCount} newOnly={newOnly} onToggleNew={toggleNewOnly}
                  />
                </div>
                {/* Sponsor footer inside sheet */}
                <div className="shrink-0 border-t border-black/10 flex items-center justify-between px-5 py-3">
                  <a href={GRID_URL} target="_blank" rel="noopener noreferrer"
                    className="flex items-center gap-2 opacity-60 hover:opacity-100 transition-opacity">
                    <img src="/grid-icon.svg" alt="GRID" className="h-5 w-5 object-contain" />
                    <div className="text-xs font-semibold leading-tight">GRID Real Estate</div>
                  </a>
                  <a href={SITE.homeUrl} target="_blank" rel="noopener noreferrer"
                    className="text-xs text-black/60 hover:text-black/70 transition-colors">
                    {SITE.homeLabel} ↗
                  </a>
                </div>
              </>
            )}

            {/* Detail view */}
            {sheet === "detail" && selected && (
              <>
                <div className="flex items-center gap-3 px-4 py-2 border-b border-black/10 shrink-0">
                  <button onClick={() => setSheet("list")}
                    className="text-sm font-medium flex items-center gap-1"
                    style={{ color: BRAND }}>
                    ← Sites
                  </button>
                  <div className="flex-1" />
                  <button onClick={() => setSheet("hidden")}
                    className="w-8 h-8 flex items-center justify-center rounded-full text-black/60 hover:bg-black/5 text-lg">✕</button>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
                  <SiteDetail site={selected} articleShared={articleShared} onClose={() => setSheet("hidden")} onPdf={() => setPdfOpen(true)} allSites={SITES} onGo={goToSite} />
                </div>
              </>
            )}
          </div>
        </div>
      </main>

      {/* ── PDF MODAL ── */}
      {pdfOpen && selected?.planPdf && (
        <div className="fixed inset-0 z-[3000] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <BackCloses onClose={() => setPdfOpen(false)} />
          <div className="bg-white rounded-t-2xl sm:rounded-2xl overflow-hidden w-full sm:max-w-4xl h-[90vh] sm:h-[85vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-3 border-b border-black/10 shrink-0" style={sans}>
              <span className="font-semibold text-sm">{selected.name} — Site Plan</span>
              <button onClick={() => setPdfOpen(false)}
                className="rounded-full w-8 h-8 flex items-center justify-center hover:bg-black/10 transition-colors text-black/60">✕</button>
            </div>
            <iframe src={/^https?:\/\//.test(selected.planPdf) ? selected.planPdf : `/plans/${selected.planPdf}`} className="flex-1 w-full" title={`${selected.name} site plan`} />
          </div>
        </div>
      )}
    </div>
  );
}

// ── SITE DETAIL ───────────────────────────────────────────────────────────────
// The property signal + key assessor facts behind a pin, from ATLAS (GRID Real
// Estate). Keyed off the pin's tied story (parsed from its article links).
// Renders nothing when the pin has no story or ATLAS has no parcel for it.
function ParcelFacts({ site, articleShared }: { site: DevelopmentSite; articleShared: boolean }) {
  const SITE = resolveMapSite();
  const [parcels, setParcels] = useState<Parcel[] | null>(null);
  // Parcels tied to the pin itself (key "pin:<id>", for a site with no story
  // yet) are this pin's for sure; otherwise use the linked story's parcels.
  const [ownParcels, setOwnParcels] = useState(false);
  useEffect(() => {
    const slug = slugFromArticles(site.articles, SITE.homeUrl);
    let alive = true;
    setParcels(null); setOwnParcels(false);
    Promise.all([
      fetchParcels(`pin:${site.id}`, SITE.key),
      slug ? fetchParcels(slug, SITE.key) : Promise.resolve([] as Parcel[]),
    ]).then(([mine, story]) => {
      if (!alive) return;
      if (mine.length) { setParcels(mine); setOwnParcels(true); } else setParcels(story);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site.id]);

  if (!parcels || parcels.length === 0) return null;
  // An article can cover several developments (e.g. Freddy's + Church's + Chipotle),
  // each its own map pin, while ATLAS ties parcels to the story. Show only the
  // parcel that actually sits on THIS pin — the nearest one, and only when it's
  // genuinely at this location — so one pin never shows another's sale price.
  // Falls back to the first parcel only when coordinates are missing.
  const geoPin = Number.isFinite(site.lat) && Number.isFinite(site.lng);
  const geoParcels = parcels.filter((p) => Number.isFinite(p.lat as number) && Number.isFinite(p.lng as number));
  let p: Parcel | null;
  if (ownParcels) {
    p = parcels[0]; // the curator's first parcel for this pin
  } else if (geoPin && geoParcels.length > 0) {
    const nearest = geoParcels
      .map((pc) => ({ pc, d: distMeters(site.lat, site.lng, pc.lat as number, pc.lng as number) }))
      .sort((a, b) => a.d - b.d)[0];
    // When several pins share this story, a parcel must be right at THIS pin
    // (~250m) to avoid showing a sibling's. When this pin is the story's only
    // one, there's no ambiguity, so allow a generous radius (large tracts are
    // fine; only a gross geocode error is excluded).
    p = nearest.d <= (articleShared ? 250 : 2000) ? nearest.pc : null;
  } else {
    p = parcels[0]; // no coords to match on — keep legacy behavior
  }
  if (!p) return null;
  const lead = leadSignal(p);
  const toneStyle =
    lead?.tone === "amber" ? { borderColor: "#fcd34d", background: "#fffbeb", color: "#92400e" }
    : lead?.tone === "green" ? { borderColor: `${BRAND}55`, background: `${BRAND}14`, color: BRAND }
    : { borderColor: "rgba(0,0,0,0.1)", background: "rgba(0,0,0,0.02)", color: "#374151" };
  const facts: [string, string | null][] = [
    ["Owner", p.owner ? `${ownerName(p.owner)}${isInvestorOwned(p) ? " · investor-owned" : ""}` : null],
    ["Last sale", p.salePrice ? `${usd(p.salePrice)}${p.saleParcels && p.saleParcels > 1 ? ` for ${p.saleParcels} lots` : ""}${p.saleDate ? " · " + fmtMonth(p.saleDate) : ""}` : null],
    ["Building", p.sqft ? `${num(p.sqft)} sq ft` : null],
    ["Assessed", usd(p.marketValue)],
  ];
  const shown = facts.filter(([, v]) => v);

  return (
    <div className="px-4 pb-3">
      <div className="text-[10px] font-semibold uppercase tracking-widest text-black/60 mb-2">Property</div>
      {(() => {
        const addr = cleanAddr(p.address);
        const title = p.note || addr;
        const sub = p.note ? addr : null;
        return title ? (
          <div className="mb-2">
            <div className="text-xs font-semibold text-neutral-800 leading-snug">{title}</div>
            {sub && <div className="text-[10px] text-black/60">{sub}</div>}
          </div>
        ) : null;
      })()}
      {lead && (
        <div className="mb-2 flex items-start gap-2 rounded-lg border px-3 py-2" style={toneStyle}>
          <span aria-hidden="true" className="text-sm leading-5">{lead.icon}</span>
          <div className="min-w-0">
            <div className="text-xs font-bold leading-snug">{lead.label}</div>
            {lead.detail && <div className="text-[10px]">{lead.detail}</div>}
          </div>
        </div>
      )}
      {shown.length > 0 && (
        <dl className="space-y-1">
          {shown.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 text-xs">
              <dt className="text-black/60">{k}</dt>
              <dd className="text-right font-medium text-neutral-800">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {Array.isArray(p.tenants) && p.tenants.length > 0 && (
        <div className="mt-2">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-black/60 mb-1">In this building</div>
          <ul className="space-y-0.5">
            {p.tenants.slice(0, 6).map((t, i) => (
              <li key={`${t.suite || ""}-${t.tenant || i}`} className="flex justify-between gap-3 text-xs">
                <span className={t.tenant ? "font-medium text-neutral-800 truncate" : "italic text-black/60"}>
                  {t.tenant || "Vacant"}
                  {!t.tenant && t.sqft ? <span className="not-italic text-black/60"> · {Number(t.sqft).toLocaleString()} sq ft</span> : null}
                </span>
                {t.suite && <span className="shrink-0 text-black/60">{suiteLabel(t.suite)}</span>}
              </li>
            ))}
            {p.tenants.length > 6 && <li className="text-[10px] text-black/60">+{p.tenants.length - 6} more</li>}
          </ul>
        </div>
      )}
      {ownParcels && parcels.length > 1 && (
        <div className="mt-1.5 text-[10px] text-black/60">Plus {parcels.length - 1} more parcel{parcels.length === 2 ? "" : "s"} in this site</div>
      )}
      <a href={GRID_URL} target="_blank" rel="noopener noreferrer"
        className="mt-2 flex items-center gap-1.5 text-[10px] text-black/60 hover:text-black/70 transition-colors">
        <img src="/grid-icon.svg" alt="" className="h-3.5 w-3.5 object-contain" />
        <span>Parcel intelligence powered by <span className="font-bold text-neutral-700">GRID Real Estate</span></span>
      </a>
    </div>
  );
}

// The project's photo (its newest story's cover), linking to that story. Hidden
// if the image fails, so a broken photo never leaves an empty box.
// Story covers are ~1500px originals; the panel is ~400px wide, so ask the
// news site's Cloudflare image resizing for a 640px copy (2x for sharp
// screens; a width the news sites already use, so it adds no new variants).
const NEWS_IMG = /^(https:\/\/(?:www\.)?(?:norman|bixby|noble)okdevelopment\.com)(\/img\/[^?#]+)/;
function panelPhoto(src: string): string {
  const m = NEWS_IMG.exec(src);
  return m ? `${m[1]}/cdn-cgi/image/width=640,fit=scale-down,format=auto,quality=60,onerror=redirect${m[2]}` : src;
}

function SitePhoto({ src, alt, href }: { src: string; alt: string; href?: string }) {
  const [ok, setOk] = useState(true);
  const [fallback, setFallback] = useState(false);
  if (!ok) return null;
  const img = (
    <img src={fallback ? src : panelPhoto(src)} alt={alt} loading="lazy"
      onError={() => (fallback ? setOk(false) : setFallback(true))}
      className="block h-40 w-full object-cover bg-black/[0.04]" />
  );
  return href ? <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Read the latest story: ${alt}`}>{img}</a> : img;
}

function SiteDetail({ site, articleShared, onClose, onPdf, allSites = [], onGo }: { site: DevelopmentSite; articleShared: boolean; onClose: () => void; onPdf: () => void; allSites?: DevelopmentSite[]; onGo?: (s: DevelopmentSite) => void }) {
  const SITE = resolveMapSite();
  // A business that closed and the one that took its spot point at each other.
  const nowHere = allSites.find((s) => s.replaces === site.id);
  const replaced = site.replaces ? allSites.find((s) => s.id === site.replaces) : undefined;
  const sans = { fontFamily: "Arial, Helvetica, sans-serif" };
  const [copied, setCopied] = useState(false);

  // Phones and tablets have their own share menu (Messages, Facebook, Copy).
  const [canShare] = useState(() => typeof navigator !== "undefined" && typeof navigator.share === "function"
    && window.matchMedia("(pointer: coarse)").matches);

  async function shareLink() {
    const url = typeof window !== "undefined"
      ? `${window.location.origin}/?site=${encodeURIComponent(site.id)}`
      : "";
    if (canShare) {
      try {
        await navigator.share({ title: site.name, url });
        track("share", { method: "share_menu", content_type: "project", item_id: site.id });
        return;
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return; // they closed the menu
      }
    }
    track("share", { method: "copy_link", content_type: "project", item_id: site.id });
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked (e.g. insecure context) — select-and-prompt fallback.
      window.prompt("Copy this link:", url);
    }
  }

  return (
    <div className="flex flex-col" style={sans}>
      <div className="h-1 w-full shrink-0" style={{ background: BRAND }} />
      {site.image && (
        <SitePhoto key={site.id} src={site.image} alt={site.name}
          href={[...site.articles].filter((a) => { try { return new URL(a.url).hostname.replace(/^www\./, "") === new URL(SITE.homeUrl).hostname.replace(/^www\./, ""); } catch { return false; } })
            .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))[0]?.url} />
      )}
      <div className="px-4 pt-4 pb-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={site.status} closedOn={site.closedOn} />
          {isNew(site) && <NewBadge addedOn={site.addedOn} />}
        </div>
        <h2 className="mt-2 text-base font-bold text-neutral-900 leading-snug">{site.name}</h2>
        {opensText(site) && <p className="mt-0.5 text-xs font-semibold text-neutral-800">{opensText(site)}</p>}
        <p className="mt-0.5 text-xs text-black/60">{site.address}</p>
        {[nowHere && { lead: "Now at this spot:", s: nowHere }, replaced && { lead: "Replaces", s: replaced }]
          .filter((x): x is { lead: string; s: DevelopmentSite } => !!x)
          .map(({ lead, s }) => (
            <button key={s.id} onClick={() => onGo?.(s)}
              className="mt-2 flex w-full items-center gap-2 rounded-lg border border-black/10 px-2.5 py-1.5 text-left text-xs hover:bg-black/[0.03]">
              <span className="text-black/60 shrink-0">{lead}</span>
              <span className="min-w-0 flex-1 truncate font-semibold" style={{ color: BRAND }}>{s.name}</span>
              <StatusBadge status={s.status} closedOn={s.closedOn} />
            </button>
          ))}
        <button
          onClick={shareLink}
          className="mt-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors hover:bg-black/[0.03]"
          style={{ borderColor: `${BRAND}55`, color: BRAND }}
          aria-live="polite">
          {copied ? (
            <><svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>Link copied</>
          ) : canShare ? (
            <><svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 15V3M8 7l4-4 4 4" /><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" /></svg>Share</>
          ) : (
            <><svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" /><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" /></svg>Copy link</>
          )}
        </button>
      </div>
      <div className="px-4 pb-3">
        <p className="text-sm text-neutral-700 leading-5">{site.description}</p>
      </div>
      <ParcelFacts site={site} articleShared={articleShared} />
      {(() => {
        // Our own stories are "Coverage"; anything else (a business's website,
        // another outlet) is listed separately as a plain link with its domain.
        const home = (() => { try { return new URL(SITE.homeUrl).hostname.replace(/^www\./, ""); } catch { return ""; } })();
        const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
        const own = site.articles.filter((a) => hostOf(a.url) === home);
        const other = site.articles.filter((a) => hostOf(a.url) !== home);
        return (
          <>
            {own.length > 0 && (
              <div className="px-4 pb-3">
                <div className="text-[10px] font-semibold uppercase tracking-widest text-black/60 mb-2">Coverage</div>
                <div className="space-y-2">
                  {own.map((a) => (
                    <a key={a.url} href={a.url} target="_blank" rel="noopener noreferrer" className="flex items-start gap-2 group">
                      <span className="text-xs shrink-0 font-bold mt-0.5" style={{ color: BRAND }}>↗</span>
                      <div>
                        <div className="text-xs group-hover:underline leading-snug" style={{ color: BRAND }}>{a.title}</div>
                        {a.date && <div className="text-[10px] text-black/60 mt-0.5">{a.date}</div>}
                      </div>
                    </a>
                  ))}
                </div>
                <a href={new URL(`/project/${encodeURIComponent(site.id)}`, SITE.homeUrl).href} target="_blank" rel="noopener noreferrer"
                  className="mt-2.5 inline-block text-xs font-semibold hover:underline" style={{ color: BRAND }}>Full project page →</a>
              </div>
            )}
            {other.length > 0 && (
              <div className="px-4 pb-3">
                <div className="text-[10px] font-semibold uppercase tracking-widest text-black/60 mb-2">Links</div>
                <div className="space-y-2">
                  {other.map((a) => (
                    <a key={a.url} href={a.url} target="_blank" rel="noopener noreferrer" className="flex items-start gap-2 group">
                      <span className="text-xs shrink-0 mt-0.5" aria-hidden="true">🔗</span>
                      <div>
                        <div className="text-xs group-hover:underline leading-snug" style={{ color: BRAND }}>{a.title || hostOf(a.url)}</div>
                        <div className="text-[10px] text-black/60 mt-0.5">{hostOf(a.url)}</div>
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </>
        );
      })()}
      {site.documents && site.documents.length > 0 && (
        <div className="px-4 pb-3">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-black/60 mb-2">City records</div>
          <div className="space-y-2">
            {site.documents.map((d) => (
              <a key={d.url} href={d.url} target="_blank" rel="noopener noreferrer" className="flex items-start gap-2 group">
                <span className="text-xs shrink-0 mt-0.5" aria-hidden="true">🏛️</span>
                <span className="text-xs group-hover:underline leading-snug" style={{ color: BRAND }}>{d.title}</span>
              </a>
            ))}
          </div>
        </div>
      )}
      <div className="px-4 pb-5">
        {site.planPdf ? (
          <button onClick={onPdf}
            className="w-full rounded-xl border px-3 py-2 text-xs font-medium text-left flex items-center gap-2"
            style={{ borderColor: BRAND, color: BRAND }}>
            📄 View site plan
          </button>
        ) : site.documents && site.documents.length > 0 ? null : (
          <div className="rounded-xl border border-black/10 bg-black/[0.02] px-3 py-2 text-xs text-black/60">
            No site plan on file yet
          </div>
        )}
        <AlertsLink project={site.name} />
        <a href={`${resolveMapSite().homeUrl}/contact`} target="_blank" rel="noopener"
          className="mt-3 block py-1 text-xs text-neutral-600 hover:underline">
          Know something about this project? <span className="font-semibold" style={{ color: BRAND }}>Tell us</span>
        </a>
      </div>
    </div>
  );
}

// ── SITE LIST ─────────────────────────────────────────────────────────────────
type ListMode = {
  followMap: boolean;     // list is limited to the map viewport right now
  inViewOnly: boolean;    // reader's preference (a search overrides it)
  searching: boolean;
  totalMatching: number;  // sites passing the filters/search, anywhere
  instead: string;        // the words searched when the reader's own found nothing
  viewport: unknown;
  stageCounts: Record<string, number>; // pins per stage, in view or overall
};

function SiteList({ filteredSites, allSites, listMode, onToggleInView, onHover, activeFilters, search, selected, tenantHits = {}, onSearch, onToggleFilter, onToggleAll, onSelect, dataState, onRetry, geoState = "idle", onGoToAddress, anchor = null, onClearAnchor, newCount = 0, newOnly = false, onToggleNew }: {
  filteredSites: DevelopmentSite[];
  allSites: DevelopmentSite[];
  listMode: ListMode;
  onToggleInView: () => void;
  onHover?: (s: DevelopmentSite | null) => void;
  activeFilters: Set<SiteStatus>;
  search: string;
  tenantHits?: Record<string, string>;
  selected: DevelopmentSite | null;
  onSearch: (s: string) => void;
  onToggleFilter: (s: SiteStatus) => void;
  onToggleAll: () => void;
  onSelect: (s: DevelopmentSite) => void;
  dataState: "loading" | "ok" | "error";
  onRetry: () => void;
  geoState?: "idle" | "busy" | "none";
  onGoToAddress?: (q: string) => void;
  anchor?: { lat: number; lng: number; label: string } | null;
  onClearAnchor?: () => void;
  newCount?: number;
  newOnly?: boolean;
  onToggleNew?: () => void;
}) {
  const sans = { fontFamily: "Arial, Helvetica, sans-serif" };
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtered = activeFilters.size < ALL_STATUSES.length;
  // When the map moves, jump the list back to the top (nearest the centre).
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (listMode.followMap && listRef.current) listRef.current.scrollTop = 0; }, [listMode.viewport, listMode.followMap]);

  return (
    <div className="flex flex-col flex-1 overflow-hidden min-h-0" style={sans}>
      {/* Search + filter toggle row */}
      <div className="px-3 pt-2 pb-2 flex gap-2 shrink-0">
        <input type="text" placeholder="Search projects or an address…" aria-label="Search projects or an address" value={search} onChange={e => onSearch(e.target.value)}
          className="flex-1 rounded-lg border border-black/15 px-3 py-2 text-xs focus:outline-none"
          onFocus={e => e.target.style.borderColor = BRAND}
          onBlur={e => e.target.style.borderColor = "rgba(0,0,0,0.15)"} />
        <button
          onClick={() => setFiltersOpen(f => !f)}
          className={`shrink-0 flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${filtersOpen ? "border-transparent text-white" : filtered ? "border-transparent text-white" : "border-black/15 text-black/60"}`}
          style={filtersOpen || filtered ? { background: BRAND } : {}}>
          {filtered && !filtersOpen && <span className="w-1.5 h-1.5 rounded-full bg-white/80" />}
          Filter{filtered && !filtersOpen ? ` (${activeFilters.size})` : ""}
        </button>
      </div>

      {/* What's new: pins added in the last 30 days, newest first. */}
      {onToggleNew && newCount > 0 && !listMode.searching && (
        <div className="px-3 pb-2 shrink-0">
          <button onClick={onToggleNew} aria-pressed={newOnly}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${newOnly ? "border-transparent text-white" : "border-black/15 hover:bg-black/[0.03]"}`}
            style={newOnly ? { background: BRAND } : { color: BRAND }}>
            {newOnly ? "✕ " : ""}Recently added <span className={newOnly ? "text-white" : "text-black/60"}>{newCount}</span>
          </button>
        </div>
      )}

      {/* Collapsible filters */}
      {filtersOpen && (
        <div className="px-3 pb-2 shrink-0">
          <div className="grid grid-cols-2 gap-1 mb-1.5">
            {ALL_STATUSES.map(status => {
              const cfg = STATUS_CONFIG[status];
              const count = listMode.stageCounts[status] || 0;
              const active = activeFilters.has(status);
              return (
                <button key={status} onClick={() => onToggleFilter(status)} title={cfg.tip}
                  className={`flex items-center justify-between rounded-lg px-2 py-1.5 text-xs border transition-all ${active ? "border-black/15 bg-white" : "border-transparent bg-black/[0.02] opacity-40"}`}>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full" style={{ background: cfg.dot }} />
                    <span className="font-medium truncate">{cfg.label}</span>
                  </span>
                  <span className="text-black/60 tabular-nums ml-1">{count}</span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2">
            <button onClick={onToggleAll} className="text-[10px] font-medium hover:opacity-70" style={{ color: BRAND }}>
              {activeFilters.size === ALL_STATUSES.length ? "clear all" : "select all"}
            </button>
            <span className="text-[10px] text-black/60">{listMode.followMap ? "counts for this view" : "counts for the whole map"}</span>
          </div>
        </div>
      )}

      <div className="px-4 py-1.5 border-y border-black/5 shrink-0 flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-black/60">
          {newOnly
            ? `${filteredSites.length} added in the last ${NEW_DAYS} days`
            : listMode.followMap
            ? `${filteredSites.length} in this view`
            : listMode.searching
              ? `${filteredSites.length} match${filteredSites.length === 1 ? "" : "es"} on the whole map`
              : `${filteredSites.length} of ${allSites.length} sites`}
        </span>
        {!listMode.searching && !newOnly && allSites.length > 0 && (
          <button onClick={onToggleInView} className="text-[10px] font-semibold hover:opacity-70 whitespace-nowrap" style={{ color: BRAND }}>
            {listMode.inViewOnly ? `Show all ${listMode.totalMatching}` : "Only what’s on the map"}
          </button>
        )}
      </div>
      {anchor && !listMode.searching && (
        <div className="px-4 py-1.5 border-b border-black/5 shrink-0 flex items-center justify-between gap-2 text-[11px] text-black/60">
          <span className="truncate">Distances from <span className="font-semibold text-neutral-800">{anchor.label}</span></span>
          {onClearAnchor && (
            <button onClick={onClearAnchor} className="shrink-0 font-semibold hover:opacity-70" style={{ color: BRAND }}>Clear</button>
          )}
        </div>
      )}
      <div ref={listRef} className="flex-1 overflow-y-auto min-h-0" onMouseLeave={() => onHover?.(null)}>
        {/* A street address ("1212 W Lindsey"), or nothing matched: offer to go
            there on the map and list what's near it. */}
        {onGoToAddress && search.trim().length >= 4 && (/^\d+\s+\S/.test(search.trim()) || filteredSites.length === 0) && (
          <div className="px-4 py-2.5 border-b border-black/5">
            <button
              onClick={() => onGoToAddress(search)}
              disabled={geoState === "busy"}
              className="flex w-full items-center gap-2 rounded-lg border border-black/10 px-3 py-2 text-left text-xs font-semibold hover:bg-black/[0.03] disabled:opacity-60"
              style={{ color: BRAND }}>
              <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" />
              </svg>
              <span className="min-w-0 flex-1 truncate">
                {geoState === "busy" ? "Finding it…" : <>Go to “{search.trim()}” and see what’s nearby</>}
              </span>
            </button>
            {/^\d+\s+\S/.test(search.trim()) && <ZoningLink address={search.trim()} />}
            {geoState === "none" && (
              <p className="mt-1.5 text-[11px] text-black/60" role="status">
                Couldn’t find that address near here. Try the full street name, like “1212 W Lindsey St”.
              </p>
            )}
          </div>
        )}
        {listMode.instead && filteredSites.length > 0 && (
          <p className="px-4 py-2 border-b border-black/5 text-xs text-black/70" role="status">Nothing matches “{search.trim()}”. Showing results for <strong>{listMode.instead}</strong>.</p>
        )}
        {filteredSites.length === 0 && (
          allSites.length === 0 && dataState === "loading" ? (
            <div className="px-4 py-8 text-center text-xs text-black/60">Loading development projects…</div>
          ) : allSites.length === 0 && dataState === "error" ? (
            <div className="px-4 py-8 text-center text-xs text-black/60">
              Couldn&apos;t load development projects.{" "}
              <button onClick={onRetry} className="font-semibold underline" style={{ color: BRAND }}>Retry</button>
            </div>
          ) : allSites.length === 0 ? (
            // A city whose map has no projects yet (Noble, at launch).
            <div className="px-5 py-8 text-center text-xs leading-relaxed text-black/60">
              <p className="font-semibold text-neutral-800">No projects on the {resolveMapSite().place.split(",")[0]} map yet.</p>
              <p className="mt-1">As new developments are reported, they’ll appear here. Sign up below to hear about them first.</p>
            </div>
          ) : listMode.followMap && listMode.totalMatching > 0 ? (
            <div className="px-4 py-8 text-center text-xs text-black/60">
              No projects on this part of the map.<br />Zoom out or pan, or{" "}
              <button onClick={onToggleInView} className="font-semibold underline" style={{ color: BRAND }}>show all {listMode.totalMatching}</button>.
            </div>
          ) : (
            <div className="px-4 py-8 text-center text-xs text-black/60">No sites match your filters.</div>
          )
        )}
        {filteredSites.map(site => {
          const cfg = STATUS_CONFIG[site.status];
          const isActive = selected?.id === site.id;
          return (
            <button key={site.id} onClick={() => onSelect(site)}
              onMouseEnter={() => onHover?.(site)}
              className={`w-full text-left px-4 py-3 border-b border-black/5 transition-colors ${isActive ? "bg-neutral-50 border-l-2" : "hover:bg-black/[0.02]"}`}
              style={isActive ? { borderLeftColor: BRAND } : {}}>
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm font-semibold text-neutral-900 leading-snug">{site.name}</span>
                <span className="w-2.5 h-2.5 rounded-full shrink-0 mt-1" style={{ background: cfg.dot }} />
              </div>
              <div className="mt-0.5 flex items-baseline gap-1.5 text-xs text-black/60">
                <span className="min-w-0 truncate">{site.address}</span>
                {anchor && <span className="shrink-0 font-medium text-neutral-600 tabular-nums">· {milesLabel(distMeters(anchor.lat, anchor.lng, site.lat, site.lng))}</span>}
              </div>
              {tenantHits[site.id] && <div className="mt-0.5 text-xs font-medium text-neutral-700 truncate">{tenantHits[site.id]} is here</div>}
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1"><StatusBadge status={site.status} closedOn={site.closedOn} />{isNew(site) && <NewBadge addedOn={site.addedOn} />}{opensText(site) && <span className="text-[11px] font-medium text-neutral-600">{opensText(site).replace("Expected to open", "Opens")}</span>}</div>
            </button>
          );
        })}
        {/* On a phone the signup scrolls with the list, so the sheet shows more
            projects; on desktop it stays pinned under the sidebar list. */}
        {filteredSites.length > 0 && <div className="md:hidden"><NewsletterSignup /></div>}
      </div>
      <ZoningLink />
      <div className="hidden md:block shrink-0"><NewsletterSignup /></div>
    </div>
  );
}

// ── ZONING LOOKUP ───────────────────────────────────────────────────────────
// People find this map searching for Norman's zoning map, which it isn't. Send
// them to one: pinned under the list, and offered for an address they type.
// It's from GRID Real Estate, the map's sponsor: labeled, and marked sponsored.
function ZoningLink({ address = "" }: { address?: string }) {
  if (resolveMapSite().key !== "norman") return null;
  return (
    <a href={address ? `${ZONING_URL}?address=${encodeURIComponent(address)}` : ZONING_URL}
      target="_blank" rel="sponsored noopener"
      onClick={() => { try { (window as any).gtag?.("event", "zoning_link", { place: address ? "search" : "list" }); } catch {} }}
      className={address
        ? "mt-1.5 flex w-full items-center justify-between gap-2 rounded-lg border border-black/10 px-3 py-2 text-xs font-semibold hover:bg-black/[0.03]"
        : "shrink-0 flex items-center justify-between gap-3 border-t border-black/10 bg-white px-4 py-2.5 hover:bg-black/[0.02]"}
      style={address ? { color: BRAND } : undefined}>
      <span className="min-w-0">
        <span className={address ? "block" : "block text-xs font-semibold text-neutral-900"}>{address ? "Check this address’s zoning" : "Norman zoning map and lookup"}</span>
        <span className="block text-[11px] font-normal text-neutral-500">From GRID Real Estate</span>
      </span>
      <span aria-hidden="true" className="shrink-0 text-sm" style={{ color: BRAND }}>↗</span>
    </a>
  );
}

// ── PROPERTY ALERTS ─────────────────────────────────────────────────────────
// Under a Norman project's details: GRID's property alerts form, with the
// project filled in as the area (investnorman.com reads ?near=).
function AlertsLink({ project }: { project: string }) {
  if (resolveMapSite().key !== "norman") return null;
  return (
    <a href={`${ALERTS_URL}?near=${encodeURIComponent(project)}#alerts`} target="_blank" rel="sponsored noopener"
      onClick={() => { try { (window as any).gtag?.("event", "alerts_link", { project }); } catch {} }}
      className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-black/10 px-3 py-2.5 hover:bg-black/[0.03]">
      <span className="min-w-0">
        <span className="block text-xs font-semibold" style={{ color: BRAND }}>Get property alerts near here</span>
        <span className="block text-[11px] text-neutral-500">From GRID Real Estate</span>
      </span>
      <span aria-hidden="true" className="shrink-0 text-sm" style={{ color: BRAND }}>↗</span>
    </a>
  );
}

// ── NEWSLETTER SIGNUP ───────────────────────────────────────────────────────
// Inline subscribe box, pinned to the bottom of the list. Posts to the news
// backend's newsletter API (cross-origin — that endpoint sends CORS headers).
function NewsletterSignup() {
  const SITE = resolveMapSite();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [error, setError] = useState("");
  const asked = useRef(""); // the address already questioned: a second press keeps it

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const better = likelySlip(email);
    if (better && asked.current !== email) {
      asked.current = email;
      setState("error");
      setError(`Did you mean ${better}? Fix it, or press Subscribe again to keep yours.`);
      return;
    }
    setState("sending");
    try {
      const res = await fetch(`${SITE.apiOrigin}/api/newsletter/subscribe`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || "failed");
      }
      // Both names, as on the news sites: the total, and which form it was.
      track("sign_up", { method: "newsletter", form: "map" });
      track("newsletter_map", {});
      setState("done");
      setEmail("");
    } catch (err: any) {
      setState("error");
      setError(err?.message?.includes("valid") ? "Please enter a valid email." : "Something went wrong. Try again.");
    }
  }

  return (
    <div className="shrink-0 border-t border-black/10 px-4 py-3 bg-black/[0.015]" style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
      <div className="text-[10px] font-semibold uppercase tracking-widest text-black/60 mb-1.5">Newsletter</div>
      {state === "done" ? (
        <p className="text-xs text-black/60">Thanks for subscribing — we&apos;ll keep you posted on {SITE.name} news.</p>
      ) : (
        <>
          <p className="text-xs text-black/60 mb-2 leading-snug">Get the latest {SITE.name} news in your inbox.</p>
          <form onSubmit={submit} className="flex gap-1.5">
            <input
              type="email"
              aria-label="Email address"
              autoComplete="email"
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="you@email.com"
              className="flex-1 min-w-0 rounded-lg border border-black/15 px-2.5 py-1.5 text-xs focus:outline-none"
              onFocus={e => (e.target.style.borderColor = BRAND)}
              onBlur={e => (e.target.style.borderColor = "rgba(0,0,0,0.15)")}
            />
            <button
              type="submit"
              disabled={state === "sending"}
              className="shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
              style={{ background: BRAND }}>
              {state === "sending" ? "…" : "Subscribe"}
            </button>
          </form>
          {error && <p role="alert" className="mt-1 text-[11px] text-red-600">{error}</p>}
        </>
      )}
    </div>
  );
}
