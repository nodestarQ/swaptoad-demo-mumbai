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

// the preview card for Chinese chats: crawlers don't run the app, so /zh/ is a copy of index.html with Chinese tags.
// The app starts in Chinese there (lib/i18n.svelte.ts), and links made on it keep the /zh/ so they preview in Chinese too
const ZH_TEXT = '开卡包，集青蛙，随手换。谁手里有什么，没人看得见。测试网 Demo 已上线。'
const ZH: [string, string][] = [
  ['<html lang="en">', '<html lang="zh-CN">'],
  ['rip packs, collect toads, swap them. with plausible deniability. demo on testnet now.', ZH_TEXT],
  ['"https://swaptoad.xyz/" />', '"https://swaptoad.xyz/zh/" />'],
  ['<meta property="og:locale" content="en_US" />', '<meta property="og:locale" content="zh_CN" />'],
  ['<meta property="og:locale:alternate" content="zh_CN" />', '<meta property="og:locale:alternate" content="en_US" />'],
  ['https://swaptoad.xyz/og.png', 'https://swaptoad.xyz/og-zh.png'],
  ['three swaptoad cards in ultra foil: Eye of The Storm, GigaToad and The Anonymity Set', '三张超闪 swaptoad 卡牌：Eye of The Storm、GigaToad 和 The Anonymity Set'],
]
// the hreflang links name both pages on both: put back the English one the og:url swap above turned into /zh/
const ZH_FIX: [string, string][] = [['hreflang="en" href="https://swaptoad.xyz/zh/"', 'hreflang="en" href="https://swaptoad.xyz/"']]

export default defineConfig({
  plugins: [
    tailwindcss(),
    svelte(),
    ...(phone ? [basicSsl()] : []),
    {
      name: 'zh-page',
      apply: 'build',
      enforce: 'post',
      generateBundle(_, bundle) {
        const page = bundle['index.html']
        if (page?.type !== 'asset') throw new Error('zh-page: no index.html in the bundle')
        let html = String(page.source)
        for (const [en, zh] of [...ZH, ...ZH_FIX]) {
          if (!html.includes(en)) throw new Error(`zh-page: index.html no longer has ${en}`)
          html = html.replaceAll(en, zh)
        }
        this.emitFile({ type: 'asset', fileName: 'zh/index.html', source: html })
      },
    },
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
