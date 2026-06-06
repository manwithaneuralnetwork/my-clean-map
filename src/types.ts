export type Confidence = 'low' | 'medium' | 'high'

export type HotspotSource = {
  title: string
  url: string
}

export type Hotspot = {
  id: string
  name: string
  category: string
  latitude: number
  longitude: number
  confidence: Confidence
  score: number
  reasoning: string
  sources: HotspotSource[]
  claimCount: number
}

export type HotspotSearchResponse = {
  center: {
    latitude: number
    longitude: number
    label: string
  }
  radiusMiles: number
  generatedAt: string
  hotspots: Hotspot[]
}

export type ActiveClaim = {
  hotspot_id: string
  expires_at: string
}

export type ClaimResult = {
  ok: boolean
  hotspot_id: string | null
  expires_at: string | null
  claim_count: number
  message: string
}
