import type { Metadata, Viewport } from "next";
import "./globals.css";

// Per-city metadata, chosen at build time via NEXT_PUBLIC_MAP_SITE (defaults to
// Norman). Keep in sync with data/mapSite.ts.
const META = {
  norman: {
    name: "Norman Development",
    place: "Norman, Oklahoma",
    mapUrl: "https://map.normanokdevelopment.com",
    icon: "/icon.png",
    brand: "#237c5e",
  },
  bixby: {
    name: "Bixby Development",
    place: "Bixby, Oklahoma",
    mapUrl: "https://map.bixbyokdevelopment.com",
    icon: "/icon-bixby.png",
    brand: "#c8203a",
  },
  noble: {
    name: "Noble Development",
    place: "Noble, Oklahoma",
    mapUrl: "https://map.nobleokdevelopment.com",
    icon: "/icon-noble.png",
    brand: "#1e5fbf",
  },
};

const MAP_SITE = process.env.NEXT_PUBLIC_MAP_SITE as keyof typeof META | undefined;
const m = (MAP_SITE && META[MAP_SITE]) || META.norman;

export const metadata: Metadata = {
  title: `${m.name} Map — ${m.place}`,
  description: `Interactive map of commercial and residential development projects across ${m.place}. Track proposed, planned, and under-construction projects with site plans and coverage from ${m.name}.`,
  metadataBase: new URL(m.mapUrl),
  // No canonical or robots here: the Pages middleware (functions/_middleware.js)
  // adds both per host and per pin (?site=). Declaring them here too made Next
  // re-insert the map-root canonical after hydration, so a pin link carried two
  // conflicting canonicals and Google ignored both.
  applicationName: `${m.name} Map`,
  keywords: [
    `${m.place} development`, `${m.place} construction`, `${m.place} new businesses`,
    `${m.place} real estate`, `${m.place} development map`, "commercial development", "residential development",
  ],
  // Raster icons per city so the browser tab / search result shows the brand
  // mark instead of a generic globe.
  icons: { icon: [{ url: m.icon, type: "image/png" }], apple: m.icon, shortcut: m.icon },
  openGraph: {
    title: `${m.name} Map`,
    description: `Track development projects across ${m.place}.`,
    url: m.mapUrl,
    siteName: m.name,
    images: [{ url: m.icon, width: 512, height: 512, alt: `${m.name} Map` }],
  },
  twitter: {
    card: "summary",
    title: `${m.name} Map`,
    description: `Track development projects across ${m.place}.`,
    images: [m.icon],
  },
};

export const viewport: Viewport = { themeColor: m.brand };

// Google Analytics: the same GA4 property as each city's news site (reports
// tell them apart by hostname). One build serves every city, so pick by
// hostname at runtime; nothing loads on *.pages.dev previews or localhost.
// It first keeps the browser's own replaceState as __quietReplace: Analytics
// hooks replaceState and counts every address change as a page view, and the
// map rewrites its address on each pan and zoom.
const GA_SCRIPT = `(function(){window.__quietReplace=history.replaceState.bind(history);window.__quietPush=history.pushState.bind(history);addEventListener('popstate',function(e){if(window.__closeTop&&window.__closeTop())e.stopImmediatePropagation()});var GA={'map.normanokdevelopment.com':'G-Q9ECSPRMP0','map.bixbyokdevelopment.com':'G-X5HJ5JY9L3','map.nobleokdevelopment.com':'G-7DQWYG1VG9'};var id=GA[location.hostname];if(!id)return;if(/(^|; )nd_staff=1/.test(document.cookie)){document.cookie='nd_staff=1; domain='+location.hostname.slice(4)+'; path=/; max-age=31536000; samesite=lax; secure';return}window.dataLayer=window.dataLayer||[];window.gtag=function(){dataLayer.push(arguments)};gtag('js',new Date());gtag('config',id);var t=document.createElement('script');t.async=true;t.src='https://www.googletagmanager.com/gtag/js?id='+id;document.head.appendChild(t);})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <script dangerouslySetInnerHTML={{ __html: GA_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
