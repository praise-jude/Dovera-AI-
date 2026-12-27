import { getSecret, getSetting, setSetting } from "./settings.js";
import { mailConfigured, sendMail } from "./mail.js";

// The fal.ai credit balance, for the control center. fal only shows it to a key with billing permission (the key that
// makes videos usually doesn't have it), so the owner pastes a separate read-only key, kept encrypted.
// https://fal.ai/docs/platform-apis/v1/account/billing
export const FAL_TOP_UP_URL = "https://fal.ai/dashboard/billing";
export type FalBalance = { ok: true; balance: number; currency: string; at: number } | { ok: false; why: "no-key" | "no-permission" | "bad-key" | "failed"; at: number };

async function ask(key: string): Promise<FalBalance> {
  try {
    const r = await fetch("https://api.fal.ai/v1/account/billing?expand=credits", { headers: { authorization: `Key ${key}` }, signal: AbortSignal.timeout(15_000) });
    if (r.status === 401) return { ok: false, why: "bad-key", at: Date.now() };
    if (r.status === 403) return { ok: false, why: "no-permission", at: Date.now() };
    const j: any = await r.json().catch(() => ({}));
    const bal = Number(j?.credits?.current_balance);
    if (!r.ok || !Number.isFinite(bal)) return { ok: false, why: "failed", at: Date.now() };
    return { ok: true, balance: Math.round(bal * 100) / 100, currency: String(j.credits.currency ?? "USD"), at: Date.now() };
  } catch {
    return { ok: false, why: "failed", at: Date.now() };
  }
}

let cache: FalBalance | null = null;
export async function falBalance(fresh = false): Promise<FalBalance> {
  if (!fresh && cache && Date.now() - cache.at < 5 * 60_000) return cache;
  const billingKey = await getSecret("fal_billing_key");
  const key = billingKey || process.env.FAL_KEY;
  if (!key) return (cache = { ok: false, why: "no-key", at: Date.now() });
  const r = await ask(key);
  // Without a billing key, the video key is tried; if fal refuses it, a billing key is what's missing.
  cache = !billingKey && !r.ok && (r.why === "no-permission" || r.why === "bad-key") ? { ok: false, why: "no-key", at: Date.now() } : r;
  return cache;
}

// Saves a billing key only if fal accepts it for the balance.
export async function saveFalBillingKey(key: string | null): Promise<FalBalance> {
  if (!key) { await setSetting("fal_billing_key", null); cache = null; return falBalance(true); }
  const r = await ask(key);
  if (r.ok) { await setSetting("fal_billing_key", key, true); cache = r; }
  return r;
}

export async function falLowAt(): Promise<number> {
  const v = Number(await getSetting("fal_low_at"));
  return Number.isFinite(v) && v > 0 ? v : 10;
}

// Checked every hour on the live server: when the balance is under the warning level, the owners get one email a day.
export async function checkFalLow(): Promise<"low-sent" | "low" | "ok" | "unknown"> {
  const b = await falBalance(true);
  if (!b.ok) return "unknown";
  const lowAt = await falLowAt();
  if (b.balance >= lowAt) return "ok";
  const last = Number(await getSetting("fal_low_alerted_at")) || 0;
  if (Date.now() - last < 23 * 3600_000 || !mailConfigured()) return "low";
  const owners = (process.env.OWNER_EMAILS ?? "").split(",").map((e) => e.trim()).filter((e) => e && !e.endsWith(".local"));
  const site = (process.env.PUBLIC_URL || "https://vidora.royalmancloud.com").replace(/\/$/, "");
  for (const to of owners) {
    await sendMail(to, `VIDORA: fal.ai balance is low ($${b.balance.toFixed(2)})`,
      `Your fal.ai balance is $${b.balance.toFixed(2)}, under your warning level of $${lowAt}.\n\nWhen it runs out, customers can't make videos. Add credit here:\n${FAL_TOP_UP_URL}\n\nControl center: ${site} → Credits → Open the control center\n\nVIDORA by Royalman Cloud`).catch(() => {});
  }
  await setSetting("fal_low_alerted_at", String(Date.now()));
  console.log(`[fal] balance $${b.balance} under $${lowAt}: owners emailed`);
  return "low-sent";
}

let timer: NodeJS.Timeout | null = null;
export function startFalWatch() {
  if (timer) return;
  timer = setInterval(() => { void checkFalLow().catch(() => {}); }, 3600_000);
  timer.unref?.();
  setTimeout(() => { void checkFalLow().catch(() => {}); }, 60_000).unref?.();
}
