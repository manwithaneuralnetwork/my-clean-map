# MyCleanMap

MyCleanMap is a one-page React + Vite app that generates evidence-based cleanup leads near a submitted address. Pins are grounded in OpenStreetMap places; Tavily and OpenAI can enrich/rank those candidates, but the app keeps a deterministic fallback so it can still run without AI.

Live site: https://mycleanmap.netlify.app

## Local Setup

1. Copy .env.example to .env.local.
2. Fill VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY from the Supabase project.
3. Enable anonymous sign-ins in Supabase Auth.
4. Store server-only secrets in Supabase Edge Function secrets, not in .env.local:
   - TAVILY_API_KEY
   - OPENAI_API_KEY optional
   - OPENAI_MODEL optional, defaults to gpt-5.4-mini
   - OSM_CONTACT public contact email or project URL for OSM requests
5. Install dependencies with npm.cmd install.
6. Run npm.cmd run dev.

## Supabase

Schema and RLS live in supabase/migrations/202606050001_mycleanmap_mvp.sql.

The Edge Function is supabase/functions/generate-hotspots. It:

- geocodes the address server-side with Nominatim,
- discovers nearby public-place candidates with Overpass,
- gathers optional public evidence with Tavily,
- ranks with OpenAI structured output when configured,
- falls back to deterministic scoring,
- stores/reuses cached hotspot responses,
- refreshes claim counts before returning data.

Claiming is handled by the claim_hotspot RPC. It enforces one active 72-hour anonymous-user claim in the database.

## Quality Checks

Run npm.cmd run test:run and npm.cmd run build.

## Deployment Notes

Deploy only after local acceptance passes. The Vite frontend can deploy to Netlify with build command npm run build and publish directory dist. Supabase hosts the database and Edge Function.

Never commit Tavily, OpenAI, service-role, or CAPTCHA secrets. The Tavily key that appeared in the source PDF should be revoked.
