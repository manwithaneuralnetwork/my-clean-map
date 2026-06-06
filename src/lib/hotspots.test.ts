import { describe, expect, it } from 'vitest'
import type { HotspotSearchResponse } from '../types'
import { claimNote, sortHotspots, updateHotspotClaimCount } from './hotspots'

const response: HotspotSearchResponse = {
  center: { latitude: 38.9, longitude: -77.04, label: 'Washington, DC' },
  radiusMiles: 10,
  generatedAt: '2026-06-05T00:00:00.000Z',
  hotspots: [
    {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Medium Spot',
      category: 'park',
      latitude: 38.9,
      longitude: -77.04,
      confidence: 'medium',
      score: 50,
      reasoning: 'A real candidate.',
      sources: [],
      claimCount: 0,
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'High Spot',
      category: 'beach',
      latitude: 38.91,
      longitude: -77.05,
      confidence: 'high',
      score: 20,
      reasoning: 'A stronger candidate.',
      sources: [],
      claimCount: 2,
    },
  ],
}

describe('hotspot helpers', () => {
  it('sorts by confidence before numeric score', () => {
    expect(sortHotspots(response.hotspots).map((hotspot) => hotspot.name)).toEqual([
      'High Spot',
      'Medium Spot',
    ])
  })

  it('updates one hotspot claim count immutably', () => {
    const updated = updateHotspotClaimCount(response, response.hotspots[0].id, 3)

    expect(updated.hotspots[0].claimCount).toBe(3)
    expect(response.hotspots[0].claimCount).toBe(0)
    expect(updated.hotspots[1]).toEqual(response.hotspots[1])
  })

  it('formats claim notes', () => {
    expect(claimNote(0)).toBe('No one has claimed this hotspot yet.')
    expect(claimNote(1)).toBe('1 person has claimed this hotspot.')
    expect(claimNote(4)).toBe('4 people have claimed this hotspot.')
  })
})
