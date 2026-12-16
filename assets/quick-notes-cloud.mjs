import { equalNotes, mergeNotes } from "./notes-merge.mjs";
import { authStorageKey, connectAlexOs } from "./quick-notes-cloud-config.mjs";

const panel = document.querySelector("#note-sync");
const syncNow = document.querySelector("#note-sync-now");
const message = document.querySelector("#note-sync-status");
const local = window.alexOsNotes;
const isEmailCallback = new URLSearchParams(location.search).has("code");
const callbackResult = new URLSearchParams(location.hash.slice(1));

if (callbackResult.has("error_code") || callbackResult.has("error")) {
  const home = new URL("../index.html", location.href);
  home.searchParams.set("sign-in", callbackResult.get("error_code") === "otp_expired" ? "expired" : "failed");
  location.replace(home);
} else if (local) {
  panel.hidden = false;
  start().catch(() => { message.textContent = "Could not connect. Your browser can still save notes."; });
}

async function start() {
  const client = await connectAlexOs();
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
    if (account) {
      const notes = local.snapshot();
      if (equalNotes(base, notes)) local.clearCache(account);
      else local.writeCache(account, { base: [...base], notes: [...notes] });
    }
    account = user?.id ?? null;
    imported = new Map();
    conflictCount = 0;
    syncNow.hidden = !account;
    if (!account) {
      local.useBrowserNotes();
      message.textContent = "Sign in from Alex OS home to sync notes across devices.";
      return;
    }
    const cached = local.readCache(account);
    base = new Map(cached?.base ?? []);
    imported = local.browserNotes();
    const pending = mergeNotes(new Map(), new Map(cached?.notes ?? []), imported).merged;
    local.useCloudNotes(pending);
    cache();
    message.textContent = "Syncing.";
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
    message.textContent = "Edits waiting to sync.";
    schedule(0);
  });

  syncNow.addEventListener("click", sync);
  window.addEventListener("online", sync);
  window.addEventListener("focus", sync);
  window.addEventListener("storage", event => {
    if (account && event.key === authStorageKey) schedule(0);
  });
  setInterval(() => { if (!document.hidden) sync(); }, 20000);
  client.auth.onAuthStateChange((event, session) => {
    if (isEmailCallback && event === "SIGNED_IN" && session?.user) {
      location.replace(new URL("../index.html", location.href));
      return;
    }
    activate(session?.user);
  });
}
