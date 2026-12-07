/** Presentation-only helpers. Never use these to authorize bookings or calculate capacity. */
export type Scene = "care" | "salon" | "spa" | "lab" | "general";
export function categoryScene(category: string): Scene {
  if (/diagnostic|laborator|lab\b/i.test(category)) return "lab";
  if (/health|clinic|hospital|medical/i.test(category)) return "care";
  if (/spa|wellness/i.test(category)) return "spa";
  if (/salon|beauty|barber/i.test(category)) return "salon";
  return "general";
}
export function initials(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(word => Array.from(word)[0]?.toUpperCase() ?? "").join("") || "?";
}
/** Civil month arithmetic; UTC noon is a label only, not a booking timestamp. */
export function monthShift(month: string, delta: number): string {
  const date = new Date(`${month}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 7);
}
export function monthCells(month: string): (string | null)[] {
  const first = new Date(`${month}-01T12:00:00Z`);
  const leading = (first.getUTCDay() + 6) % 7;
  const next = new Date(`${monthShift(month, 1)}-01T12:00:00Z`);
  const count = Math.round((next.getTime() - first.getTime()) / 86400000);
  const cells: (string | null)[] = Array.from({length: leading}, () => null);
  for (let i = 1; i <= count; i++) cells.push(`${month}-${String(i).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}
