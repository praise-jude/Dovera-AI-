import type { CapacitorConfig } from '@capacitor/cli';

// The app opens the live VIDORA screens (vidora.royalmancloud.com), so every update reaches phones at once —
// nothing to reinstall. Without internet it shows offline.html (packed in the app) with a Try again button.
// Google Play build: VIDORA_STORE=play npx cap sync android && gradlew bundleRelease. It adds "VidoraPlay" to the
// browser identity, so the screens hide buying credits (Play's payment rules; see src/lib/storeMode.ts). Run a plain
// "npx cap sync android" afterwards so the APK on the website stays the normal one.
const play = process.env.VIDORA_STORE === 'play';
const config: CapacitorConfig = {
  appId: 'com.vidora.ai',
  appName: 'VIDORA AI',
  webDir: 'dist',
  backgroundColor: '#0A0B0D',
  server: {
    url: 'https://vidora.royalmancloud.com',
    errorPath: 'offline.html',
  },
  android: {
    backgroundColor: '#0A0B0D',
    ...(play ? { appendUserAgent: 'VidoraPlay' } : {}),
  },
};

export default config;
