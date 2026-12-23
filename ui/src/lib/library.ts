import type { GameView, SessionView, SourceKind } from "../bridge/protocol";

export const OVERDUE_DAYS = 90;
const DAY = 86_400_000;

/** Installed, taking real space, and not played for 90+ days (or never since Shelf/the launcher started counting). */
export function isOverdue(g: GameView, now = Date.now()): boolean {
  if (!g.installed || g.sizeBytes < 200 * 1024 ** 2) return false;
  const reference = g.lastPlayed ?? g.firstSeen;
  return now - Date.parse(reference) > OVERDUE_DAYS * DAY;
}

export type SortKey = "recent" | "playtime" | "name" | "size";
export type InstalledFilter = "all" | "installed" | "missing";

export interface LibraryFilter {
  query: string;
  sources: SourceKind[];
  installed: InstalledFilter;
  overdueOnly: boolean;
  showHidden: boolean;
  sort: SortKey;
}

export const defaultFilter: LibraryFilter = {
  query: "",
  sources: [],
  installed: "installed",
  overdueOnly: false,
  showHidden: false,
  sort: "recent",
};

/** Search ignores case, accents and punctuation, in any alphabet: "baldurs gate" finds "Baldur's Gate 3". */
export function normalize(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function filterGames(games: GameView[], f: LibraryFilter, now = Date.now()): GameView[] {
  const q = normalize(f.query);
  const list = games.filter((g) => {
    if (g.hidden && !f.showHidden) return false;
    if (f.installed === "installed" && !g.installed) return false;
    if (f.installed === "missing" && g.installed) return false;
    if (f.sources.length > 0 && !g.sources.some((s) => f.sources.includes(s))) return false;
    if (f.overdueOnly && !isOverdue(g, now)) return false;
    if (q && !normalize(g.title).includes(q) && !(g.path && normalize(g.path).includes(q))) return false;
    return true;
  });
  const byName = (a: GameView, b: GameView) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
  const time = (s: string | null) => (s ? Date.parse(s) : 0);
  switch (f.sort) {
    case "name":
      return list.sort(byName);
    case "playtime":
      return list.sort((a, b) => b.playSeconds - a.playSeconds || byName(a, b));
    case "size":
      return list.sort((a, b) => b.sizeBytes - a.sizeBytes || byName(a, b));
    default:
      return list.sort((a, b) => time(b.lastPlayed) - time(a.lastPlayed) || byName(a, b));
  }
}

/** Sources present in the library, most common first (for filter chips). */
export function sourceCounts(games: GameView[]): [SourceKind, number][] {
  const counts = new Map<SourceKind, number>();
  for (const g of games) for (const s of g.sources) counts.set(s, (counts.get(s) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

/** Stable 32-bit FNV-1a hash, for picking per-title variations (poster scene, palette). */
export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ── Activity ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface DayTotal {
  date: Date;
  seconds: number;
  byGame: Map<number, number>;
}

/** Seconds played per local calendar day for the last <days> days (oldest first), splitting sessions at midnight. */
export function dailyTotals(sessions: SessionView[], days: number, now = new Date()): DayTotal[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const result: DayTotal[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    result.push({ date: d, seconds: 0, byGame: new Map() });
  }
  for (const s of sessions) {
    let start = Date.parse(s.start);
    const end = s.end ? Date.parse(s.end) : Math.min(now.getTime(), start + s.seconds * 1000);
    while (start < end) {
      const dayStart = new Date(start);
      dayStart.setHours(0, 0, 0, 0);
      const next = new Date(dayStart);
      next.setDate(dayStart.getDate() + 1);
      const chunkEnd = Math.min(end, next.getTime());
      const bucket = result.find((r) => r.date.getTime() === dayStart.getTime());
      if (bucket) {
        const secs = (chunkEnd - start) / 1000;
        bucket.seconds += secs;
        bucket.byGame.set(s.gameId, (bucket.byGame.get(s.gameId) ?? 0) + secs);
      }
      start = chunkEnd;
    }
  }
  return result;
}

export function topGames(days: DayTotal[], limit = 5): [number, number][] {
  const totals = new Map<number, number>();
  for (const d of days) for (const [g, s] of d.byGame) totals.set(g, (totals.get(g) ?? 0) + s);
  return [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
}

/** Monday of the week containing <date>, local time. */
export function weekStart(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return d;
}
