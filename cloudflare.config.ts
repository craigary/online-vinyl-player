import { bindings, defineConfig, exports } from 'cf/config'

export default defineConfig({
  worker: {
    name: 'online-vinyl-player',
    compatibilityDate: '2026-11-24',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: './src/server.ts',
    observability: { enabled: false },
    exports: {
      PresenceRoom: exports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      PRESENCE_ROOM: bindings.durableObject({
        worker: 'online-vinyl-player',
        exportName: 'PresenceRoom',
      }),
    },
  },
})
