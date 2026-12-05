export const UMAMI_WEBSITE_ID = (import.meta.env.VITE_UMAMI_WEBSITE_ID ?? '').trim()

// Swap these two URLs (and VITE_UMAMI_WEBSITE_ID) when migrating to a self-hosted Umami instance.
export const UMAMI_SCRIPT_UPSTREAM_URL = 'https://cloud.umami.is/script.js'
export const UMAMI_COLLECT_UPSTREAM_URL = 'https://gateway.umami.is/api/send'

// Neutral first-party proxy paths to avoid ad-blocker domain and filename rules.
export const UMAMI_PROXY_HOST_URL = '/m'
export const UMAMI_PROXY_SCRIPT_PATH = '/m/s.js'

export const UMAMI_ENABLED = import.meta.env.PROD && UMAMI_WEBSITE_ID.length > 0
