import { useEffect, useMemo, useState } from 'react'
import { Circle, MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { ActiveClaim, Hotspot, HotspotSearchResponse } from './types'
import { claimHotspot, generateHotspots, getActiveClaim } from './lib/api'
import { getMissingClientEnv } from './lib/env'
import { claimNote, confidenceText, sortHotspots, updateHotspotClaimCount } from './lib/hotspots'
import './index.css'

const radiusMeters = 16093
type CountryOption = { code: string; label: string }

const countryCodes = [
  'US',
  'AF',
  'AX',
  'AL',
  'DZ',
  'AS',
  'AD',
  'AO',
  'AI',
  'AQ',
  'AG',
  'AR',
  'AM',
  'AW',
  'AU',
  'AT',
  'AZ',
  'BS',
  'BH',
  'BD',
  'BB',
  'BY',
  'BE',
  'BZ',
  'BJ',
  'BM',
  'BT',
  'BO',
  'BQ',
  'BA',
  'BW',
  'BR',
  'BN',
  'BG',
  'BF',
  'BI',
  'KH',
  'CM',
  'CA',
  'CV',
  'KY',
  'CF',
  'TD',
  'CL',
  'CN',
  'CO',
  'KM',
  'CG',
  'CD',
  'CR',
  'CI',
  'HR',
  'CU',
  'CW',
  'CY',
  'CZ',
  'DK',
  'DJ',
  'DM',
  'DO',
  'EC',
  'EG',
  'SV',
  'GQ',
  'ER',
  'EE',
  'SZ',
  'ET',
  'FJ',
  'FI',
  'FR',
  'GF',
  'PF',
  'GA',
  'GM',
  'GE',
  'DE',
  'GH',
  'GI',
  'GR',
  'GL',
  'GD',
  'GP',
  'GU',
  'GT',
  'GG',
  'GN',
  'GW',
  'GY',
  'HT',
  'VA',
  'HN',
  'HK',
  'HU',
  'IS',
  'IN',
  'ID',
  'IR',
  'IQ',
  'IE',
  'IM',
  'IL',
  'IT',
  'JM',
  'JP',
  'JE',
  'JO',
  'KZ',
  'KE',
  'KI',
  'KP',
  'KR',
  'KW',
  'KG',
  'LA',
  'LV',
  'LB',
  'LS',
  'LR',
  'LY',
  'LI',
  'LT',
  'LU',
  'MO',
  'MG',
  'MW',
  'MY',
  'MV',
  'ML',
  'MT',
  'MH',
  'MQ',
  'MR',
  'MU',
  'YT',
  'MX',
  'FM',
  'MD',
  'MC',
  'MN',
  'ME',
  'MS',
  'MA',
  'MZ',
  'MM',
  'NA',
  'NR',
  'NP',
  'NL',
  'NC',
  'NZ',
  'NI',
  'NE',
  'NG',
  'MK',
  'NO',
  'OM',
  'PK',
  'PW',
  'PS',
  'PA',
  'PG',
  'PY',
  'PE',
  'PH',
  'PL',
  'PT',
  'PR',
  'QA',
  'RO',
  'RU',
  'RW',
  'KN',
  'LC',
  'VC',
  'WS',
  'SM',
  'ST',
  'SA',
  'SN',
  'RS',
  'SC',
  'SL',
  'SG',
  'SX',
  'SK',
  'SI',
  'SB',
  'SO',
  'ZA',
  'SS',
  'ES',
  'LK',
  'SD',
  'SR',
  'SE',
  'CH',
  'SY',
  'TW',
  'TJ',
  'TZ',
  'TH',
  'TL',
  'TG',
  'TO',
  'TT',
  'TN',
  'TR',
  'TM',
  'TC',
  'TV',
  'UG',
  'UA',
  'AE',
  'GB',
  'UY',
  'UZ',
  'VU',
  'VE',
  'VN',
  'VG',
  'VI',
  'EH',
  'YE',
  'ZM',
  'ZW',
]

function getCountryOptions(): CountryOption[] {
  const regionNames =
    typeof Intl.DisplayNames === 'function'
      ? new Intl.DisplayNames(['en'], { type: 'region' })
      : null
  const countries = countryCodes
    .map((code) => ({ code, label: regionNames?.of(code) ?? code }))
    .sort((a, b) => a.label.localeCompare(b.label))

  return [
    { code: 'US', label: 'United States' },
    ...countries.filter((country) => country.code !== 'US'),
  ]
}

const countryOptions = getCountryOptions()
const stateOptions = [
  'Alabama',
  'Alaska',
  'Arizona',
  'Arkansas',
  'California',
  'Colorado',
  'Connecticut',
  'Delaware',
  'District of Columbia',
  'Florida',
  'Georgia',
  'Hawaii',
  'Idaho',
  'Illinois',
  'Indiana',
  'Iowa',
  'Kansas',
  'Kentucky',
  'Louisiana',
  'Maine',
  'Maryland',
  'Massachusetts',
  'Michigan',
  'Minnesota',
  'Mississippi',
  'Missouri',
  'Montana',
  'Nebraska',
  'Nevada',
  'New Hampshire',
  'New Jersey',
  'New Mexico',
  'New York',
  'North Carolina',
  'North Dakota',
  'Ohio',
  'Oklahoma',
  'Oregon',
  'Pennsylvania',
  'Rhode Island',
  'South Carolina',
  'South Dakota',
  'Tennessee',
  'Texas',
  'Utah',
  'Vermont',
  'Virginia',
  'Washington',
  'West Virginia',
  'Wisconsin',
  'Wyoming',
]

function createHotspotIcon(isSelected: boolean) {
  return L.divIcon({
    className: '',
    html: `<span class="hotspot-marker${isSelected ? ' hotspot-marker--selected' : ''}"></span>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -16],
  })
}

function FitSearchBounds({ search }: { search: HotspotSearchResponse }) {
  const map = useMap()

  useEffect(() => {
    const center = L.latLng(search.center.latitude, search.center.longitude)
    const bounds = center.toBounds(radiusMeters * 2)
    map.fitBounds(bounds, { padding: [24, 24] })
    map.setMaxBounds(bounds.pad(0.2))
    map.setMinZoom(Math.max(10, map.getBoundsZoom(bounds)))
  }, [map, search])

  return null
}

function LoadingPanel() {
  return (
    <div className="loading-panel" role="status" aria-live="polite">
      <div className="cleanup-loader" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div>
        <strong>Building your cleanup map...</strong>
        <p>Finding public places, checking local signals, and scoring likely cleanup leads.</p>
      </div>
    </div>
  )
}

function MapPurposeBox() {
  return (
    <section className="map-purpose" aria-label="About MyCleanMap">
      <h2>What this map is for</h2>
      <p>
        MyCleanMap helps volunteers find official public places nearby that may be worth a cleanup
        walk. Hotspots are evidence-based leads, not verified trash locations. Each pin is grounded
        in mapped place data and ranked using place type plus any recent public cleanup, litter,
        event, or crowding signals available.
      </p>
      <p>
        Please follow local rules, avoid unsafe areas, respect private property, and use your own
        judgment before cleaning any location.
      </p>
    </section>
  )
}

function ClaimModal({
  hotspot,
  isClaiming,
  onCancel,
  onConfirm,
}: {
  hotspot: Hotspot
  isClaiming: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <div className="modal-backdrop" role="presentation">
      <section className="claim-modal" role="dialog" aria-modal="true" aria-labelledby="claim-title">
        <p className="eyebrow">Claim hotspot</p>
        <h2 id="claim-title">{hotspot.name}</h2>
        <p>Do you intend to clean this hotspot within 3 days?</p>
        <div className="modal-actions">
          <button className="ghost-button" type="button" onClick={onCancel} disabled={isClaiming}>
            No, nevermind.
          </button>
          <button className="secondary-button" type="button" onClick={onConfirm} disabled={isClaiming}>
            {isClaiming ? 'Claiming...' : 'Yes, claim it!'}
          </button>
        </div>
      </section>
    </div>
  )
}

function HotspotDetails({
  hotspot,
  activeClaim,
  isClaiming,
  onClaim,
}: {
  hotspot: Hotspot
  activeClaim: ActiveClaim | null
  isClaiming: boolean
  onClaim: (hotspot: Hotspot) => void
}) {
  const hasOtherActiveClaim = activeClaim !== null && activeClaim.hotspot_id !== hotspot.id
  const alreadyClaimedThis = activeClaim?.hotspot_id === hotspot.id
  const claimDisabled = isClaiming || hasOtherActiveClaim || alreadyClaimedThis

  return (
    <article className="detail-card">
      <div className="detail-card__header">
        <div>
          <p className="eyebrow">{hotspot.category}</p>
          <h2>{hotspot.name}</h2>
        </div>
        <span className={`confidence confidence--${hotspot.confidence}`}>
          {confidenceText(hotspot.confidence)}
        </span>
      </div>

      <p>{hotspot.reasoning}</p>
      <p className="claim-copy">
        {claimNote(hotspot.claimCount)} Hotspots that have been claimed are likely to be cleaned by
        others.
      </p>

      {hotspot.sources.length > 0 ? (
        <ul className="sources" aria-label="Supporting sources">
          {hotspot.sources.map((source) => (
            <li key={source.url}>
              <a href={source.url} target="_blank" rel="noreferrer">
                {source.title}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No recent web sources were available, so this ranking used mapped place heuristics.</p>
      )}

      <button className="secondary-button" disabled={claimDisabled} onClick={() => onClaim(hotspot)}>
        {alreadyClaimedThis ? 'Claimed for 3 days' : hasOtherActiveClaim ? 'One active claim allowed' : 'Claim Hotspot'}
      </button>
    </article>
  )
}

function App() {
  const missingEnv = getMissingClientEnv()
  const [address, setAddress] = useState('')
  const [countryCode, setCountryCode] = useState('US')
  const [state, setState] = useState('')
  const [search, setSearch] = useState<HotspotSearchResponse | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [activeClaim, setActiveClaim] = useState<ActiveClaim | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [message, setMessage] = useState('')
  const [isClaiming, setIsClaiming] = useState(false)
  const [pendingClaim, setPendingClaim] = useState<Hotspot | null>(null)

  const sortedHotspots = useMemo(() => (search ? sortHotspots(search.hotspots) : []), [search])
  const selectedHotspot = sortedHotspots.find((hotspot) => hotspot.id === selectedId) ?? sortedHotspots[0]
  const selectedCountry = countryOptions.find((country) => country.code === countryCode)
  const isUnitedStates = countryCode === 'US'

  useEffect(() => {
    if (missingEnv.length === 0) {
      getActiveClaim().then(setActiveClaim).catch(() => undefined)
    }
  }, [missingEnv.length])

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmedAddress = address.trim()

    if (!trimmedAddress) {
      setStatus('error')
      setMessage('Enter a U.S. address to generate cleanup leads.')
      return
    }

    setStatus('loading')
    setMessage('Searching mapped public places and gathering evidence...')

    try {
      const result = await generateHotspots(trimmedAddress, {
        countryCode,
        state: isUnitedStates ? state : undefined,
      })
      setSearch(result)
      setSelectedId(result.hotspots[0]?.id ?? null)
      setStatus('ready')
      setMessage(`Found ${result.hotspots.length} cleanup leads near ${result.center.label}.`)
    } catch (error) {
      setStatus('error')
      setMessage(error instanceof Error ? error.message : 'Something went wrong while generating hotspots.')
    }
  }

  async function confirmClaim() {
    if (!pendingClaim) {
      return
    }

    setIsClaiming(true)
    setMessage('Claiming this hotspot...')

    try {
      const result = await claimHotspot(pendingClaim.id)

      if (!result.ok || !result.hotspot_id || !result.expires_at) {
        setMessage(result.message)
        return
      }

      setActiveClaim({ hotspot_id: result.hotspot_id, expires_at: result.expires_at })
      setSearch((current) =>
        current ? updateHotspotClaimCount(current, result.hotspot_id!, result.claim_count) : current,
      )
      setMessage(result.message)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to claim this hotspot.')
    } finally {
      setIsClaiming(false)
      setPendingClaim(null)
    }
  }

  return (
    <main className="shell">
      <section className="hero">
        <p className="eyebrow">Volunteer cleanup intelligence</p>
        <h1>MyCleanMap</h1>
        <p className="tagline">Find the public places near you most likely to deserve a cleanup walk.</p>

        <form className="search-form" onSubmit={handleSubmit}>
          <label htmlFor="address">Address or nearby place</label>
          <div className="search-form__row">
            <input
              id="address"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder={isUnitedStates ? '1600 Pennsylvania Ave NW, Washington, DC' : 'Street, city, or landmark'}
              autoComplete="street-address"
            />
            <button disabled={status === 'loading' || missingEnv.length > 0} type="submit">
              {status === 'loading' ? 'Searching...' : 'Generate map'}
            </button>
          </div>
          <div className="location-selectors">
            <label>
              Country
              <select
                value={countryCode}
                onChange={(event) => {
                  const nextCountryCode = event.target.value
                  setCountryCode(nextCountryCode)

                  if (nextCountryCode !== 'US') {
                    setState('')
                  }
                }}
              >
                {countryOptions.map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              State
              <select
                value={state}
                onChange={(event) => setState(event.target.value)}
                disabled={!isUnitedStates}
                aria-describedby="state-help"
              >
                <option value="">
                  {isUnitedStates ? 'Choose a state, if helpful' : 'State is only used for U.S. searches'}
                </option>
                {stateOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
              <span id="state-help" className="field-help">
                {isUnitedStates
                  ? 'Optional, but useful for common city or street names.'
                  : `${selectedCountry?.label ?? 'This country'} searches use country-level filtering.`}
              </span>
            </label>
          </div>
        </form>

        {status === 'loading' && <LoadingPanel />}

        {missingEnv.length > 0 ? (
          <p className="status status--error">
            Missing frontend environment variables: {missingEnv.join(', ')}.
          </p>
        ) : (
          <p className={`status status--${status}`} role="status" aria-live="polite">
            {message || 'Enter an address to begin.'}
          </p>
        )}
      </section>

      {search && (
        <section className="results">
          <div className="map-card">
            <MapContainer
              className="map"
              center={[search.center.latitude, search.center.longitude]}
              zoom={11}
              scrollWheelZoom
            >
              <FitSearchBounds search={search} />
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <Circle
                center={[search.center.latitude, search.center.longitude]}
                radius={radiusMeters}
                pathOptions={{ color: '#0ea5e9', fillColor: '#bae6fd', fillOpacity: 0.12 }}
              />
              {search.hotspots.map((hotspot) => (
                <Marker
                  key={hotspot.id}
                  icon={createHotspotIcon(hotspot.id === selectedHotspot?.id)}
                  position={[hotspot.latitude, hotspot.longitude]}
                  eventHandlers={{ click: () => setSelectedId(hotspot.id) }}
                >
                  <Popup>
                    <strong>{hotspot.name}</strong>
                    <br />
                    {confidenceText(hotspot.confidence)} confidence
                  </Popup>
                </Marker>
              ))}
            </MapContainer>
            <MapPurposeBox />
          </div>

          <aside className="sidebar" aria-label="Hotspot details">
            <div className="hotspot-list" role="list">
              {sortedHotspots.map((hotspot) => (
                <button
                  key={hotspot.id}
                  className={hotspot.id === selectedHotspot?.id ? 'hotspot-row hotspot-row--active' : 'hotspot-row'}
                  onClick={() => setSelectedId(hotspot.id)}
                  type="button"
                >
                  <span>{hotspot.name}</span>
                  <span>{hotspot.score}/100</span>
                </button>
              ))}
            </div>

            {selectedHotspot && (
              <HotspotDetails
                hotspot={selectedHotspot}
                activeClaim={activeClaim}
                isClaiming={isClaiming}
                onClaim={setPendingClaim}
              />
            )}
          </aside>
        </section>
      )}

      {pendingClaim && (
        <ClaimModal
          hotspot={pendingClaim}
          isClaiming={isClaiming}
          onCancel={() => setPendingClaim(null)}
          onConfirm={confirmClaim}
        />
      )}

      <footer className="site-credit">
        Built by Alex Hansen |{' '}
        <a href="https://www.linkedin.com/in/alex-hansen-244282286" target="_blank" rel="noreferrer">
          LinkedIn
        </a>{' '}
        | <a href="mailto:dyrekampen@gmail.com">dyrekampen@gmail.com</a>
      </footer>
    </main>
  )
}

export default App
