import { z } from 'zod'
import type { ActiveClaim, ClaimResult, HotspotSearchResponse } from '../types'
import { ensureAnonymousSession, supabase } from './supabase'

const sourceSchema = z.object({
  title: z.string(),
  url: z.string().url(),
})

const hotspotSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  category: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  confidence: z.enum(['low', 'medium', 'high']),
  score: z.number().min(0).max(100),
  reasoning: z.string(),
  sources: z.array(sourceSchema),
  claimCount: z.number().int().min(0),
})

const searchResponseSchema = z.object({
  center: z.object({
    latitude: z.number(),
    longitude: z.number(),
    label: z.string(),
  }),
  radiusMiles: z.number(),
  generatedAt: z.string(),
  hotspots: z.array(hotspotSchema),
})

const activeClaimSchema = z.object({
  hotspot_id: z.string().uuid(),
  expires_at: z.string(),
})

const claimResultSchema = z.object({
  ok: z.boolean(),
  hotspot_id: z.string().uuid().nullable(),
  expires_at: z.string().nullable(),
  claim_count: z.number().int().min(0),
  message: z.string(),
})

export async function generateHotspots(
  address: string,
  options: { countryCode: string; state?: string },
): Promise<HotspotSearchResponse> {
  const session = await ensureAnonymousSession()

  if (!supabase) {
    throw new Error('Supabase is not configured.')
  }

  const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/generate-hotspots`, {
    method: 'POST',
    headers: {
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ address, ...options }),
  })

  const payload: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
        ? payload.error
        : `Edge Function returned ${response.status} ${response.statusText}.`

    throw new Error(message)
  }

  return searchResponseSchema.parse(payload)
}

export async function getActiveClaim(): Promise<ActiveClaim | null> {
  await ensureAnonymousSession()

  if (!supabase) {
    throw new Error('Supabase is not configured.')
  }

  const { data, error } = await supabase
    .from('hotspot_claims')
    .select('hotspot_id, expires_at')
    .gt('expires_at', new Date().toISOString())
    .maybeSingle()

  if (error) {
    throw error
  }

  return data ? activeClaimSchema.parse(data) : null
}

export async function claimHotspot(hotspotId: string): Promise<ClaimResult> {
  await ensureAnonymousSession()

  if (!supabase) {
    throw new Error('Supabase is not configured.')
  }

  const { data, error } = await supabase.rpc('claim_hotspot', { p_hotspot_id: hotspotId })

  if (error) {
    throw error
  }

  return claimResultSchema.parse(data)
}
