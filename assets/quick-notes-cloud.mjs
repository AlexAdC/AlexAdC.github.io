import { equalNotes, mergeNotes } from "./notes-merge.mjs";
import { cloudConfig, pianoSignInReturnKey } from "./quick-notes-cloud-config.mjs";

const panel = document.querySelector("#note-sync");
const form = document.querySelector("#note-sign-in");
const signOut = document.querySelector("#note-sign-out");
const syncNow = document.querySelector("#note-sync-now");
const message = document.querySelector("#note-sync-status");
const local = window.alexOsNotes;
const isEmailCallback = new URLSearchParams(location.search).has("code");

function takePianoReturn() {
  try {
    const expires = Number(localStorage.getItem(pianoSignInReturnKey));
    localStorage.removeItem(pianoSignInReturnKey);
    return expires > Date.now();
  } catch {
    return false;
  }
}

if (cloudConfig && local) {
  panel.hidden = false;
  start().catch(() => { message.textContent = "Could not connect. Your browser can still save notes."; });
}

async function start() {
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm");
  const client = createClient(cloudConfig.url, cloudConfig.key, {
    auth: { flowType: "pkce", storageKey: "alex-os.quick-notes.auth" },
  });
  let account = null;
  let base = new Map();
  let timer;
  let run;
  let rerun = false;
  let conflictCount = 0;
  let imported = new Map();

  function cache() {
    return account && local.writeCache(account, { base: [...base], notes: [...local.snapshot()] });
  }

  function schedule(delay = 800) {
    if (!account) return;
    clearTimeout(timer);
    timer = setTimeout(sync, delay);
  }

  function activate(user) {
    if ((user?.id ?? null) === account) return;
    account = user?.id ?? null;
    imported = new Map();
    conflictCount = 0;
    form.hidden = Boolean(account);
    signOut.hidden = !account;
    syncNow.hidden = !account;
    if (!account) {
      local.useBrowserNotes();
      message.textContent = "Sign in to sync notes with your other devices.";
      return;
    }
    const cached = local.readCache(account);
    base = new Map(cached?.base ?? []);
    imported = local.browserNotes();
    const pending = mergeNotes(new Map(), new Map(cached?.notes ?? []), imported).merged;
    local.useCloudNotes(pending);
    cache();
    message.textContent = "Syncing…";
    schedule(0);
  }

  async function synchronize(owner) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const { data: row, error } = await client.from("alex_os_quick_notes")
        .select("revision,notes").eq("owner_id", owner).maybeSingle();
      if (error) throw error;
      if (owner !== account) return;

      const remote = new Map(row?.notes ?? []);
      const working = local.snapshot();
      const { merged, conflicts } = mergeNotes(base, working, remote);
      if (!equalNotes(merged, remote)) {
        const next = { revision: crypto.randomUUID(), notes: [...merged] };
        const result = row
          ? await client.from("alex_os_quick_notes").update(next).eq("owner_id", owner)
            .eq("revision", row.revision).select("revision").maybeSingle()
          : await client.from("alex_os_quick_notes").insert({ ...next, owner_id: owner })
            .select("revision").single();
        if (result.error?.code === "23505" || (!result.error && !result.data)) continue;
        if (result.error) throw result.error;
      }

      if (owner !== account) return;
      const duringSync = mergeNotes(working, local.snapshot(), merged);
      base = merged;
      local.useCloudNotes(duringSync.merged);
      cache();
      if (imported.size) {
        local.finishImport(imported);
        imported.clear();
      }
      if (!equalNotes(base, duringSync.merged)) rerun = true;
      conflictCount += conflicts + duringSync.conflicts;
      message.textContent = conflictCount
        ? "Synced. Conflicting edits were kept as separate notes."
        : "Synced across devices.";
      return;
    }
    throw new Error("Sync could not save during concurrent edits.");
  }

  function sync() {
    if (!account) return Promise.resolve();
    if (run) {
      rerun = true;
      return run;
    }
    const owner = account;
    syncNow.disabled = true;
    run = synchronize(owner).catch(() => {
      if (owner === account) message.textContent = "Sync paused. Your edits are saved here and will retry.";
    }).finally(() => {
      run = null;
      syncNow.disabled = false;
      if (rerun) {
        rerun = false;
        schedule(0);
      }
    });
    return run;
  }

  local.onChange(() => {
    if (!account) return;
    cache();
    message.textContent = "Edits waiting to sync…";
    schedule(0);
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const email = new FormData(form).get("email").trim();
    const submit = form.querySelector("button");
    submit.disabled = true;
    try {
      takePianoReturn();
      const { error } = await client.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: new URL("./index.html", window.location.href).href },
      });
      message.textContent = error
        ? "Could not send a sign-in link. Check your email address and try again."
        : "Open the email link in this browser to sign in.";
    } catch {
      message.textContent = "Could not send a sign-in link. Try again when online.";
    } finally {
      submit.disabled = false;
    }
  });

  signOut.addEventListener("click", async () => {
    signOut.disabled = true;
    try {
      await sync();
      if (!equalNotes(base, local.snapshot())) {
        message.textContent = "Some edits are still waiting to sync. Reconnect before signing out.";
        return;
      }
      const owner = account;
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) throw error;
      if (owner) local.clearCache(owner);
      activate(null);
    } catch {
      message.textContent = "Could not sign out. Try again.";
    } finally {
      signOut.disabled = false;
    }
  });

  syncNow.addEventListener("click", sync);
  window.addEventListener("online", sync);
  window.addEventListener("focus", sync);
  window.addEventListener("storage", event => {
    if (account && event.key === "alex-os.quick-notes.auth") schedule(0);
  });
  setInterval(() => { if (!document.hidden) sync(); }, 20000);
  client.auth.onAuthStateChange((event, session) => {
    if (isEmailCallback && event === "SIGNED_IN" && session?.user && takePianoReturn()) {
      location.replace(new URL("../projects/music/piano-tab-reader.html", location.href));
      return;
    }
    activate(session?.user);
  });
}
