import crypto from "node:crypto";

// Korapay checkout (https://developers.korapay.com), the same merchant account royalmancloud.com uses.
// Amounts: we send whole naira and keep kobo in our database. A webhook is never trusted on its own: it only triggers
// verify(), and the verified amount must equal the amount we stored for that reference before credits are given.
const BASE = "https://api.korapay.com/merchant/api/v1";

export const isKorapayConfigured = () => Boolean(process.env.KORAPAY_SECRET_KEY);

async function api(method: "GET" | "POST", path: string, body?: unknown): Promise<any> {
  const key = process.env.KORAPAY_SECRET_KEY;
  if (!key) throw new Error("korapay: not configured");
  const res = await fetch(BASE + path, {
    method,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || j.status === false) throw new Error(`korapay: ${j.message || res.status}`);
  return j.data;
}

export async function initializeCharge(opts: { amountKobo: number; reference: string; email: string; redirectUrl: string; notificationUrl: string; description: string }): Promise<{ checkoutUrl: string }> {
  if (!Number.isInteger(opts.amountKobo / 100)) throw new Error("korapay: amount must be whole naira");
  const d = await api("POST", "/charges/initialize", {
    amount: opts.amountKobo / 100,
    currency: "NGN",
    reference: opts.reference,
    redirect_url: opts.redirectUrl,
    notification_url: opts.notificationUrl,
    narration: opts.description,
    customer: { email: opts.email },
    metadata: { product: "vidora" },
  });
  return { checkoutUrl: String(d.checkout_url) };
}

export async function verifyCharge(reference: string): Promise<{ paid: boolean; status: string; amountKobo: number; currency: string; raw: object }> {
  const d = await api("GET", `/charges/${encodeURIComponent(reference)}`);
  const paid = d.status === "success";
  return {
    paid,
    status: String(d.status ?? "pending"),
    amountKobo: paid ? Math.round(Number.parseFloat(d.amount_paid || d.amount || "0") * 100) : 0,
    currency: String(d.currency ?? ""),
    raw: { status: d.status, amount: d.amount, amount_paid: d.amount_paid, fee: d.fee, payment_reference: d.payment_reference },
  };
}

// Korapay signs JSON.stringify(body.data) with HMAC-SHA256 and the secret key.
export function verifyWebhook(signature: string | undefined, body: any): boolean {
  const key = process.env.KORAPAY_SECRET_KEY;
  if (!key || !signature) return false;
  const want = crypto.createHmac("sha256", key).update(JSON.stringify(body?.data ?? null)).digest("hex");
  const a = Buffer.from(String(signature)), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
