import type { Confidence, Hotspot, HotspotSearchResponse } from '../types'

const confidenceOrder: Record<Confidence, number> = {
  low: 1,
  medium: 2,
  high: 3,
}

export function confidenceText(confidence: Confidence) {
  return confidence[0].toUpperCase() + confidence.slice(1)
}

export function sortHotspots(hotspots: Hotspot[]) {
  return [...hotspots].sort((a, b) => {
    const confidenceDelta = confidenceOrder[b.confidence] - confidenceOrder[a.confidence]
    return confidenceDelta || b.score - a.score || a.name.localeCompare(b.name)
  })
}

export function updateHotspotClaimCount(
  response: HotspotSearchResponse,
  hotspotId: string,
  claimCount: number,
): HotspotSearchResponse {
  return {
    ...response,
    hotspots: response.hotspots.map((hotspot) =>
      hotspot.id === hotspotId ? { ...hotspot, claimCount } : hotspot,
    ),
  }
}

export function claimNote(count: number) {
  if (count === 0) {
    return 'No one has claimed this hotspot yet.'
  }

  if (count === 1) {
    return '1 person has claimed this hotspot.'
  }

  return `${count} people have claimed this hotspot.`
}
