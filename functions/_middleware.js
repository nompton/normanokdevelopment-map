// One static build (Norman default) serves every city's map, so the baked <head>
// is Norman's. This Pages middleware rewrites title/description/OG/canonical per
// hostname and injects robots + JSON-LD, so map.bixbyokdevelopment.com reports
// Bixby to crawlers and social cards (which read the static HTML and can't run
// the client-side hostname detection). It also serves /robots.txt and
// /sitemap.xml per host — neither exists as a static file in the export.
// `view` is the opening center and zoom, the same as data/mapSite.ts.
const META = {
  norman: {
    name: 'Norman Development', place: 'Norman, Oklahoma', url: 'https://map.normanokdevelopment.com',
    og: 'https://normanokdevelopment.com/brand/nd-og.png',
    home: 'https://normanokdevelopment.com', icon: '/icon.png', theme: '#237c5e',
    view: [35.2226, -97.4395, 13],
    social: ['https://www.facebook.com/normandevelopment', 'https://www.instagram.com/normandevelopment'],
  },
  bixby: {
    name: 'Bixby Development', place: 'Bixby, Oklahoma', url: 'https://map.bixbyokdevelopment.com',
    og: 'https://bixbyokdevelopment.com/brand/bd-og.png',
    home: 'https://bixbyokdevelopment.com', icon: '/icon-bixby.png', theme: '#c8203a',
    view: [35.942, -95.8833, 13],
    social: ['https://www.facebook.com/bixbydevelopment', 'https://www.instagram.com/bixbydevelopment'],
  },
  noble: {
    name: 'Noble Development', place: 'Noble, Oklahoma', url: 'https://map.nobleokdevelopment.com',
    og: 'https://nobleokdevelopment.com/brand/noble-og.png',
    home: 'https://nobleokdevelopment.com', icon: '/icon-noble.png', theme: '#1e5fbf',
    view: [35.1387, -97.3939, 14],
  },
}
// Crawlers that resell what they collect, and SEO tools. Same list as the news site's
// functions/utils/guard.js. AI crawlers are welcome, so they aren't on it.
const UNWANTED = ['Diffbot', 'omgili', 'omgilibot', 'ImagesiftBot', 'img2dataset', 'FirecrawlAgent', 'Crawl4AI', 'ApifyBot', 'SemrushBot', 'AhrefsBot', 'MJ12bot', 'DotBot', 'DataForSeoBot', 'BLEXBot', 'Baiduspider']
const setAttr = (attr, value) => ({ element(el) { el.setAttribute(attr, value) } })
const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Tells the news site's error log (its admin's Today page) when the map itself breaks:
// our own scripts only, not browser add-ons or a reader's connection. Same rules as
// window.__oops in the news site's index.html.
const OOPS = `<script>(function(){
var sent=[],ours=location.origin+'/_next/',to=/^https:\\/\\/map\\./.test(location.origin)&&location.origin.replace('//map.','//')+'/api/page-error';
var SKIP=/^\\s*[{<]|^(Error|\\[object Object\\])?$|Failed to fetch|Load failed|NetworkError|network connection|abort|cancell?ed|ResizeObserver|^Script error|Minified React error #(418|423|425)/i;
window.__oops=function(err){try{
var msg=String((err&&err.message)||err||'').slice(0,300);
if(sent.length>=3||sent.indexOf(msg)>=0||SKIP.test(msg))return;sent.push(msg);
var at=String((err&&err.stack)||'').match(/\\/_next\\/[^\\s)]+:\\d+:\\d+/);
if(to)navigator.sendBeacon(to,JSON.stringify({msg:msg,at:at?at[0]:'',path:'/map'}));
}catch(e){}};
window.addEventListener('error',function(e){if(e.filename&&e.filename.indexOf(ours)===0)window.__oops(e.error||e.message)});
window.addEventListener('unhandledrejection',function(e){if(e.reason&&String(e.reason.stack).indexOf(ours)>=0)window.__oops(e.reason)});
})();</script>`

// Recover from a deploy: for a minute or so after one, the page can come from one
// version and its scripts or styles from the other, which answers "not found"
// and leaves a blank or unstyled map. When one of our files fails, wait until it
// arrives, or until the page no longer asks for it, then reload. At most 3
// reloads in 10 minutes. First in <head>, so it's listening before any file
// loads. (The news site has its own in index.html.)
const HEAL = `<script>(function(){
var busy=false,KEY='nd_map_heal';
function reload(){try{var now=Date.now();
var past=JSON.parse(sessionStorage.getItem(KEY)||'[]').filter(function(t){return now-t<600000});
if(past.length>=3){window.__oops('Its scripts kept failing to load');return}
sessionStorage.setItem(KEY,JSON.stringify(past.concat(now)));}catch(e){return}
location.reload();}
window.addEventListener('error',function(e){
var el=e.target,url=el&&(el.tagName==='SCRIPT'?el.src:el.tagName==='LINK'?el.href:'');
if(busy||!url||url.indexOf(location.origin+'/_next/')!==0)return;
busy=true;var tries=0,path=url.slice(location.origin.length);
(function next(){tries++;
fetch(url,{cache:'reload'}).then(function(r){return r.ok&&/javascript|css/.test(r.headers.get('content-type')||'')})
.then(function(good){return good||tries<3?good:fetch(location.href,{cache:'reload'}).then(function(r){return r.ok?r.text():path}).then(function(h){return h.indexOf(path)<0})})
.catch(function(){return false}).then(function(ready){
if(ready)reload();else if(tries<20)setTimeout(next,Math.min(1000*tries,5000));});
})();},true);})();</script>`

// What app/page.tsx loads once it's running, asked for with the page itself so a
// phone isn't waiting on one file to learn about the next. Same addresses as there.
const HEAD_START = ['/vendor/leaflet-1.9.4/leaflet.css', '/vendor/markercluster-1.5.3/MarkerCluster.css', '/vendor/markercluster-1.5.3/MarkerCluster.Default.css']
  .map((h) => `<link rel="preload" as="style" href="${h}">`).join('') +
  ['/vendor/leaflet-1.9.4/leaflet.js', '/vendor/markercluster-1.5.3/leaflet.markercluster.js']
    .map((h) => `<link rel="preload" as="script" href="${h}">`).join('')
function centerTile([lat, lng, z]) {
  const n = 2 ** z, r = lat * Math.PI / 180
  return `https://tile.openstreetmap.org/${z}/${Math.floor((lng + 180) / 360 * n)}/${Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n)}.png`
}

function siteFor(host) {
  return /bixby/i.test(host) ? META.bixby : /noble/i.test(host) ? META.noble : META.norman
}

const STATUS_LABEL = {
  'proposed': 'Proposed', 'planned': 'Planned', 'under-construction': 'Under construction',
  'completed': 'Completed', 'cancelled': 'Cancelled', 'no-plans': 'No active plans', 'closed': 'Closed',
}
// "Closed Nov 2026" for a closed business with a known date; else the stage name.
function statusText(p) {
  const base = STATUS_LABEL[p.status] || 'Development'
  const m = p.status === 'closed' && String(p.closedOn || '').match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/)
  if (!m) return base
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m[2] - 1]
  return `${base} ${m[3] ? `${mon} ${+m[3]}, ${m[1]}` : `${mon} ${m[1]}`}`
}

// Fetch this host's development sites from the news backend, with a short timeout
// and edge caching, so one slow/unreachable API never hangs a map page load.
// Returns [] on any failure (callers fall back to the generic map meta).
async function fetchSites(m) {
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 3000)
    const r = await fetch(`${m.home}/api/sites`, { signal: ctrl.signal, cf: { cacheTtl: 300, cacheEverything: true } })
    clearTimeout(t)
    if (!r.ok) return []
    const data = await r.json()
    return Array.isArray(data) ? data : (data.sites || [])
  } catch { return [] }
}

export async function onRequest(context) {
  const url = new URL(context.request.url)
  const host = url.hostname.toLowerCase()
  // Redirect www.map.* → map.* so both don't get indexed.
  if (host.startsWith('www.')) {
    url.hostname = host.slice(4)
    return Response.redirect(url.toString(), 301)
  }
  // The project's own address skips Cloudflare's bot rules, which belong to the real
  // domains, so it only forwards. (Previews of one build have longer addresses.)
  if (/^(main\.)?normanokdevelopment-map\.pages\.dev$/.test(host)) return Response.redirect(META.norman.url + url.pathname + url.search, 308)
  const m = siteFor(host)
  const isPreview = host.endsWith('.pages.dev')

  // ── robots.txt (per host) ──────────────────────────────────────────────────
  if (url.pathname === '/robots.txt') {
    const body = isPreview
      ? `User-agent: *\nDisallow: /\n`
      : `User-agent: *\nAllow: /\n\n${UNWANTED.map((b) => `User-agent: ${b}\n`).join('')}Disallow: /\n\nSitemap: ${m.url}/sitemap.xml\n`
    return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' } })
  }

  // ── sitemap.xml (per host) — just the map home. Each pin's deep link
  // canonicalises to its project page, which the news site's sitemap lists. ──
  if (url.pathname === '/sitemap.xml') {
    const siteUrls = ''
    const body = `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` +
      `<url><loc>${m.url}/</loc><changefreq>daily</changefreq><priority>0.8</priority></url>` +
      siteUrls +
      `</urlset>`
    return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } })
  }

  const res = await context.next()
  // Only rewrite HTML documents; static assets (icons, logos) pass through.
  if (!(res.headers.get('content-type') || '').includes('text/html')) return res

  // When a deep link (?site=<id>) is shared, render that development's own
  // title/description/OG so social cards and search show the real project — not
  // the generic map. Falls back to the generic map on any miss or fetch failure.
  const siteId = url.searchParams.get('site')
  const proj = (siteId && !isPreview)
    ? (await fetchSites(m)).find(s => s && String(s.id) === String(siteId)) || null
    : null

  const mapDesc = `Interactive map of commercial and residential development projects across ${m.place}. Track proposed, planned, and under-construction projects with site plans and coverage from ${m.name}.`
  const projDesc = proj ? String(proj.description || '').replace(/\s+/g, ' ').trim() : ''
  const title = proj ? `${proj.name} — ${m.name} Map` : `${m.name} Map — ${m.place}`
  const ogTitle = proj ? `${proj.name} — ${m.name} Map` : `${m.name} Map`
  const desc = proj
    ? `${proj.name}${proj.address ? ` · ${proj.address}` : ''} — ${statusText(proj)} in ${m.place}.${projDesc ? ' ' + projDesc : ''}`.slice(0, 300)
    : mapDesc
  // Pins with no written description still get a useful card: where it stands,
  // where it is, and the latest story about it.
  const latest = proj ? [...(proj.articles || [])].filter((a) => { try { return new URL(a.url).hostname.replace(/^www\./, '') === new URL(m.url).hostname.replace(/^www\./, '') } catch { return false } }).sort((a, b) => (Date.parse(b && b.date) || 0) - (Date.parse(a && a.date) || 0))[0] : null
  const projFallback = proj
    ? [`${statusText(proj)}${proj.address ? ` · ${proj.address}` : ''}.`, latest && latest.title ? `Latest: ${latest.title}.` : `Track development projects across ${m.place}.`].join(' ')
    : ''
  const ogDesc = proj ? (projDesc.slice(0, 200) || projFallback) : `Track development projects across ${m.place}.`
  // A pin's deep link shares (og:url) as itself, but its canonical is the pin's
  // project page on the news site: same project, with the stories and property
  // records, so search sends readers there instead of splitting the two.
  const shareUrl = proj ? `${m.url}/?site=${encodeURIComponent(proj.id)}` : m.url
  const canonical = proj ? `${m.home}/project/${encodeURIComponent(proj.id)}` : m.url
  // The static build bakes in Norman's icon everywhere; use this city's, or the
  // project's story photo (from /api/sites `image`) for a pin deep link.
  const iconUrl = m.url + m.icon
  // The news site's photo as a 1200×630 JPEG, the same copy its own pages share:
  // covers are WebP, which Messages on older iPhones and WhatsApp don't show.
  const photo = proj && String(proj.image || '').startsWith(`${m.home}/img/`) ? proj.image.slice(m.home.length).split('?')[0] : ''
  const projImage = photo
    ? `${m.home}/cdn-cgi/image/width=1200,height=630,fit=cover,gravity=auto,format=jpeg,quality=80,onerror=redirect${photo}`
    : proj && /^https:\/\//.test(proj.image || '') ? proj.image
      // No photo: a picture with the project's name and stage (the news repo's workers/share-card).
      : proj ? `${m.home}/share-card/latest/${encodeURIComponent(proj.id)}.png` : ''
  // The plain map shares the city's 1200×630 brand card (a 512² icon only
  // gets Facebook's small square preview).
  const ogImage = projImage || m.og || iconUrl
  const ogImageAlt = projImage ? proj.name : `${m.name} Map`
  // Declaring the size lets Facebook render the large card on the very first
  // share. A photo from somewhere else has no known size, so the tags go.
  const sized = projImage ? projImage.startsWith(m.home) : !!m.og
  const imgW = sized ? '1200' : projImage ? '' : '512', imgH = sized ? '630' : projImage ? '' : '512'
  const sizeTag = (v) => v ? setAttr('content', v) : { element(el) { el.remove() } }

  // Structured data: a WebApplication (the map tool) published by the local news
  // Organization, plus the geographic area it serves. Helps Google understand
  // what the page is and tie it to the brand.
  const jsonld = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: `${m.name} Map`,
    url: m.url,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    browserRequirements: 'Requires JavaScript.',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    description: mapDesc,
    about: { '@type': 'Place', name: m.place },
    areaServed: { '@type': 'City', name: m.place.split(',')[0] },
    publisher: {
      '@type': 'Organization', name: m.name, url: m.home,
      logo: { '@type': 'ImageObject', url: m.url + m.icon },
      ...(m.social ? { sameAs: m.social } : {}),
    },
    isAccessibleForFree: true,
  }

  const headExtra =
    `<link rel="preconnect" href="https://tile.openstreetmap.org">` +
    HEAD_START +
    (isPreview ? '' : `<script>window.__ND_SITES__=fetch(${JSON.stringify(`${m.home}/api/sites`)},{cache:'no-store'});window.__ND_SITES__.catch(function(){})</script>`) +
    // The picture under the middle of the opening view, whatever the screen size.
    (url.searchParams.get('v') || url.searchParams.get('site') ? '' : `<link rel="preload" as="image" fetchpriority="high" href="${centerTile(m.view)}">`) +
    `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, '\\u003c')}</script>` +
    `<link rel="canonical" href="${esc(canonical)}">` +
    (isPreview
      ? `<meta name="robots" content="noindex, nofollow">`
      : `<meta name="robots" content="index, follow, max-image-preview:large">`)

  return new HTMLRewriter()
    .on('title', { element(el) { el.setInnerContent(title) } })
    .on('head', { element(el) { el.prepend(OOPS + HEAL, { html: true }) } })
    .on('meta[name="description"]', setAttr('content', desc))
    .on('meta[name="theme-color"]', setAttr('content', m.theme))
    .on('meta[property="og:title"]', setAttr('content', ogTitle))
    .on('meta[property="og:description"]', setAttr('content', ogDesc))
    .on('meta[property="og:url"]', setAttr('content', shareUrl))
    .on('meta[property="og:site_name"]', setAttr('content', m.name))
    .on('link[rel="icon"]', setAttr('href', m.icon))
    .on('link[rel="shortcut icon"]', setAttr('href', m.icon))
    .on('link[rel="apple-touch-icon"]', setAttr('href', m.icon))
    .on('meta[property="og:image"]', setAttr('content', ogImage))
    .on('meta[property="og:image:alt"]', setAttr('content', ogImageAlt))
    .on('meta[property="og:image:width"]', sizeTag(imgW))
    .on('meta[property="og:image:height"]', sizeTag(imgH))
    .on('meta[name="twitter:card"]', setAttr('content', projImage || m.og ? 'summary_large_image' : 'summary'))
    .on('meta[name="twitter:title"]', setAttr('content', ogTitle))
    .on('meta[name="twitter:description"]', setAttr('content', ogDesc))
    .on('meta[name="twitter:image"]', setAttr('content', ogImage))
    .on('head', { element(el) { el.append(headExtra, { html: true }) } })
    .transform(res)
}
