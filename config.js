// Supabase project credentials
const SUPABASE_URL = "https://srpiwvxtvqpwqhvpkqlb.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNycGl3dnh0dnFwd3FodnBrcWxiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgwMjM0NjIsImV4cCI6MjExMzU5OTQ2Mn0.aRJ2T7DMrd2aDpsRukuZnFR4zbYataPp8XPePSus7hc";

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);


// Public key for push notifications (safe to publish)
const VAPID_PUBLIC_KEY = "BJ0HQtwAdWKK-WT_gpuMIAxzE-SkvJOtqeSpT-_7QHBThdzxXU3PcN84EH5il96GSRIMhs7RW_Qdm-xyHuwuLt4";
