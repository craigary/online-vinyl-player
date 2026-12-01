import { defineConfig } from 'cf/config'

export default defineConfig({
  worker: {
    name: 'online-vinyl-player',
    compatibilityDate: '2026-11-24',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: '@tanstack/react-start/server-entry',
    observability: {
      enabled: true,
    },
  },
})
