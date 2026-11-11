import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'

// PHONE=1 serves https on the LAN: phones only allow the camera and crypto on secure origins.
// The chain and the relayer are proxied through the same origin, so the phone needs one URL and no mixed content.
const phone = !!process.env.PHONE

// which build this is: baked into the app and written to version.json next to it. A phone whose build differs from
// the server's offers a reload, see lib/status.svelte.ts
const BUILD = process.env.BUILD_ID ?? new Date().toISOString()

// cross-origin isolation gives bb.js SharedArrayBuffer, so proofs use every core.
// credentialless instead of require-corp keeps Google Fonts working. Safari ignores it and proves single threaded
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

export default defineConfig({
  plugins: [
    tailwindcss(),
    svelte(),
    ...(phone ? [basicSsl()] : []),
    {
      name: 'version-file',
      apply: 'build',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD }) })
      },
    },
  ],
  define: { __BUILD__: JSON.stringify(BUILD) },
  server: {
    host: true,
    port: 5180,
    headers: isolation,
    proxy: {
      // RPC_TARGET and RELAY_TARGET point a second dev server at a second chain and relayer, for tests
      '/rpc': { target: process.env.RPC_TARGET ?? 'http://127.0.0.1:8545', changeOrigin: true, rewrite: () => '/' },
      '/relay': { target: process.env.RELAY_TARGET ?? 'http://127.0.0.1:8787', changeOrigin: true },
    },
  },
  preview: { host: true, port: 5180, headers: isolation },
  optimizeDeps: {
    exclude: ['@aztec/bb.js', '@noir-lang/noirc_abi', '@noir-lang/acvm_js', '@noir-lang/noir_js'],
  },
  resolve: { conditions: ['browser'] },
  build: { target: 'es2022' },
  worker: { format: 'es' },
})
