export const authStorageKey = "alex-os.quick-notes.auth";

export const cloudConfig = Object.freeze({
  url: "https://kpswqlydzmvthlftaayy.supabase.co",
  key: "sb_publishable_ZMPSXTiiv9k7CdMbRBVdyg_9pph55AT",
});

export async function connectAlexOs() {
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm");
  return createClient(cloudConfig.url, cloudConfig.key, {
    auth: { flowType: "pkce", storageKey: authStorageKey },
  });
}
