import { createClient } from '@supabase/supabase-js';
import { setMonitoringSender, timedFetch } from './monitoring';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables');
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, { global: { fetch: timedFetch } });

setMonitoringSender((fn, args) => supabase.schema('gov').rpc(fn, args));
