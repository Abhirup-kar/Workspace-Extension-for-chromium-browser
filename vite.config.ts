import { crx } from '@crxjs/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import manifest from './manifest.json' with { type: 'json' }

const devPort = 5173

// CRXJS 3.0.0 mutates URL.protocol from chrome-extension: to http:.
// Chromium 160 ignores that assignment. Start with the dev server's origin instead.
const crxDevOrigin: Plugin = {
  name: 'crx-dev-origin',
  apply: 'serve',
  transform(code, id) {
    if (id !== '/@crx/client-worker') return
    return code.replace(
      'new URL(req.url)',
      'new URL(req.url.replace(ownOrigin, new URL(import.meta.url).origin))',
    )
  },
}

export default defineConfig(({ command }) => ({
  plugins: [react(), tailwindcss(), crx({ manifest }), crxDevOrigin],
  build: {
    target: `chrome${manifest.minimum_chrome_version}`,
    // Never overwrite the offline bundle with CRXJS's development loaders.
    outDir: command === 'serve' ? 'dist-dev' : 'dist',
  },
  server: {
    host: 'localhost',
    port: devPort,
    strictPort: true,
    ws: { clientPort: devPort },
    cors: { origin: /^chrome-extension:\/\/[a-p]{32}$/ },
  },
}))
