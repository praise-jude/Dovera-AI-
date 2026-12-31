// The Google Play build of the app adds "VidoraPlay" to its browser identity (capacitor.config.ts, VIDORA_STORE=play).
// Google Play doesn't allow buying digital credits in an app except through Google's own billing, and every VIDORA
// payment is made on royalmancloud.com, so the Play app shows balances only: no packs, prices or links to pay.
export const inPlayApp = typeof navigator !== "undefined" && /\bVidoraPlay\b/.test(navigator.userAgent);
