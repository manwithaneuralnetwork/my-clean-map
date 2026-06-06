import { createClient } from '@supabase/supabase-js'
import { env, getMissingClientEnv } from './env'

const missingEnv = getMissingClientEnv()

export const supabase =
  missingEnv.length === 0
    ? createClient(env.supabaseUrl!, env.supabasePublishableKey!, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
        },
      })
    : null

export async function ensureAnonymousSession() {
  if (!supabase) {
    throw new Error(`Missing Supabase client configuration: ${missingEnv.join(', ')}`)
  }

  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession()

  if (sessionError) {
    throw sessionError
  }

  if (session) {
    return session
  }

  const { data, error } = await supabase.auth.signInAnonymously()

  if (error) {
    throw error
  }

  if (!data.session) {
    throw new Error('Supabase did not return an anonymous session.')
  }

  return data.session
}
