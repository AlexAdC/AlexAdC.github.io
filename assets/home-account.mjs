import { connectAlexOs } from "./quick-notes-cloud-config.mjs";

const button = document.querySelector("#workspace-account");
const dialog = document.querySelector("#workspace-account-dialog");
const title = document.querySelector("#workspace-account-title");
const signIn = document.querySelector("#workspace-sign-in");
const emailForm = document.querySelector("#workspace-email-request");
const email = document.querySelector("#workspace-sign-in-email");
const sendLink = emailForm.querySelector("button");
const codeOption = document.querySelector("#workspace-code-option");
const codeForm = document.querySelector("#workspace-code-sign-in");
const verifyCode = codeForm.querySelector("button");
const emailAddress = document.querySelector("#workspace-email");
const signOut = document.querySelector("#workspace-sign-out");
const status = document.querySelector("#workspace-account-status");
let connection;

function setSignInBusy(busy) {
  sendLink.disabled = busy;
  verifyCode.disabled = busy;
}

function showAccount(user) {
  const signedIn = Boolean(user);
  button.textContent = signedIn ? "Account" : "Sign in";
  title.textContent = signedIn ? "Alex OS account" : "Sign in to Alex OS";
  signIn.hidden = signedIn;
  signOut.hidden = !signedIn;
  emailAddress.hidden = !user?.email;
  emailAddress.textContent = user?.email ?? "";
  status.textContent = "";
  if (signedIn) {
    codeForm.reset();
    codeOption.open = false;
  }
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

emailForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (sendLink.disabled) return;
  const address = email.value.trim();
  setSignInBusy(true);
  try {
    const client = await connect();
    // Keep using the existing email callback URL registered with Supabase.
    const emailRedirectTo = new URL("./quick-notes/index.html", location.href).href;
    const { error } = await client.auth.signInWithOtp({ email: address, options: { emailRedirectTo } });
    if (error) throw error;
    codeForm.reset();
    codeOption.open = true;
    status.textContent = "Use the link in your email, or paste your one-time code below.";
  } catch {
    status.textContent = "Could not send the email. Check your email address and connection.";
  } finally {
    setSignInBusy(false);
  }
});

codeForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (verifyCode.disabled || !email.reportValidity()) return;
  const address = email.value.trim();
  const token = codeForm.elements.code.value.replace(/[\s-]/g, "");
  if (!/^\d{6,10}$/.test(token)) {
    status.textContent = "Enter the one-time code from your email.";
    codeForm.elements.code.focus();
    return;
  }
  setSignInBusy(true);
  try {
    const client = await connect();
    const { error } = await client.auth.verifyOtp({ email: address, token, type: "email" });
    if (error) {
      status.textContent = "That code could not be verified. Check it or request a new email.";
      return;
    }
    dialog.close();
  } catch {
    status.textContent = "Could not connect to verify the code. Try again.";
  } finally {
    setSignInBusy(false);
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
