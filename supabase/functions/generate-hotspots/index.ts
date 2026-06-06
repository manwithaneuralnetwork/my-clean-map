import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'

type Confidence = 'low' | 'medium' | 'high'

type Source = {
  title: string
  url: string
}

type Candidate = {
  stablePlaceKey: string
  osmType: string
  osmId: number
  name: string
  category: string
  latitude: number
  longitude: number
}

type RankedCandidate = Candidate & {
  confidence: Confidence
  score: number
  reasoning: string
  sources: Source[]
}

type HotspotResponse = {
  center: {
    latitude: number
    longitude: number
    label: string
  }
  radiusMiles: number
  generatedAt: string
  hotspots: Array<{
    id: string
    name: string
    category: string
    latitude: number
    longitude: number
    confidence: Confidence
    score: number
    reasoning: string
    sources: Source[]
    claimCount: number
  }>
}

const radiusMiles = 10
const radiusMeters = 16093
const cacheHours = 6
const overpassEndpoints = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.openstreetmap.ru/api/interpreter',
]
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const requestSchema = z.object({
  address: z.string().trim().min(4).max(220),
  countryCode: z.string().trim().regex(/^[A-Za-z]{2}$/).transform((code) => code.toLowerCase()).optional(),
  state: z.string().trim().max(80).optional(),
})

const aiOutputSchema = z.object({
  hotspots: z
    .array(
      z.object({
        stablePlaceKey: z.string(),
        confidence: z.enum(['low', 'medium', 'high']),
        score: z.number().int().min(0).max(100),
        reasoning: z.string().min(12).max(700),
        sourceUrls: z.array(z.string().url()).max(4).default([]),
      }),
    )
    .max(12),
})

const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const tavilyApiKey = Deno.env.get('TAVILY_API_KEY')
const openAiApiKey = Deno.env.get('OPENAI_API_KEY')
const openAiModel = Deno.env.get('OPENAI_MODEL') ?? 'gpt-5.4-mini'
const contact = Deno.env.get('OSM_CONTACT') ?? Deno.env.get('CONTACT_EMAIL') ?? 'local-dev@mycleanmap.invalid'

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false },
})

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed.' }, 405)
  }

  try {
    if (!supabaseUrl || !serviceRoleKey) {
      throw new PublicError('Supabase function secrets are not configured.', 500)
    }

    const body = requestSchema.parse(await req.json())
    const geocoded = await geocodeAddress(body.address, body.countryCode, body.state)
    const cacheKey = `v4:${body.countryCode ?? 'world'}:${roundCoord(geocoded.latitude)}:${roundCoord(geocoded.longitude)}`
    const cached = await readCache(cacheKey)

    if (cached) {
      const refreshed = await withClaimCounts(cached)
      return json(refreshed)
    }

    const candidates = await discoverCandidates(geocoded.latitude, geocoded.longitude, body.countryCode)

    if (candidates.length === 0) {
      throw new PublicError('No mapped public places were found within 10 miles of that address.', 404)
    }

    const evidence = await gatherEvidence(geocoded.label)
    const ranked = await rankCandidates(candidates, evidence, geocoded.label)
    const saved = await saveHotspots(ranked)

    const response: HotspotResponse = {
      center: {
        latitude: geocoded.latitude,
        longitude: geocoded.longitude,
        label: geocoded.label,
      },
      radiusMiles,
      generatedAt: new Date().toISOString(),
      hotspots: await attachClaimCounts(saved),
    }

    await writeCache(cacheKey, response)

    return json(response)
  } catch (error) {
    if (error instanceof z.ZodError) {
      return json({ error: 'Please enter a valid U.S. address.' }, 400)
    }

    if (error instanceof PublicError) {
      return json({ error: error.message }, error.status)
    }

    console.error(error)
    return json({ error: 'Unable to generate hotspots right now. Please try again soon.' }, 500)
  }
})

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  })
}

class PublicError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

async function geocodeAddress(address: string, countryCode?: string, state?: string) {
  const url = new URL('https://nominatim.openstreetmap.org/search')
  const query = [address, countryCode === 'us' ? state : undefined].filter(Boolean).join(', ')
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('addressdetails', '1')
  url.searchParams.set('limit', '1')
  url.searchParams.set('q', query)

  if (countryCode) {
    url.searchParams.set('countrycodes', countryCode)
  }

  url.searchParams.set('email', contact.includes('@') ? contact : '')

  const res = await fetch(url, {
    headers: {
      'User-Agent': `MyCleanMap/1.0 (${contact})`,
      Accept: 'application/json',
    },
  })

  if (!res.ok) {
    throw new PublicError('Address lookup is temporarily unavailable.', 502)
  }

  const results = (await res.json()) as Array<{
    lat: string
    lon: string
    display_name: string
    address?: Record<string, string>
  }>

  const first = results[0]

  if (!first) {
    throw new PublicError('That address could not be found in the selected country.', 404)
  }

  const addressParts = first.address ?? {}
  const city = addressParts.city ?? addressParts.town ?? addressParts.village ?? addressParts.county
  const state = addressParts.state
  const label = [city, state].filter(Boolean).join(', ') || first.display_name.split(',').slice(0, 2).join(',')

  return {
    latitude: Number(first.lat),
    longitude: Number(first.lon),
    label,
  }
}

async function discoverCandidates(latitude: number, longitude: number, countryCode?: string) {
  const seen = new Set<string>()
  const candidates: Candidate[] = []

  for (const query of buildOverpassQueries(latitude, longitude)) {
    const data = await queryOverpass(query)

    if (!data) {
      continue
    }

    appendOverpassElements(data.elements, latitude, longitude, seen, candidates)

    if (candidates.length >= 80) {
      break
    }
  }

  if (candidates.length === 0) {
    await appendNominatimFallback(latitude, longitude, seen, candidates, countryCode)
  }

  return candidates.slice(0, 80)
}

function buildOverpassQueries(latitude: number, longitude: number) {
  const groups = [
    `
      node(around:${radiusMeters},${latitude},${longitude})["leisure"~"^(park|playground|garden|nature_reserve)$"];
      way(around:${radiusMeters},${latitude},${longitude})["leisure"~"^(park|playground|garden|nature_reserve)$"];
      relation(around:${radiusMeters},${latitude},${longitude})["leisure"~"^(park|playground|garden|nature_reserve)$"];
      node(around:${radiusMeters},${latitude},${longitude})["natural"="beach"];
      way(around:${radiusMeters},${latitude},${longitude})["natural"="beach"];
    `,
    `
      node(around:${radiusMeters},${latitude},${longitude})["tourism"="picnic_site"];
      way(around:${radiusMeters},${latitude},${longitude})["tourism"="picnic_site"];
      node(around:${radiusMeters},${latitude},${longitude})["amenity"~"^(bbq|shelter)$"];
      way(around:${radiusMeters},${latitude},${longitude})["amenity"~"^(bbq|shelter)$"];
    `,
    `
      node(around:${radiusMeters},${latitude},${longitude})["man_made"~"^(pier|breakwater)$"];
      way(around:${radiusMeters},${latitude},${longitude})["man_made"~"^(pier|breakwater)$"];
      node(around:${radiusMeters},${latitude},${longitude})["highway"="trailhead"];
      node(around:${radiusMeters},${latitude},${longitude})["amenity"="parking"]["name"];
      way(around:${radiusMeters},${latitude},${longitude})["amenity"="parking"]["name"];
    `,
  ]

  return groups.map(
    (group) => `
      [out:json][timeout:18];
      (
        ${group}
      );
      out center tags 80;
    `,
  )
}

async function queryOverpass(query: string) {
  for (const endpoint of overpassEndpoints) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': `MyCleanMap/1.0 (${contact})`,
        },
        body: new URLSearchParams({ data: query }),
      })

      if (!res.ok) {
        console.warn(`Overpass endpoint ${endpoint} returned ${res.status}.`)
        continue
      }

      return (await res.json()) as {
        elements: Array<{
          type: string
          id: number
          lat?: number
          lon?: number
          center?: { lat: number; lon: number }
          tags?: Record<string, string>
        }>
      }
    } catch (error) {
      console.warn(`Overpass endpoint ${endpoint} failed.`, error)
    }
  }

  return null
}

function appendOverpassElements(
  elements: Array<{
    type: string
    id: number
    lat?: number
    lon?: number
    center?: { lat: number; lon: number }
    tags?: Record<string, string>
  }>,
  latitude: number,
  longitude: number,
  seen: Set<string>,
  candidates: Candidate[],
) {
  for (const element of elements) {
    const lat = element.lat ?? element.center?.lat
    const lon = element.lon ?? element.center?.lon
    const tags = element.tags ?? {}
    const name = tags.name ?? tags.operator ?? humanizeCategory(tags)
    const category = humanizeCategory(tags)

    if (!lat || !lon || !name || isWeakPlaceName(name, category)) {
      continue
    }

    if (category === 'Parking' && name === 'Parking') {
      continue
    }

    if (distanceMeters(latitude, longitude, lat, lon) > radiusMeters) {
      continue
    }

    const key = `${element.type}:${element.id}`

    if (seen.has(key)) {
      continue
    }

    seen.add(key)
    candidates.push({
      stablePlaceKey: key,
      osmType: element.type,
      osmId: element.id,
      name,
      category,
      latitude: lat,
      longitude: lon,
    })
  }
}

async function appendNominatimFallback(
  latitude: number,
  longitude: number,
  seen: Set<string>,
  candidates: Candidate[],
  countryCode?: string,
) {
  const latitudeDelta = radiusMeters / 111_320
  const longitudeDelta = radiusMeters / (111_320 * Math.cos((latitude * Math.PI) / 180))
  const viewbox = [
    longitude - longitudeDelta,
    latitude + latitudeDelta,
    longitude + longitudeDelta,
    latitude - latitudeDelta,
  ].join(',')
  const searches = [
    { q: 'park', category: 'Park' },
    { q: 'beach', category: 'Beach' },
    { q: 'picnic site', category: 'Picnic Site' },
    { q: 'pier', category: 'Pier' },
    { q: 'trailhead', category: 'Trailhead' },
  ]

  for (const search of searches) {
    const url = new URL('https://nominatim.openstreetmap.org/search')
    url.searchParams.set('format', 'jsonv2')
    url.searchParams.set('limit', '8')
    if (countryCode) {
      url.searchParams.set('countrycodes', countryCode)
    }
    url.searchParams.set('bounded', '1')
    url.searchParams.set('viewbox', viewbox)
    url.searchParams.set('q', search.q)
    url.searchParams.set('email', contact.includes('@') ? contact : '')

    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': `MyCleanMap/1.0 (${contact})`,
          Accept: 'application/json',
        },
      })

      if (!res.ok) {
        continue
      }

      const results = (await res.json()) as Array<{
        place_id?: number
        osm_type?: string
        osm_id?: number
        lat: string
        lon: string
        name?: string
        display_name: string
        type?: string
      }>

      for (const result of results) {
        const lat = Number(result.lat)
        const lon = Number(result.lon)

        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
          continue
        }

        if (distanceMeters(latitude, longitude, lat, lon) > radiusMeters) {
          continue
        }

        const osmId = Number(result.osm_id ?? result.place_id)
        const key = `nominatim:${result.osm_type ?? 'place'}:${osmId}`

        if (!Number.isFinite(osmId) || seen.has(key)) {
          continue
        }

        const name = result.name ?? result.display_name.split(',')[0] ?? search.category

        if (isWeakPlaceName(name, search.category)) {
          continue
        }

        seen.add(key)
        candidates.push({
          stablePlaceKey: key,
          osmType: result.osm_type ?? 'nominatim',
          osmId,
          name,
          category: search.category,
          latitude: lat,
          longitude: lon,
      })
      }
    } catch (error) {
      console.warn(`Nominatim fallback failed for ${search.q}.`, error)
    }
  }
}

async function gatherEvidence(label: string): Promise<Source[]> {
  if (!tavilyApiKey) {
    return []
  }

  const queries = [
    `${label} litter trash cleanup parks beaches parking lots`,
    `${label} volunteer cleanup event litter pollution crowding`,
    `${label} reddit litter trash park beach`,
  ]

  const results: Source[] = []

  for (const query of queries) {
    try {
      const res = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tavilyApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query,
          search_depth: 'basic',
          max_results: 5,
          include_answer: false,
          include_raw_content: false,
        }),
      })

      if (!res.ok) {
        continue
      }

      const data = (await res.json()) as { results?: Array<{ title?: string; url?: string }> }

      for (const result of data.results ?? []) {
        if (result.title && result.url && safeUrl(result.url)) {
          results.push({ title: result.title, url: result.url })
        }
      }
    } catch {
      continue
    }
  }

  const unique = new Map(results.map((source) => [source.url, source]))
  return [...unique.values()].slice(0, 12)
}

async function rankCandidates(candidates: Candidate[], sources: Source[], label: string): Promise<RankedCandidate[]> {
  if (openAiApiKey && sources.length > 0) {
    const aiRanked = await rankWithOpenAi(candidates, sources, label)

    if (aiRanked.length > 0) {
      return aiRanked
    }
  }

  return rankWithHeuristics(candidates, sources)
}

async function rankWithOpenAi(candidates: Candidate[], sources: Source[], label: string): Promise<RankedCandidate[]> {
  try {
    const res = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${openAiApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: openAiModel,
        input: [
          {
            role: 'system',
            content:
              'Rank cleanup leads only from the provided candidate stablePlaceKey values. Do not invent locations, coordinates, source URLs, or facts. Sources are evidence, not proof of trash.',
          },
          {
            role: 'user',
            content: JSON.stringify({
              area: label,
              candidates: candidates.slice(0, 60),
              sources,
              instructions:
                'Return up to 10 likely cleanup-priority public places. Prefer busy entry points, picnic areas, parking areas, beaches, parks, piers, and places with source evidence.',
            }),
          },
        ],
        text: {
          format: {
            type: 'json_schema',
            name: 'mycleanmap_hotspot_ranking',
            strict: true,
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: {
                hotspots: {
                  type: 'array',
                  maxItems: 10,
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      stablePlaceKey: { type: 'string' },
                      confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
                      score: { type: 'integer', minimum: 0, maximum: 100 },
                      reasoning: { type: 'string' },
                      sourceUrls: {
                        type: 'array',
                        maxItems: 4,
                        items: { type: 'string' },
                      },
                    },
                    required: ['stablePlaceKey', 'confidence', 'score', 'reasoning', 'sourceUrls'],
                  },
                },
              },
              required: ['hotspots'],
            },
          },
        },
      }),
    })

    if (!res.ok) {
      return []
    }

    const data = (await res.json()) as { output_text?: string; output?: Array<{ content?: Array<{ text?: string }> }> }
    const text =
      data.output_text ??
      data.output?.flatMap((item) => item.content ?? []).map((content) => content.text).filter(Boolean).join('\n')

    if (!text) {
      return []
    }

    const parsed = aiOutputSchema.parse(JSON.parse(text))
    const candidateByKey = new Map(candidates.map((candidate) => [candidate.stablePlaceKey, candidate]))
    const sourceByUrl = new Map(sources.map((source) => [source.url, source]))

    return parsed.hotspots
      .map((ranking) => {
        const candidate = candidateByKey.get(ranking.stablePlaceKey)

        if (!candidate) {
          return null
        }

        return {
          ...candidate,
          confidence: ranking.confidence,
          score: ranking.score,
          reasoning: ranking.reasoning,
          sources: ranking.sourceUrls.map((url) => sourceByUrl.get(url)).filter((source): source is Source => Boolean(source)),
        }
      })
      .filter((candidate): candidate is RankedCandidate => Boolean(candidate))
      .slice(0, 10)
  } catch (error) {
    console.warn('OpenAI ranking failed, falling back to heuristics.', error)
    return []
  }
}

function rankWithHeuristics(candidates: Candidate[], sources: Source[]): RankedCandidate[] {
  const sourceText = sources.map((source) => `${source.title} ${source.url}`.toLowerCase()).join(' ')

  return candidates
    .map((candidate) => {
      const category = candidate.category.toLowerCase()
      const name = candidate.name.toLowerCase()
      let score = 38

      if (/entry|trailhead/.test(category + name)) score += 18
      if (/beach|pier|boardwalk/.test(category + name)) score += 17
      if (/picnic|bbq|shelter/.test(category + name)) score += 15
      if (/park|playground|garden/.test(category + name)) score += 10
      if (/parking/.test(category + name)) score += 6
      if (sourceText.includes(name.split(' ')[0] ?? '')) score += 12
      if (sources.length > 0) score += 8

      score = Math.max(25, Math.min(92, score))
      const confidence: Confidence = score >= 72 ? 'high' : score >= 52 ? 'medium' : 'low'

      return {
        ...candidate,
        confidence,
        score,
        reasoning: describeCandidate(candidate, sources),
        sources: sources.slice(0, 3),
      }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
}

async function saveHotspots(ranked: RankedCandidate[]) {
  const rows = ranked.map((candidate) => ({
    stable_place_key: candidate.stablePlaceKey,
    osm_type: candidate.osmType,
    osm_id: candidate.osmId,
    name: candidate.name,
    category: candidate.category,
    latitude: candidate.latitude,
    longitude: candidate.longitude,
    confidence: candidate.confidence,
    score: candidate.score,
    reasoning: candidate.reasoning,
    sources: candidate.sources,
    evidence_at: new Date().toISOString(),
  }))

  const { data, error } = await supabase
    .from('hotspots')
    .upsert(rows, { onConflict: 'stable_place_key' })
    .select('id, name, category, latitude, longitude, confidence, score, reasoning, sources')

  if (error) {
    throw error
  }

  return (data ?? []) as Array<Omit<HotspotResponse['hotspots'][number], 'claimCount'>>
}

async function attachClaimCounts(hotspots: Array<Omit<HotspotResponse['hotspots'][number], 'claimCount'>>) {
  const ids = hotspots.map((hotspot) => hotspot.id)
  const { data, error } = await supabase.rpc('get_hotspot_claim_counts', { p_hotspot_ids: ids })

  if (error) {
    throw error
  }

  const counts = new Map((data ?? []).map((row: { hotspot_id: string; claim_count: number }) => [row.hotspot_id, row.claim_count]))
  return hotspots.map((hotspot) => ({ ...hotspot, claimCount: counts.get(hotspot.id) ?? 0 }))
}

async function withClaimCounts(response: HotspotResponse): Promise<HotspotResponse> {
  const hotspotsWithoutCounts = response.hotspots.map((hotspot) => ({
    id: hotspot.id,
    name: hotspot.name,
    category: hotspot.category,
    latitude: hotspot.latitude,
    longitude: hotspot.longitude,
    confidence: hotspot.confidence,
    score: hotspot.score,
    reasoning: hotspot.reasoning,
    sources: hotspot.sources,
  }))

  return {
    ...response,
    hotspots: await attachClaimCounts(hotspotsWithoutCounts),
  }
}

async function readCache(cacheKey: string): Promise<HotspotResponse | null> {
  const { data, error } = await supabase
    .from('search_cache')
    .select('response')
    .eq('cache_key', cacheKey)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle()

  if (error) {
    throw error
  }

  return (data?.response as HotspotResponse | undefined) ?? null
}

async function writeCache(cacheKey: string, response: HotspotResponse) {
  const { error } = await supabase.from('search_cache').upsert({
    cache_key: cacheKey,
    center_latitude: response.center.latitude,
    center_longitude: response.center.longitude,
    center_label: response.center.label,
    response,
    expires_at: new Date(Date.now() + cacheHours * 60 * 60 * 1000).toISOString(),
  })

  if (error) {
    throw error
  }
}

function humanizeCategory(tags: Record<string, string>) {
  const raw =
    tags.leisure ??
    tags.tourism ??
    tags.amenity ??
    tags.natural ??
    tags.man_made ??
    tags.highway ??
    'public place'

  return raw.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function isWeakPlaceName(name: string, category: string) {
  const normalized = name.trim().replace(/\s+/g, ' ')
  const lower = normalized.toLowerCase()
  const genericNames = new Set([
    'beach',
    'park',
    'parking',
    'garden',
    'playground',
    'picnic site',
    'pier',
    'trailhead',
    'shelter',
    'bbq',
    'public place',
    category.toLowerCase(),
  ])

  return genericNames.has(lower) || !normalized.includes(' ')
}

function describeCandidate(candidate: Candidate, sources: Source[]) {
  const category = candidate.category.toLowerCase()
  const typeDescription = categoryDescription(category)
  const evidence = sources
    .slice(0, 2)
    .map((source) => source.title.replace(/\s+/g, ' ').trim())
    .filter(Boolean)

  if (evidence.length > 0) {
    return `${candidate.name} is an official mapped ${category} within the 10-mile search area. ${typeDescription} Recent public signals include ${evidence.join(' and ')}, so this is a practical place for volunteers to check first rather than a confirmed trash location.`
  }

  return `${candidate.name} is an official mapped ${category} within the 10-mile search area. ${typeDescription} No recent web evidence was available, so this is a lower-confidence lead based on place type and proximity.`
}

function categoryDescription(category: string) {
  if (/parking/.test(category)) {
    return 'Named parking areas near public destinations can collect litter from arrivals, departures, and overflow foot traffic.'
  }

  if (/beach/.test(category)) {
    return 'Beach access areas often collect litter after high-traffic days, tide-line activity, and weekend use.'
  }

  if (/park|garden|playground|nature reserve/.test(category)) {
    return 'Parks and public recreation areas tend to have entrances, paths, seating areas, and gathering points where cleanup walks can be efficient.'
  }

  if (/picnic|bbq|shelter/.test(category)) {
    return 'Picnic and shelter areas are useful cleanup leads because food packaging and event leftovers often cluster near tables and covered gathering spaces.'
  }

  if (/pier|breakwater/.test(category)) {
    return 'Piers and waterfront structures are high-foot-traffic locations where wind and water can concentrate loose debris.'
  }

  if (/trailhead/.test(category)) {
    return 'Trailheads are natural meetup and parking-adjacent points, making them efficient starts for volunteer cleanup routes.'
  }

  return 'This place type can attract recurring foot traffic, making it a reasonable cleanup lead.'
}

function safeUrl(url: string) {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function roundCoord(value: number) {
  return value.toFixed(3)
}

function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number) {
  const radius = 6371e3
  const phi1 = (lat1 * Math.PI) / 180
  const phi2 = (lat2 * Math.PI) / 180
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return radius * c
}
