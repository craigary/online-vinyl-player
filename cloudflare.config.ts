import { defineConfig } from 'cf/config'

export default defineConfig(({ mode }) => ({
  worker: {
    // The `preview` mode deploys a separate Worker so a feature branch can
    // be checked on a stable preview domain without touching production:
    //   pnpm run deploy:preview
    // Every other mode (production, development, none) keeps the live name.
    name: mode === 'preview' ? 'online-vinyl-player-preview' : 'online-vinyl-player',
    compatibilityDate: '2026-11-24',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: '@tanstack/react-start/server-entry',
    observability: {
      enabled: true,
    },
  },
}))
