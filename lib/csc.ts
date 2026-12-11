export const ADMIN_WHATSAPP = "918875131557";
export const MAX_DOCS = 10;
export const TOKEN_REFRESH_MS = 30_000;

export const WORK_TYPES = [
  { value: "Cash Deposit", label: "Cash Jama" },
  { value: "Cash Withdrawal", label: "Cash Nikasi" },
  { value: "Office Work", label: "Office Kaam" },
  { value: "Other Service", label: "Dusri Seva" },
] as const;

export type WorkType = (typeof WORK_TYPES)[number]["value"];

export function workLabel(value: string): string {
  return WORK_TYPES.find((w) => w.value === value)?.label ?? value;
}

/** AGS-001, AGS-002 ... AGS-999, AGS-1000 (never resets). */
export function formatTokenCode(n: number): string {
  return "AGS-" + (n < 1000 ? String(n).padStart(3, "0") : String(n));
}

export function waLink(phoneWithCountry: string, text: string): string {
  return `https://wa.me/${phoneWithCountry}?text=${encodeURIComponent(text)}`;
}

export function customerWa(mobile10: string, text: string): string {
  return waLink("91" + mobile10, text);
}

export function adminAlertMessage(t: {
  token_code: string;
  customer_name: string;
  mobile: string;
  work_type: string;
  account_no?: string | null;
  description?: string | null;
  referral_name?: string | null;
  referral_mobile?: string | null;
  docs: number;
}): string {
  const lines = [
    `🔔 *Naya Token: ${t.token_code}*`,
    `Naam: ${t.customer_name}`,
    `Mobile: ${t.mobile}`,
    `Kaam: ${workLabel(t.work_type)} (${t.work_type})`,
  ];
  if (t.account_no) lines.push(`Account: ${t.account_no}`);
  if (t.description) lines.push(`Detail: ${t.description}`);
  if (t.referral_name || t.referral_mobile)
    lines.push(`Referral: ${t.referral_name ?? ""} ${t.referral_mobile ?? ""}`.trim());
  if (t.docs) lines.push(`Documents: ${t.docs}`);
  lines.push("— Aviraj Gyan Setu CSC");
  return lines.join("\n");
}

export function timeHi(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}
