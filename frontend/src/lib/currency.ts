/** Reference conversion factor from base USD-seeded treatment rates to INR. */
export const USD_TO_INR = 85;

const INR_FORMATTER = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

/** Converts a USD-denominated cost into rounded Indian Rupees. */
export function usdToInr(amountUsd: number | null | undefined): number {
  const n = Number(amountUsd ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * USD_TO_INR);
}

/** Formats a USD-denominated cost with Indian grouping without currency symbol (for icon-prefixed KPIs). */
export function formatInrAmountFromUsd(amountUsd: number | null | undefined): string {
  return usdToInr(amountUsd).toLocaleString("en-IN");
}

/** Formats a USD-denominated cost as INR (e.g., ₹4,137). */
export function formatInrFromUsd(amountUsd: number | null | undefined): string {
  return INR_FORMATTER.format(usdToInr(amountUsd));
}
