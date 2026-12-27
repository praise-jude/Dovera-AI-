import type { CapacitorConfig } from '@capacitor/cli';

// The app opens the live VIDORA screens (vidora.royalmancloud.com), so every update reaches phones at once —
// nothing to reinstall. Without internet it shows offline.html (packed in the app) with a Try again button.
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
  },
};

export default config;
