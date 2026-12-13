import { randomBytes } from 'node:crypto'

import { cloudflare } from '@cloudflare/vite-plugin'
import nkzw from '@nkzw/oxlint-config/vite-plus'
import tailwindcss from '@tailwindcss/vite'
import { devtools } from '@tanstack/devtools-vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { redact } from '@tanstack/redact/vite'
import viteReact from '@vitejs/plugin-react'
import { defineConfig, lazyPlugins, type Plugin } from 'vite-plus'

// Avoid cloudflared's default QUIC (UDP) transport which is often blocked or unstable on mobile/corporate networks
process.env.TUNNEL_TRANSPORT_PROTOCOL ??= 'http2'

const appBuildId =
  (process.env.APP_BUILD_ID ??= `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`)

function buildFontsPlugin(): Plugin {
  let buildPromise: Promise<Record<string, string>> | null = null
  const ensureFonts = () => {
    buildPromise ??= import('./scripts/build-font.ts')
      .then(async ({ buildFonts, getFontVersions }) => {
        await buildFonts()
        return getFontVersions()
      })
      .catch((error: unknown) => {
        buildPromise = null
        throw error
      })
    return buildPromise
  }

  return {
    name: 'build-fonts',
    async config() {
      const fontVersions = await ensureFonts()
      return {
        define: {
          __FONT_VERSIONS__: JSON.stringify(fontVersions),
        },
      }
    },
  }
}

const config = defineConfig({
  define: {
    __APP_BUILD_ID__: JSON.stringify(appBuildId),
  },
  staged: {
    '*': 'vp check --fix',
  },
  fmt: {
    ignorePatterns: ['src/routeTree.gen.ts', 'public/fonts/**'],
    semi: false,
    singleQuote: true,
    sortImports: true,
    sortTailwindcss: { functions: ['cn'], stylesheet: './src/styles.css' },
    trailingComma: 'es5',
  },
  lint: {
    extends: [nkzw],
    env: nkzw.env,
    ignorePatterns: ['src/routeTree.gen.ts', 'public/fonts/**'],
    jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
    rules: { 'vite-plus/prefer-vite-plus-imports': 'error' },
    options: { typeAware: true, typeCheck: true },
  },
  resolve: { tsconfigPaths: true },
  server: {
    allowedHosts: ['.trycloudflare.com'],
  },
  preview: {
    allowedHosts: ['.trycloudflare.com'],
  },
  plugins: lazyPlugins(() => [
    devtools(),
    buildFontsPlugin(),
    cloudflare({ viteEnvironment: { name: 'ssr' } }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
    redact(),
  ]),
})

export default config
