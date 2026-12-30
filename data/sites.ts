// What a pin looks like. The pins themselves are edited in the news site's admin and
// come from /api/sites.
//
// status options:
//   "proposed"           — announced or rumored, no city filing yet
//   "planned"            — platted, city council approved, or permits filed
//   "under-construction" — actively being built
//   "completed"          — open / finished
//   "cancelled"          — officially withdrawn or abandoned
//   "no-plans"           — vacant/known site with nothing filed yet (people ask)
//   "closed"             — a business that has shut down

export type SiteStatus = "proposed" | "planned" | "under-construction" | "completed" | "cancelled" | "no-plans" | "closed";

export interface Article {
  title: string;
  url: string;
  date: string;
}

export interface DevelopmentSite {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  status: SiteStatus;
  description: string;
  articles: Article[];
  planPdf?: string;
  image?: string; // newest linked story's cover photo (from /api/sites)
  closedOn?: string; // status "closed": when it shut down, "YYYY-MM-DD" or "YYYY-MM"
  opens?: string; // not open yet: when it's expected to open, as reported ("Spring 2027")
  replaces?: string; // id of the closed/vacant pin this business took over
  documents?: { title: string; url: string }[]; // city agendas, staff reports, plats (links)
  addedOn?: string; // "YYYY-MM-DD" the pin was added (from /api/sites); recent ones show "New"
}
