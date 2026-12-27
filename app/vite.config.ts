import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Older Android phones keep an old built-in browser (Chrome 69 on Android 9).
  // Compile down so the app still opens there instead of showing a blank screen.
  build: { target: ['es2019', 'chrome69', 'safari13'] },
})
