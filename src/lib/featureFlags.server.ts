import { env } from 'cloudflare:workers'

export interface FeatureFlags {
  seasonalSnow: boolean
}

export async function getFeatureFlagsForRequest(): Promise<FeatureFlags> {
  try {
    const seasonalSnow = await env.FLAGS?.getBooleanValue('seasonal_snow', false)
    return { seasonalSnow: Boolean(seasonalSnow) }
  } catch {
    return { seasonalSnow: false }
  }
}
