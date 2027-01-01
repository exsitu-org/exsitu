import type { ImageUse } from "./image-uses"
import type { MuseumObject, MapBounds, SearchResult, GeospatialResponse, GeospatialBbox, SpatialDocumentResponse } from "../types"
import { strapiDateFilters, type EraDateFilters } from "./era-buckets"

// Node 18+ undici resolves "localhost" to IPv6 ::1; Strapi binds IPv4 only.
function fixLocalhost(url: string): string {
  return url.replace("://localhost", "://127.0.0.1")
}

// Simple in-memory cache with bounds-based keys
const apiCache: Record<string, { data: any; timestamp: number }> = {}
const CACHE_DURATION = 10 * 60 * 1000 // 10 minutes in milliseconds

// Identical requests in flight at the same time share one fetch: on load the
// map, the left panel and the command palette all ask for the same arc data.
const inflightRequests = new Map<string, Promise<any>>()
export function sharedRequest<T>(key: string, load: () => Promise<T>): Promise<T> {
  const pending = inflightRequests.get(key)
  if (pending) return pending
  const request = load().finally(() => inflightRequests.delete(key))
  inflightRequests.set(key, request)
  return request
}

// Rate limiting variables
let lastRequestTime = 0
const MIN_REQUEST_INTERVAL = 200 // Minimum 200ms between requests

// Function to wait for a specified time
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// Generate a cache key for bounds
function getBoundsCacheKey(bounds: MapBounds, page: number, pageSize: number, zoom: number): string {
  // Round bounds to reduce cache fragmentation
  const roundedBounds = {
    north: Math.round(bounds.north * 10) / 10,
    south: Math.round(bounds.south * 10) / 10,
    east: Math.round(bounds.east * 10) / 10,
    west: Math.round(bounds.west * 10) / 10,
  }

  return `bounds:${JSON.stringify(roundedBounds)}:page:${page}:size:${pageSize}:zoom:${Math.floor(zoom)}`
}

// Function to make a rate-limited API request with caching and retry logic
async function fetchWithRateLimit(
  url: string,
  options: RequestInit = {},
  retries = 3,
  cacheKey?: string,
): Promise<any> {
  // Check cache first if a cache key is provided
  if (cacheKey && apiCache[cacheKey] && Date.now() - apiCache[cacheKey].timestamp < CACHE_DURATION) {
    console.log("Using cached data for:", url)
    return apiCache[cacheKey].data
  }

  // Implement rate limiting
  const now = Date.now()
  const timeSinceLastRequest = now - lastRequestTime

  if (timeSinceLastRequest < MIN_REQUEST_INTERVAL) {
    const waitTime = MIN_REQUEST_INTERVAL - timeSinceLastRequest
    console.log(`Rate limiting: waiting ${waitTime}ms before next request`)
    await wait(waitTime)
  }

  lastRequestTime = Date.now()

  try {
    console.log("Fetching from API:", url)
    const response = await fetch(url, options)

    if (!response.ok) {
      // Handle rate limiting specifically
      if (response.status === 429) {
        if (retries > 0) {
          // Get retry-after header or use exponential backoff
          const retryAfter =
            Number.parseInt(response.headers.get("retry-after") || "0") * 1000 || Math.pow(2, 4 - retries) * 1000
          console.log(`Rate limited. Retrying after ${retryAfter}ms. Retries left: ${retries - 1}`)
          await wait(retryAfter)
          return fetchWithRateLimit(url, options, retries - 1, cacheKey)
        } else {
          throw new Error(`Rate limit exceeded. Please try again later.`)
        }
      }

      // Retry on 5xx server errors with exponential backoff
      if (response.status >= 500 && retries > 0) {
        const backoff = Math.pow(2, 3 - retries) * 1000
        console.log(`Server error ${response.status}. Retrying after ${backoff}ms. Retries left: ${retries - 1}`)
        await wait(backoff)
        return fetchWithRateLimit(url, options, retries - 1, cacheKey)
      }

      const errorText = await response.text()
      throw new Error(`HTTP error! status: ${response.status}, message: ${errorText}`)
    }

    const data = await response.json()

    // Cache the successful response if a cache key is provided
    if (cacheKey) {
      apiCache[cacheKey] = { data, timestamp: Date.now() }
    }

    return data
  } catch (error) {
    // fetch throws a TypeError when the connection drops, as on a phone that loses its signal or
    // switches apps. In the browser it is tried again; a build should not wait for a server that is down.
    const dropped = error instanceof TypeError && typeof window !== "undefined"
    if ((dropped || (error instanceof Error && error.message.includes("Rate limit"))) && retries > 0) {
      // Retry with exponential backoff for network errors too
      const retryAfter = Math.pow(2, 4 - retries) * 1000
      console.log(`Network error. Retrying after ${retryAfter}ms. Retries left: ${retries - 1}`)
      await wait(retryAfter)
      return fetchWithRateLimit(url, options, retries - 1, cacheKey)
    }
    throw error
  }
}

// Function to fetch country-level aggregated data
export async function fetchCountryAggregations() {
  const cacheKey = "country-aggregations"

  // Check cache first
  if (apiCache[cacheKey] && Date.now() - apiCache[cacheKey].timestamp < CACHE_DURATION) {
    return apiCache[cacheKey].data
  }

  try {
    const data = await fetchStatsData()
    const result = {
      data: data.countries,
      meta: { total: data.countries.length }
    }

    apiCache[cacheKey] = { data: result, timestamp: Date.now() }
    return result
  } catch (error) {
    console.error("Error fetching country aggregations:", error)
    return { data: [], meta: { total: 0 } }
  }
}

// Function to fetch city-level aggregated data
export async function fetchCityAggregations(bounds: MapBounds) {
  const cacheKey = `city-aggregations:${JSON.stringify(bounds)}`

  // Check cache first
  if (apiCache[cacheKey] && Date.now() - apiCache[cacheKey].timestamp < CACHE_DURATION) {
    return apiCache[cacheKey].data
  }

  try {
    const data = await fetchStatsData()
    // For now, filter cities that have at least some presence in the bounds if possible, 
    // but the stats API gives global city stats.
    const result = {
      data: data.cities,
      meta: { total: data.cities.length }
    }

    apiCache[cacheKey] = { data: result, timestamp: Date.now() }
    return result
  } catch (error) {
    console.error("Error fetching city aggregations:", error)
    return { data: [], meta: { total: 0 } }
  }
}

// Function to fetch global stats data including coordinates
export async function fetchStatsData() {
  const cacheKey = "global-stats-data"

  if (apiCache[cacheKey] && Date.now() - apiCache[cacheKey].timestamp < CACHE_DURATION) {
    return apiCache[cacheKey].data
  }

  try {
    const isServer = typeof window === "undefined"
    // On server, we need an absolute URL. We'll use NEXT_PUBLIC_API_BASE_URL 
    // to derive the host if possible, or rely on the fact that this is usually 
    // called within the same host. For now, since NEXT_PUBLIC_API_BASE_URL is 
    // likely on a different domain (Strapi), we'll assume the local API is 
    // reachable via localhost or similar. However, the most robust way is 
    // to use the absolute URL for the frontend.
    let url = "/api/stats"
    if (isServer) {
      // In a real production app, we'd use an environment variable for the frontend URL
      // For now, let's try to infer it or at least log the attempt
      const origin = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"
      url = fixLocalhost(`${origin}/api/stats`)
    }

    const response = await fetch(url)
    if (!response.ok) throw new Error("Failed to fetch stats")
    const data = await response.json()

    apiCache[cacheKey] = { data, timestamp: Date.now() }
    return data
  } catch (error) {
    console.error("Error fetching stats data:", error)
    throw error
  }
}

// Function to fetch museum objects with optimized fields based on zoom level
export async function fetchMuseumObjects(bounds: MapBounds, page = 1, pageSize = 50, zoom = 0, dates: EraDateFilters = {}) {
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL
 

  // Ensure bounds are valid and not too restrictive
  const validBounds = {
    north: Math.min(bounds.north, 90),
    south: Math.max(bounds.south, -90),
    east: Math.min(bounds.east, 180),
    west: Math.max(bounds.west, -180),
  }

  // Remove the fields parameter as it's causing validation errors
  // Instead, we'll filter the data after receiving it
  const params = new URLSearchParams({
    [`filters[latitude][$gte]`]: validBounds.south.toString(),
    [`filters[latitude][$lte]`]: validBounds.north.toString(),
    [`filters[longitude][$gte]`]: validBounds.west.toString(),
    [`filters[longitude][$lte]`]: validBounds.east.toString(),
    "pagination[pageSize]": pageSize.toString(),
    "pagination[page]": page.toString(),
    populate: "*",
  })
  const dateFilters = strapiDateFilters(dates)
  for (const [key, value] of Object.entries(dateFilters)) params.set(key, value)

  try {
    const isServer = typeof window === "undefined"
    let url = ""

    if (isServer) {
      // On server, call the API directly using the base URL
      url = fixLocalhost(`${apiBaseUrl}/museum-objects?${params.toString()}`)
    } else {
      // On client, use our local proxy
      url = `/api/proxy?${params.toString()}`
    }

    console.log("Full API URL being fetched:", url)
    console.log("Bounds used for fetch:", validBounds)

    // Generate a cache key based on the bounds, pagination, and zoom level
    const cacheKey = getBoundsCacheKey(validBounds, page, pageSize, zoom) + JSON.stringify(dateFilters)

    const data = await fetchWithRateLimit(
      url,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
      },
      3, // 3 retries
      cacheKey, // Pass the cache key
    )

    console.log("API response:", data)

    if (!data || !Array.isArray(data.data)) {
      console.error("Invalid data structure received from API:", data)
      throw new Error("Invalid data structure received from API")
    }

    // If no objects found, log a clear message
    if (data.data.length === 0) {
      console.log("No objects found in the current bounds. Try zooming out or panning to a different area.")
    }

    // Process the data to ensure we use the fields directly
    const processedObjects = data.data.map((obj: MuseumObject) => {
      // No need to extract or derive fields - use them directly
      return obj
    })

    return {
      objects: processedObjects,
      pagination: data.meta.pagination,
    }
  } catch (error) {
    console.error("Error fetching museum objects:", error)
    if (error instanceof Error) {
      console.error("Error name:", error.name)
      console.error("Error message:", error.message)
      if (error instanceof TypeError && error.message.includes("fetch")) {
        console.error(
          "This might be a network error. Please check if the API is accessible from the deployed environment.",
        )
      }
      throw new Error(`Failed to fetch museum objects: ${error.message}`)
    } else {
      console.error("Unknown error type:", typeof error)
      throw new Error("An unknown error occurred while fetching museum objects")
    }
  }
}

// Function to search museum objects by text query (independent of map bounds)
export async function searchMuseumObjects(query: string, page = 1, pageSize = 50) {
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL
  if (!apiBaseUrl) {
    throw new Error("API_BASE_URL is not set")
  }

  const params = new URLSearchParams({
    "_q": query,
    "pagination[pageSize]": pageSize.toString(),
    "pagination[page]": page.toString(),
    "populate": "*",
  })

  try {
    const isServer = typeof window === "undefined"
    const url = isServer
      ? fixLocalhost(`${apiBaseUrl}/museum-objects?${params.toString()}`)
      : `/api/proxy?${params.toString()}`

    const cacheKey = `search:${query}:page:${page}:size:${pageSize}`

    const data = await fetchWithRateLimit(url, {
      method: "GET",
      headers: { "Content-Type": "application/json" },
    }, 3, cacheKey)

    if (!data || !Array.isArray(data.data)) {
      throw new Error("Invalid data structure received from search API")
    }

    return {
      objects: data.data as MuseumObject[],
      pagination: data.meta.pagination as { page: number; pageSize: number; pageCount: number; total: number },
    }
  } catch (error) {
    console.error("Error searching museum objects:", error)
    if (error instanceof Error) {
      throw new Error(`Failed to search museum objects: ${error.message}`)
    }
    throw new Error("An unknown error occurred while searching museum objects")
  }
}

// Function to fetch a limited set of objects for initial filtering
export async function fetchAllMuseumObjects(pageSize = 50) {
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL
 

  try {
    // First, get the total count with a small request
    const countParams = new URLSearchParams({
      "pagination[pageSize]": "1",
      "pagination[page]": "1",
    })

    const countUrl = `/api/proxy?${countParams.toString()}`
    const countData = await fetchWithRateLimit(countUrl, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
    })

    const totalCount = countData.meta.pagination.total

    // Increase pageSize to get more objects for better arc selection
    const actualPageSize = Math.min(200, pageSize) // Get up to 200 objects for better selection

    console.log(`Fetching ${actualPageSize} objects (total available: ${totalCount})`)

    // Remove the fields parameter as it's causing validation errors
    const params = new URLSearchParams({
      "pagination[pageSize]": actualPageSize.toString(),
      "pagination[page]": "1",
      populate: "*",
    })

    const isServer = typeof window === "undefined"
    let url = ""

    if (isServer) {
      // On server, call the API directly using the base URL
      url = fixLocalhost(`${apiBaseUrl}/museum-objects?${params.toString()}`)
    } else {
      // On client, use our local proxy
      url = `/api/proxy?${params.toString()}`
    }

    console.log(`Fetching initial data:`, url)

    const data = await fetchWithRateLimit(url, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
    })

    if (!data || !Array.isArray(data.data)) {
      console.error("Invalid data structure received from API:", data)
      throw new Error("Invalid data structure received from API")
    }

    // Process the data to ensure we use the fields directly
    const processedObjects = data.data.map((obj: MuseumObject) => {
      // No need to extract or derive fields - use them directly
      return obj
    })

    console.log(`Successfully fetched ${processedObjects.length} objects for initial load`)

    return {
      objects: processedObjects,
      pagination: {
        page: 1,
        pageSize: processedObjects.length,
        pageCount: Math.ceil(totalCount / actualPageSize),
        total: totalCount,
      },
    }
  } catch (error) {
    console.error("Error fetching all museum objects:", error)

    // Return empty data instead of mock data
    return {
      objects: [],
      pagination: {
        page: 1,
        pageSize: pageSize,
        pageCount: 1,
        total: 0,
      },
    }
  }
}

// Update the searchLocation function to handle errors better
// Find the searchLocation function and update it to ensure it's working correctly:
export async function searchLocation(query: string): Promise<SearchResult | null> {
  try {
    const params = new URLSearchParams({ q: query, limit: "1" })

    const isServer = typeof window === "undefined"
    let url = `/api/geocode?${params.toString()}`
    if (isServer) {
      const origin = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"
      url = fixLocalhost(`${origin}${url}`)
    }

    const response = await fetch(url)
    if (!response.ok) {
      throw new Error(`Search API returned status: ${response.status}`)
    }

    const data = await response.json()

    if (data.features?.length > 0) {
      const [lng, lat] = data.features[0].center
      const placeName = data.features[0].place_name
        .split(",")
        .map((part: string) => part.trim())
        .filter((part: string) => part !== "")
        .slice(0, 2)
        .join(", ")

      console.log("Found location:", { name: placeName, longitude: lng, latitude: lat })

      return {
        name: placeName,
        longitude: lng,
        latitude: lat,
      }
    }

    console.log("No location found for query:", query)
    return null
  } catch (error) {
    console.error("Error searching location:", error)
    // Return null instead of throwing to prevent breaking the UI
    return null
  }
}

// Function to fetch geospatial data with zoom-based aggregation
export async function fetchGeospatialData(
  zoom: number,
  bounds?: { minLon: number; minLat: number; maxLon: number; maxLat: number },
  filters?: { institutions?: string[]; countries?: string[]; cities?: string[]; dateStart?: number; dateEnd?: number; undated?: boolean; acqDateStart?: number; acqDateEnd?: number; acqUndated?: boolean }
): Promise<GeospatialResponse> {
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL

  const floorZoom = Math.floor(zoom)

  // The backend answers every zoom below 4 with the same country statistics and
  // every zoom 4–6 with the same city clusters. One zoom per band keeps the URL
  // (and so the proxy and browser caches) shared with the left panel's requests.
  const requestZoom = floorZoom < 4 ? 1 : floorZoom < 7 ? 4 : floorZoom
  const params = new URLSearchParams({
    zoom: requestZoom.toString(),
  })

  // Add bounding box only for zoom >= 7 (object level)
  // City-level (4-7) and country-level (< 4) show all arcs globally
  if (floorZoom >= 7 && bounds) {
    params.append('minLon', bounds.minLon.toString())
    params.append('minLat', bounds.minLat.toString())
    params.append('maxLon', bounds.maxLon.toString())
    params.append('maxLat', bounds.maxLat.toString())
  }

  // Add filters (arrays joined with comma for API)
  if (filters?.institutions && filters.institutions.length > 0) {
    params.append('institution', filters.institutions.join(','))
  }
  if (filters?.cities && filters.cities.length > 0) {
    params.append('city', filters.cities.join('|')) // site names contain commas
  }
  if (filters?.countries && filters.countries.length > 0) {
    params.append('country', filters.countries.join(','))
  }
  if (filters?.undated) {
    params.append('undated', 'true')
  } else {
    if (filters?.dateStart !== undefined) params.append('dateStart', filters.dateStart.toString())
    if (filters?.dateEnd !== undefined) params.append('dateEnd', filters.dateEnd.toString())
  }
  if (filters?.acqUndated) {
    params.append('acqUndated', 'true')
  } else {
    if (filters?.acqDateStart !== undefined) params.append('acqDateStart', filters.acqDateStart.toString())
    if (filters?.acqDateEnd !== undefined) params.append('acqDateEnd', filters.acqDateEnd.toString())
  }

  // Generate cache key (sorted for consistency)
  const institutionsKey = filters?.institutions?.sort().join(',') || 'all'
  const citiesKey = filters?.cities?.sort().join(',') || 'all'
  const countriesKey = filters?.countries?.sort().join(',') || 'all'
  const dateKey = filters?.undated ? 'undated' : `${filters?.dateStart ?? ''}-${filters?.dateEnd ?? ''}`
  const acqDateKey = filters?.acqUndated ? 'undated' : `${filters?.acqDateStart ?? ''}-${filters?.acqDateEnd ?? ''}`
  const cacheKey = `geospatial:${requestZoom}:${bounds ? JSON.stringify(bounds) : 'global'}:${institutionsKey}:${citiesKey}:${countriesKey}:${dateKey}:${acqDateKey}`

  try {
    const isServer = typeof window === "undefined"
    let url = ""

    if (isServer) {
      url = fixLocalhost(`${apiBaseUrl}/museum-objects/geospatial?${params.toString()}`)
    } else {
      // Use proxy for client-side calls
      url = `/api/proxy/geospatial?${params.toString()}`
    }

    console.log(`[Geospatial API] Fetching zoom=${floorZoom}`, bounds ? `bbox=[${bounds.minLon.toFixed(2)},${bounds.minLat.toFixed(2)},${bounds.maxLon.toFixed(2)},${bounds.maxLat.toFixed(2)}]` : 'global')

    const data = await sharedRequest(url, () => fetchWithRateLimit(
      url,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
      },
      3,
      cacheKey
    ))

    console.log(`[Geospatial API] Response type=${data.type}, count=${data.data?.length || 0}`)
    return data as GeospatialResponse
  } catch (error) {
    console.error("Error fetching geospatial data:", error)
    throw error
  }
}

export interface DateBucket {
  id: string
  label: string
  count: number
  /** Present on decade buckets only (Time drill-down); century/year/undated buckets omit these. */
  start?: number | null
  end?: number | null
}

export interface DateBucketCounts {
  /** How many artifacts have a picture for each use (lib/image-uses.ts). */
  imageUses?: { id: ImageUse; count: number }[]
  objectDateBuckets: DateBucket[]
  acquisitionBuckets: DateBucket[]
  /** Records with a single exact creation year (object_date_precision='exact'). */
  objectDateExactCount: number
  /** Records with a confirmed (never inferred) single exact acquisition year. */
  acquisitionExactCount: number
  /** Every distinct (earliest, latest) date range present, with how many
   * records share exactly that range — lets the UI detect when a run of
   * century buckets are all made up of the same object(s) (see
   * collapseContiguousBuckets in lib/era-buckets.ts) without an extra
   * per-bucket query. */
  objectDateSpans: { earliest: number; latest: number; count: number }[]
}

// Per-bucket counts for the "Time"/"Acquisition year" left-panel filter sections,
// cross-filtered by the current institution/city/country selection.
export async function fetchDateBucketCounts(
  filters?: { institutions?: string[]; countries?: string[]; cities?: string[]; precise?: string; dates?: ByCountryDateFilters }
): Promise<DateBucketCounts> {
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL
  const params = new URLSearchParams()
  if (filters?.institutions && filters.institutions.length > 0) params.append('institution', filters.institutions.join(','))
  if (filters?.cities && filters.cities.length > 0) params.append('city', filters.cities.join('|')) // site names contain commas
  if (filters?.countries && filters.countries.length > 0) params.append('country', filters.countries.join(','))
  if (filters?.precise) params.append('precise', filters.precise)
  const dateKey: string[] = []
  for (const [key, value] of Object.entries(filters?.dates ?? {})) {
    if (value === undefined) continue
    params.append(key, String(value))
    dateKey.push(`${key}=${value}`)
  }

  const institutionsKey = filters?.institutions?.sort().join(',') || 'all'
  const citiesKey = filters?.cities?.sort().join(',') || 'all'
  const countriesKey = filters?.countries?.sort().join(',') || 'all'
  const cacheKey = `date-buckets:${institutionsKey}:${citiesKey}:${countriesKey}:${filters?.precise || ''}:${dateKey.join('&')}`

  const isServer = typeof window === "undefined"
  const url = isServer
    ? fixLocalhost(`${apiBaseUrl}/museum-objects/date-buckets?${params.toString()}`)
    : `/api/proxy/date-buckets?${params.toString()}`

  const data = await fetchWithRateLimit(
    url,
    { method: "GET", headers: { "Content-Type": "application/json" } },
    3,
    cacheKey
  )
  return data as DateBucketCounts
}

// Decade-level counts within a single Time century bucket (e.g. century="ce-19").
export async function fetchDecadeBucketCounts(
  century: string,
  filters?: { institutions?: string[]; countries?: string[]; cities?: string[] }
): Promise<{ decadeBuckets: DateBucket[] }> {
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL
  const params = new URLSearchParams({ century })
  if (filters?.institutions && filters.institutions.length > 0) params.append('institution', filters.institutions.join(','))
  if (filters?.cities && filters.cities.length > 0) params.append('city', filters.cities.join('|')) // site names contain commas
  if (filters?.countries && filters.countries.length > 0) params.append('country', filters.countries.join(','))

  const institutionsKey = filters?.institutions?.sort().join(',') || 'all'
  const citiesKey = filters?.cities?.sort().join(',') || 'all'
  const countriesKey = filters?.countries?.sort().join(',') || 'all'
  const cacheKey = `date-buckets-decades:${century}:${institutionsKey}:${citiesKey}:${countriesKey}`

  const isServer = typeof window === "undefined"
  const url = isServer
    ? fixLocalhost(`${apiBaseUrl}/museum-objects/date-buckets/decades?${params.toString()}`)
    : `/api/proxy/date-buckets-decades?${params.toString()}`

  const data = await fetchWithRateLimit(
    url,
    { method: "GET", headers: { "Content-Type": "application/json" } },
    3,
    cacheKey
  )
  return data as { decadeBuckets: DateBucket[] }
}

// Function to fetch objects filtered by country (and optionally site/institution) via PostGIS
export interface ByCountryDateFilters {
  dateStart?: number
  dateEnd?: number
  undated?: boolean
  acqDateStart?: number
  acqDateEnd?: number
  acqUndated?: boolean
  images?: ImageUse[]
  /** For the feed: artifacts without an image among the others, not after them. */
  mix?: boolean
}

export async function fetchObjectsByCountry(
  country: string | null,
  page = 1,
  pageSize = 60,
  site?: string,
  institution?: string,
  onlyWithImages = false,
  dateFilters?: ByCountryDateFilters,
  precise?: string,
  unplaced?: PlaceLevel,
  words?: string,
): Promise<{ objects: MuseumObject[]; pagination: { page: number; pageSize: number; pageCount: number; total: number } }> {
  if (!country && !institution && !words && !unplaced) throw new Error("fetchObjectsByCountry: country, institution, words or unplaced is required")
  const params = new URLSearchParams({
    page: page.toString(),
    pageSize: pageSize.toString(),
  })
  if (country) params.set('country', country)
  if (site) params.append('site', site)
  if (precise) params.append('precise', precise)
  if (institution) params.append('institution', institution)
  if (unplaced) params.append('unplaced', unplaced)
  if (words) params.append('q', words)
  if (onlyWithImages) params.append('onlyWithImages', 'true')
  if (dateFilters?.images) params.append('images', dateFilters.images.join(','))
  if (dateFilters?.mix) params.append('mix', 'true')
  if (dateFilters?.undated) {
    params.append('undated', 'true')
  } else {
    if (dateFilters?.dateStart !== undefined) params.append('dateStart', dateFilters.dateStart.toString())
    if (dateFilters?.dateEnd !== undefined) params.append('dateEnd', dateFilters.dateEnd.toString())
  }
  if (dateFilters?.acqUndated) {
    params.append('acqUndated', 'true')
  } else {
    if (dateFilters?.acqDateStart !== undefined) params.append('acqDateStart', dateFilters.acqDateStart.toString())
    if (dateFilters?.acqDateEnd !== undefined) params.append('acqDateEnd', dateFilters.acqDateEnd.toString())
  }

  const dateKey = dateFilters?.undated ? 'undated' : `${dateFilters?.dateStart ?? ''}-${dateFilters?.dateEnd ?? ''}`
  const acqDateKey = dateFilters?.acqUndated ? 'undated' : `${dateFilters?.acqDateStart ?? ''}-${dateFilters?.acqDateEnd ?? ''}`
  const cacheKey = `by-country:${country || ''}:${site || ''}:${precise || ''}:${institution || ''}:page:${page}:size:${pageSize}:images:${onlyWithImages || ''}${dateFilters?.images ?? ''}${dateFilters?.mix ? 'mix' : ''}:unplaced:${unplaced || ''}:q:${words || ''}:${dateKey}:${acqDateKey}`

  try {
    const isServer = typeof window === "undefined"
    const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL
    const url = isServer
      ? fixLocalhost(`${apiBaseUrl}/museum-objects/by-country?${params.toString()}`)
      : `/api/proxy/by-country?${params.toString()}`

    console.log(`[ByCountry API] country=${country} site=${site || '-'} institution=${institution || '-'} page=${page}`)

    const data = await fetchWithRateLimit(url, {
      method: "GET",
      headers: { "Content-Type": "application/json" },
    }, 3, cacheKey)

    if (!data || !Array.isArray(data.data)) {
      throw new Error("Invalid data structure from by-country endpoint")
    }

    return {
      objects: data.data as MuseumObject[],
      pagination: data.meta.pagination as { page: number; pageSize: number; pageCount: number; total: number },
    }
  } catch (error) {
    console.error("Error fetching objects by country:", error)
    throw error
  }
}

// Helper to convert MapBounds to GeospatialBbox format
export function mapBoundsToGeospatialBbox(bounds: MapBounds): GeospatialBbox {
  return {
    minLon: bounds.west,
    minLat: bounds.south,
    maxLon: bounds.east,
    maxLat: bounds.north,
  }
}

// Function to clear the cache
export function clearApiCache() {
  Object.keys(apiCache).forEach((key) => delete apiCache[key])
  console.log("API cache cleared")
}

/**
 * Fetch a single museum object by ID
 * @param id - The object ID (can be string or number)
 * @returns The museum object or null if not found
 */
export async function fetchMuseumObjectById(id: string | number): Promise<MuseumObject | null> {
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL
 

  const cacheKey = `object:${id}`

  // Check cache first
  if (apiCache[cacheKey] && Date.now() - apiCache[cacheKey].timestamp < CACHE_DURATION) {
    console.log("Using cached object for:", id)
    return apiCache[cacheKey].data
  }

  try {
    const isServer = typeof window === "undefined"
    let url = ""

    if (isServer) {
      url = fixLocalhost(`${apiBaseUrl}/museum-objects/${id}?populate=*`)
    } else {
      url = `/api/proxy/object/${id}`
    }

    console.log(`Fetching object by ID: ${id}`)

    const data = await fetchWithRateLimit(url, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
    }, 3, cacheKey)

    if (!data || !data.data) {
      console.log(`Object with ID ${id} not found`)
      return null
    }

    const object = data.data as MuseumObject
    console.log(`Successfully fetched object: ${object.attributes?.title || object.id}`)

    return object
  } catch (error) {
    console.error(`Error fetching object ${id}:`, error)
    return null
  }
}

/**
 * The object behind a global-view preview card: the arc's sample image is one object's
 * img_url, so look that object up by its image (and collection).
 */
export async function fetchMuseumObjectByImage(imgUrl: string, institution?: string | null): Promise<MuseumObject | null> {
  const params = new URLSearchParams({ "filters[img_url][$eq]": imgUrl, "pagination[pageSize]": "1" })
  if (institution) params.set("filters[institution_name][$eq]", institution)
  try {
    const isServer = typeof window === "undefined"
    const url = isServer
      ? fixLocalhost(`${process.env.NEXT_PUBLIC_API_BASE_URL}/museum-objects?${params.toString()}`)
      : `/api/proxy?${params.toString()}`
    const data = await fetchWithRateLimit(url, { method: "GET", headers: { "Content-Type": "application/json" } }, 3, `object-by-image:${institution ?? ""}:${imgUrl}`)
    return Array.isArray(data?.data) && data.data.length > 0 ? (data.data[0] as MuseumObject) : null
  } catch (error) {
    console.error("Error fetching object by image:", error)
    return null
  }
}

// ---------- Spatial Documents (Wikipedia, research notes, etc.) ----------

export async function fetchSpatialDocuments(
  zoom: number,
  bounds?: { minLon: number; minLat: number; maxLon: number; maxLat: number },
  filters?: { contentType?: string }
): Promise<SpatialDocumentResponse> {
  const floorZoom = Math.floor(zoom)

  const params = new URLSearchParams({ zoom: floorZoom.toString() })

  if (bounds) {
    params.append("minLon", bounds.minLon.toString())
    params.append("minLat", bounds.minLat.toString())
    params.append("maxLon", bounds.maxLon.toString())
    params.append("maxLat", bounds.maxLat.toString())
  }

  if (filters?.contentType) {
    params.append("contentType", filters.contentType)
  }

  const cacheKey = `spatial-docs:${floorZoom}:${bounds ? JSON.stringify(bounds) : "global"}:${filters?.contentType || "all"}`

  try {
    const isServer = typeof window === "undefined"
    let url: string

    if (isServer) {
      const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL
      url = fixLocalhost(`${apiBaseUrl}/spatial-documents/geospatial?${params.toString()}`)
    } else {
      url = `/api/proxy/spatial-documents?${params.toString()}`
    }

    console.log(`[SpatialDoc API] Fetching zoom=${floorZoom}`, bounds ? `bbox` : "global")

    const data = await fetchWithRateLimit(url, { method: "GET" }, 3, cacheKey)
    return data as SpatialDocumentResponse
  } catch (error) {
    console.error("Error fetching spatial documents:", error)
    throw error
  }
}


export interface PrecisePlace { name: string; count: number; pictures?: number; latitude: number | null; longitude: number | null }

export type PlaceLevel = "sites" | "spots"
export interface ListedPlace { name: string; country: string; site?: string; count: number; pictures?: number }

/** Every site, or every precise place with its site: the Group display's Sites and Spots. */
export async function fetchPlaceList(level: PlaceLevel, institution?: string | null, dateFilters?: ByCountryDateFilters): Promise<ListedPlace[]> {
  const params = new URLSearchParams({ level })
  if (institution) params.set("institution", institution)
  for (const [k, v] of Object.entries(dateFilters || {})) if (v !== undefined && v !== false) params.set(k, String(v))
  const res = await fetch(`/api/proxy/place-list?${params.toString()}`)
  if (!res.ok) throw new Error("Could not load places")
  const { data } = await res.json()
  return Array.isArray(data) ? data : []
}

/** Precise places inside a site (Istanbul → Dolmabahçe Palace …); empty for most sites. */
export async function fetchPrecisePlaces(site: string, country?: string | null, institution?: string | null, dateFilters?: ByCountryDateFilters): Promise<PrecisePlace[]> {
  const params = new URLSearchParams({ site })
  if (country) params.set("country", country)
  if (institution) params.set("institution", institution)
  for (const [k, v] of Object.entries(dateFilters || {})) if (v !== undefined && v !== false) params.set(k, String(v))
  try {
    const res = await fetch(`/api/proxy/precise-places?${params.toString()}`)
    if (!res.ok) return []
    const d = await res.json()
    return Array.isArray(d?.data) ? d.data : []
  } catch {
    return []
  }
}
