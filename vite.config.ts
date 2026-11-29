import { cloudflare } from '@cloudflare/vite-plugin'
import nkzw from '@nkzw/oxlint-config/vite-plus'
import tailwindcss from '@tailwindcss/vite'
import { devtools } from '@tanstack/devtools-vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { defineConfig, lazyPlugins, type Plugin } from 'vite-plus'

function buildFontsPlugin(): Plugin {
  let buildPromise: Promise<void> | null = null
  const ensureFonts = () => {
    buildPromise ??= import('./scripts/build-font.ts')
      .then(({ buildFonts }) => buildFonts())
      .catch((error: unknown) => {
        buildPromise = null
        throw error
      })
    return buildPromise
  }

  return {
    name: 'build-fonts',
    async buildStart() {
      await ensureFonts()
    },
    async configureServer() {
      await ensureFonts()
    },
  }
}

const config = defineConfig({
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
  plugins: lazyPlugins(() => [
    devtools(),
    buildFontsPlugin(),
    cloudflare({ viteEnvironment: { name: 'ssr' } }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ]),
})

export default config
