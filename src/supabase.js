import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = "https://vbshhhwgvebjnmqvmswx.supabase.co"
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZic2hoaHdndmViam5tcXZtc3d4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg0NzY4MDEsImV4cCI6MjA5NDA1MjgwMX0.ubXHHhNljERk5Wj94dn-84bTtQS-eXSJlX7r42SJfZE"

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY)
