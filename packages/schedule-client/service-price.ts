const MAX_PRICE_MINOR = 100_000_000;

// Convert decimal text exactly to paise. Blank means no listed price or no budget.
export function parseRupees(raw: string): number | null | undefined {
  const value = raw.trim();
  if (!value) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(value)) return undefined;
  const [whole, fraction = ""] = value.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return minor <= MAX_PRICE_MINOR ? minor : undefined;
}

const inr = new Intl.NumberFormat("en-IN", {style:"currency", currency:"INR", maximumFractionDigits:2});

export function listedPrice(amount: number | null | undefined): string | null {
  if (amount == null || !Number.isInteger(amount) || amount < 0 || amount > MAX_PRICE_MINOR) return null;
  return inr.format(amount / 100);
}

export function budgetParam(amount: number | null): string {
  return amount === null ? "" : "&max_price_minor=" + amount;
}
