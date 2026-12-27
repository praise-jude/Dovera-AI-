// Sends Vidora's emails (sign-in codes) through Resend, the same email service royalmancloud.com uses.
// RESEND_API_KEY turns it on; MAIL_FROM is the sender (an address on a domain verified in Resend).
// Never throws: resolves { ok, error }.
export const mailConfigured = () => !!process.env.RESEND_API_KEY;

export async function sendMail(to: string, subject: string, text: string): Promise<{ ok: boolean; error?: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: "email not configured (RESEND_API_KEY)" };
  const from = process.env.MAIL_FROM || "VIDORA <no-reply@royalmancloud.com>";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, text, reply_to: "info@royalmancloud.com" }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) return { ok: true };
    return { ok: false, error: `resend ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}` };
  } catch (e) {
    return { ok: false, error: `resend ${(e as Error).message}` };
  }
}
