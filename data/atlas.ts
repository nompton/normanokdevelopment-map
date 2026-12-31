// ATLAS (GRID Real Estate portal) parcel facts for a pin's tied story — a small
// TS port of the news site's lib/atlas.js so the map can show the property
// signal (a sale, a permit, a tenant) behind a development pin.
export const ATLAS = "https://portal.thegridre.com";

export interface Permit {
  permit: string;
  category?: string | null;
  date?: string | null;
  kind?: string | null; // "building" | "demolition"
  tenant?: string | null;
  valuation?: number | null;
}
export interface Parcel {
  account: string;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  salePrice?: number | null;
  saleParcels?: number | null; // how many parcels that price covered, when more than one
  saleDate?: string | null;
  sqft?: number | null;
  pricePerSqft?: number | null;
  marketValue?: number | null;
  landUse?: string | null;
  accountType?: string | null;
  subdivision?: string | null;
  owner?: string | null;
  investorOwned?: boolean;
  note?: string | null; // curator's label for this parcel on the story (e.g. "Freddy's pad site")
  permits?: Permit[];
  // Current tenants recorded in ATLAS for this building (suite-level).
  tenants?: { suite: string | null; tenant: string | null; use: string | null; sqft: number | null; since: string | null }[];
}
export interface Lead {
  kind: string;
  icon: string;
  tone: "green" | "amber" | "neutral";
  label: string;
  detail: string;
  date: string;
}

// Great-circle distance in meters — used to match a parcel to the map pin it
// actually sits on, so one article's parcel never shows on a different pin.
export function distMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000, toRad = (d: number) => (d * Math.PI) / 180;
  const p1 = toRad(lat1), p2 = toRad(lat2), dp = toRad(lat2 - lat1), dl = toRad(lng2 - lng1);
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Assessor rows for raw/assembled land often carry a placeholder address like
// "1 Unknown" / "0 Unknown"; treat those as no address so the curator label leads.
export function cleanAddr(a: string | null | undefined): string | null {
  const s = String(a || "").trim();
  if (!s || /^\d*\s*unknown\b/i.test(s)) return null;
  return s;
}

export const usd = (n: number | null | undefined) => (n == null ? null : "$" + Number(n).toLocaleString());
export const num = (n: number | null | undefined) => (n == null ? null : Number(n).toLocaleString());
export function usdShort(n: number | null | undefined): string | null {
  if (n == null) return null;
  const v = Number(n);
  if (!Number.isFinite(v)) return null;
  if (v >= 1_000_000) return "$" + (v / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (v >= 10_000) return "$" + Math.round(v / 1000) + "K";
  return "$" + v.toLocaleString();
}
export function fmtMonth(d?: string | null): string {
  try {
    const [y, m] = String(d).split("-");
    return ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m] + " " + y;
  } catch { return String(d || ""); }
}
// Same rules as the news site (normanokdevelopment src/lib/atlas.js).
// ATLAS flags any non-person owner as an investor. A city, county, state,
// school or church isn't one, and neither is a business that runs its own place
// (Target, QuikTrip, a bank), so only holding-type names get the label.
const PUBLIC_OWNER = /\b(city|town|county|state|united states|board of|school|university|public (works|trust)|authority|technology center|church|diocese|ministr(y|ies))\b/i;
const HOLDING_OWNER = /\b(l ?l ?c|l ?l ?p|lp|limited partnership|trust|trt|investments?|holdings?|properties|realty|developments?|development company)\b/i;
export function isInvestorOwned(p: Pick<Parcel, "owner" | "investorOwned" | "landUse" | "accountType">): boolean {
  if (!p || !p.investorOwned) return false;
  if (/exempt/i.test(`${p.landUse || ""} ${p.accountType || ""}`)) return false;
  const owner = String(p.owner || "");
  return HOLDING_OWNER.test(owner) && !PUBLIC_OWNER.test(owner);
}

// Assessor owner names come title-cased word by word ("City Of Norman");
// lower-case the small joining words after the first, and write LLC, LP and
// compass directions in capitals.
export function ownerName(s?: string | null): string | null {
  const t = String(s || "").trim();
  if (!t) return null;
  return t.split(" ").map((w, i) => (i > 0 && /^(Of|And|The|For|At|In|On|To)$/.test(w) ? w.toLowerCase() : w)).join(" ")
    .replace(/\b(llc|lllp|llp|lp|pllc|ou|nw|ne|sw|se|ii|iii|iv)\b/gi, (w) => w.toUpperCase());
}
export function permitLabel(cat?: string | null): string | null {
  const s = String(cat || "").replace(/^commercial,\s*/i, "").trim();
  return s || null;
}
const BRANDS: Record<string, string> = { "AT&T": "AT&T", ONCUE: "OnCue", QUIKTRIP: "QuikTrip", HTEAO: "HTeaO", FIL: "fil" };
const JOINING_WORD = /^(OF|AND|THE|FOR|AT|IN|ON|TO|BY)$/;
const SHORT_WORD = /^(OF|AND|THE|FOR|AT|IN|ON|TO|BY|INC|CO|NEW|OLD|ONE|TWO|BIG|RED|HOT|ICE|TEA|BAR|INN|SPA|GYM|PET|CAR|SUN)$/;
export function cap(s?: string | null): string | null {
  const t = String(s || "").trim();
  if (!t) return null;
  return t.replace(/\s+(AND|OF|THE|FOR|AT|&)$/, "").replace(/\b([A-Z])([A-Z'&.]+)\b/g, (m: string, a: string, b: string, at: number) => {
    if (BRANDS[m]) return BRANDS[m];
    if (at > 0 && JOINING_WORD.test(m)) return m.toLowerCase();
    return m.length <= 3 && !SHORT_WORD.test(m) ? m : a + b.toLowerCase();
  });
}

export function leadSignal(p: Parcel): Lead | null {
  const permits = (Array.isArray(p.permits) ? p.permits : []).filter(Boolean);
  const latestPermit = permits.reduce<Permit | null>((best, pm) =>
    (!best || String(pm.date || "") > String(best.date || "")) ? pm : best, null);
  const permitYM = latestPermit?.date ? String(latestPermit.date).slice(0, 7) : null;
  const saleYM = p.saleDate ? String(p.saleDate).slice(0, 7) : null;
  const permitIsNewer = !!permitYM && (!saleYM || permitYM >= saleYM);

  if (latestPermit && permitIsNewer) {
    if (latestPermit.kind === "demolition") {
      return { kind: "demolition", icon: "🏚", tone: "amber", label: "Demolition permit", detail: latestPermit.date ? `Filed ${fmtMonth(latestPermit.date)}` : "Permit on file", date: latestPermit.date || "" };
    }
    const who = cap(latestPermit.tenant);
    const kind = permitLabel(latestPermit.category) || "Building permit";
    const bits = [latestPermit.date ? fmtMonth(latestPermit.date) : null, latestPermit.valuation ? usdShort(latestPermit.valuation) : null].filter(Boolean);
    return { kind: who ? "tenant" : "permit", icon: "🏗", tone: "green", label: who || kind, detail: [who ? kind : null, ...bits].filter(Boolean).join(" · "), date: latestPermit.date || "" };
  }
  if (p.salePrice) {
    const bits = [p.saleDate ? fmtMonth(p.saleDate) : null, isInvestorOwned(p) ? "investor buyer" : null].filter(Boolean);
    return { kind: "sale", icon: "💰", tone: "green", label: p.saleParcels && p.saleParcels > 1 ? `Sold with ${p.saleParcels - 1} other ${p.saleParcels === 2 ? "lot" : "lots"} for ${usdShort(p.salePrice)}` : `Last sold for ${usdShort(p.salePrice)}`, detail: bits.join(" · "), date: p.saleDate || "" };
  }
  if (p.owner) {
    return { kind: "owner", icon: "🏢", tone: "neutral", label: ownerName(p.owner) || p.owner, detail: isInvestorOwned(p) ? "Investor-owned" : "Owner of record", date: "" };
  }
  if (p.sqft) {
    return { kind: "size", icon: "📐", tone: "neutral", label: `${num(p.sqft)} sq ft`, detail: [p.accountType, p.landUse].filter(Boolean).join(" · "), date: "" };
  }
  return null;
}

// A pin links to its story via article URLs (post_id isn't populated). Parse the
// story slug from the first article on the news site's own domain.
export function slugFromArticles(articles: { url?: string }[] | undefined, newsOrigin: string): string | null {
  let host = "";
  try { host = new URL(newsOrigin).hostname.replace(/^www\./, ""); } catch { host = ""; }
  for (const a of articles || []) {
    try {
      const url = new URL(a?.url || "");
      // Match by hostname, ignoring www (article links use www.*, homeUrl doesn't).
      if (host && url.hostname.replace(/^www\./, "") !== host) continue;
      const seg = url.pathname.replace(/\/+$/, "").split("/").filter(Boolean).pop();
      if (seg) return seg;
    } catch { /* skip non-URLs */ }
  }
  return null;
}

// Fetch the parcels tied to a story. Guards against ATLAS's per-site echo (so we
// never show another city's data). Returns [] on any error.
export async function fetchParcels(slug: string, siteKey: string): Promise<Parcel[]> {
  try {
    // Norman + Noble share Cleveland County data (ATLAS keys it under 'norman');
    // Bixby (Tulsa) isn't covered. Ask for — and verify the echo against — the
    // Cleveland key for Noble, so Noble pins show parcels and Bixby stays empty.
    const county = siteKey === "noble" ? "norman" : siteKey;
    const r = await fetch(`${ATLAS}/api/public/development?slug=${encodeURIComponent(slug)}&site=${encodeURIComponent(county)}`, { cache: "no-store" });
    const d = await r.json();
    if (d && (!d.site || d.site === county) && Array.isArray(d.parcels)) return d.parcels as Parcel[];
    return [];
  } catch { return []; }
}


// Pin id -> current tenant names recorded in ATLAS for that pin's own parcels
// (suites in a strip, a mall, an office building). Lets the map's search find
// "Velvet Nail Lounge" at the 1300 W Lindsey retail strip. One site-wide call,
// made the first time a reader searches.
export async function fetchTenantIndex(siteKey: string): Promise<Record<string, string[]>> {
  const county = siteKey === "noble" ? "norman" : siteKey;
  try {
    const r = await fetch(`${ATLAS}/api/public/development?site=${encodeURIComponent(county)}`);
    const d = await r.json();
    if (d.site && d.site !== county) return {};
    const byAcct = new Map<string, string[]>();
    for (const p of d.posts || []) for (const pc of p.parcels || []) {
      const names = (pc.tenants || []).map((t: { tenant: string | null }) => t.tenant).filter(Boolean) as string[];
      if (names.length) byAcct.set(String(pc.account), names);
    }
    const out: Record<string, string[]> = {};
    for (const pin of d.pins || []) {
      if (pin.newsSite && pin.newsSite !== siteKey) continue;
      const names = [...new Set((pin.accounts || []).flatMap((a: string) => byAcct.get(String(a)) || []))] as string[];
      if (names.length) out[pin.id] = names;
    }
    return out;
  } catch {
    return {};
  }
}
