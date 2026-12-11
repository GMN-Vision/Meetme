import { createClient } from '@supabase/supabase-js'

// Resolve the optional legacy storage client inside the route's error boundary.
// Local disk downloads and list results remain available during a legacy outage.
let client: ReturnType<typeof createClient> | undefined
export const supabaseServer = {
  get storage() {
    if (!client) {
      const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY
      if (!url || !key) throw new Error('Legacy file storage is not configured.')
      client = createClient(url, key)
    }
    return client.storage
  },
}

export default supabaseServer
