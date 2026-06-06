export const env = {
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  supabasePublishableKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined,
}

export function getMissingClientEnv() {
  const missing: string[] = []

  if (!env.supabaseUrl) {
    missing.push('VITE_SUPABASE_URL')
  }

  if (!env.supabasePublishableKey) {
    missing.push('VITE_SUPABASE_PUBLISHABLE_KEY')
  }

  return missing
}
