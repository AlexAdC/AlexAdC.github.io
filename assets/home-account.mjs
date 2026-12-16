import { connectAlexOs } from "./quick-notes-cloud-config.mjs";

const button = document.querySelector("#workspace-account");
const dialog = document.querySelector("#workspace-account-dialog");
const title = document.querySelector("#workspace-account-title");
const signIn = document.querySelector("#workspace-sign-in");
const sendLink = signIn.querySelector("button");
const emailAddress = document.querySelector("#workspace-email");
const signOut = document.querySelector("#workspace-sign-out");
const status = document.querySelector("#workspace-account-status");
let connection;

function showAccount(user) {
  const signedIn = Boolean(user);
  button.textContent = signedIn ? "Account" : "Sign in";
  title.textContent = signedIn ? "Alex OS account" : "Sign in to Alex OS";
  signIn.hidden = signedIn;
  signOut.hidden = !signedIn;
  emailAddress.hidden = !user?.email;
  emailAddress.textContent = user?.email ?? "";
  status.textContent = "";
}

function connect() {
  connection ??= connectAlexOs().then(client => {
    client.auth.onAuthStateChange((_event, session) => showAccount(session?.user));
    return client;
  }).catch(error => {
    connection = undefined;
    throw error;
  });
  return connection;
}

button.hidden = false;
button.addEventListener("click", () => {
  dialog.showModal();
  connect().catch(() => { status.textContent = "Could not connect to Alex OS."; });
});
connect().catch(() => {});

signIn.addEventListener("submit", async event => {
  event.preventDefault();
  sendLink.disabled = true;
  try {
    const client = await connect();
    const email = new FormData(signIn).get("email").trim();
    // Keep using the existing email callback URL registered with Supabase.
    const emailRedirectTo = new URL("./quick-notes/index.html", location.href).href;
    const { error } = await client.auth.signInWithOtp({ email, options: { emailRedirectTo } });
    if (error) throw error;
    status.textContent = "Open the email link in this browser to sign in.";
  } catch {
    status.textContent = "Could not send the link. Check your email address and connection.";
  } finally {
    sendLink.disabled = false;
  }
});

signOut.addEventListener("click", async () => {
  signOut.disabled = true;
  try {
    const client = await connect();
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) throw error;
    dialog.close();
  } catch {
    status.textContent = "Could not sign out. Try again.";
  } finally {
    signOut.disabled = false;
  }
});
