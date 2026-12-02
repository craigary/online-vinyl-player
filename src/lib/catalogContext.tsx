import { createServerFn } from '@tanstack/react-start'
import { createContext, useContext, useMemo, type ReactNode } from 'react'

import { getClientCatalog, type Album, type Catalog, type Track } from '#/lib/catalog'

export const getRegionalCatalogFn = createServerFn({ method: 'GET' }).handler(async () => {
  const { getRegionalCatalogForRequest } = await import('#/lib/catalog.server')
  return getRegionalCatalogForRequest({ applyCookie: true })
})

export const getRegionalAlbumFn = createServerFn({ method: 'GET' })
  .validator((albumSlug: string) => albumSlug)
  .handler(async ({ data: albumSlug }) => {
    const { getRegionalAlbumForRequest } = await import('#/lib/catalog.server')
    return getRegionalAlbumForRequest(albumSlug)
  })

export async function loadInitialCatalog(): Promise<Catalog> {
  const existing = getClientCatalog()
  if (existing) {
    return existing
  }
  return getRegionalCatalogFn()
}

export interface CatalogContextValue {
  catalog: Catalog
  albums: Array<Album>
  albumMap: Map<string, Album>
  trackMap: Map<string, { album: Album; track: Track }>
}

const CatalogContext = createContext<CatalogContextValue | null>(null)

export function CatalogProvider({ catalog, children }: { catalog: Catalog; children: ReactNode }) {
  const value = useMemo<CatalogContextValue>(() => {
    const albumMap = new Map<string, Album>(catalog.albums.map((album) => [album.slug, album]))
    const trackMap = new Map<string, { album: Album; track: Track }>(
      catalog.albums.flatMap((album) =>
        album.tracks.map((track) => [track.id, { album, track }] as const)
      )
    )
    return {
      albumMap,
      albums: catalog.albums,
      catalog,
      trackMap,
    }
  }, [catalog])

  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>
}

export function useCatalog(): CatalogContextValue {
  const value = useContext(CatalogContext)
  if (!value) {
    throw new Error('useCatalog must be used within a CatalogProvider')
  }
  return value
}
