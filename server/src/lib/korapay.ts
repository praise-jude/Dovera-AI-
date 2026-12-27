import { createHmac, timingSafeEqual } from "node:crypto";

const SECRET_KEY = process.env.KORAPAY_SECRET_KEY || "";
const BASE_URL = "https://api.korapay.com/merchant/api/v1";

export function isKorapayConfigured(): boolean {
  return Boolean(SECRET_KEY);
}

class KorapayError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

interface KorapayEnvelope {
  status: boolean;
  message?: string;
  data: any;
}

async function korapayFetch<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${SECRET_KEY}`,
      "Content-Type": "application/json",
      ...opts.headers,
    },
  });
  const body = (await res.json().catch(() => null)) as KorapayEnvelope | null;
  if (!res.ok || body?.status === false) {
    throw new KorapayError(body?.message || `Korapay request failed (${res.status})`, res.status);
  }
  return body!.data as T;
}

export async function initializeCharge(opts: {
  amountKobo: number;
  reference: string;
  email: string;
  redirectUrl: string;
  notificationUrl: string;
  description: string;
}): Promise<{ checkoutUrl: string }> {
  // Korapay expects amount in Naira (not kobo/cents) for charge/initialize or handles standard request structure
  const amountNaira = opts.amountKobo / 100;
  const data = await korapayFetch<{ checkout_url: string }>("/charges/initialize", {
    method: "POST",
    body: JSON.stringify({
      reference: opts.reference,
      amount: amountNaira,
      currency: "NGN",
      customer: { email: opts.email },
      notification_url: opts.notificationUrl,
      redirect_url: opts.redirectUrl,
      description: opts.description,
      channels: ["card", "bank_transfer", "ussd"],
    }),
  });
  return { checkoutUrl: data.checkout_url };
}

export async function verifyCharge(reference: string): Promise<{ paid: boolean; amountKobo: number; currency: string; status: string; raw: any }> {
  const data = await korapayFetch<any>(`/charges/${encodeURIComponent(reference)}`);
  const status = data?.status; // e.g. "success", "failed", "pending"
  const paid = status === "success";
  const amountPaidNaira = Number(data?.amount ?? 0);
  return {
    paid,
    amountKobo: Math.round(amountPaidNaira * 100),
    currency: data?.currency || "NGN",
    status,
    raw: data,
  };
}

export function verifyWebhook(signatureHeader: string | undefined, bodyObj: any): boolean {
  if (!signatureHeader || !SECRET_KEY) return false;
  const computedHash = createHmac("sha256", SECRET_KEY)
    .update(JSON.stringify(bodyObj))
    .digest("hex");
  const computedBuf = Buffer.from(computedHash, "utf8");
  const givenBuf = Buffer.from(signatureHeader, "utf8");
  if (computedBuf.length !== givenBuf.length) return false;
  return timingSafeEqual(computedBuf, givenBuf);
}