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
let resendTimer;

function setSignInBusy(busy) {
  sendLink.disabled = busy || Boolean(resendTimer);
  verifyCode.disabled = busy;
}

function delayResend(seconds = 60) {
  clearTimeout(resendTimer);
  resendTimer = setTimeout(() => {
    resendTimer = undefined;
    sendLink.disabled = verifyCode.disabled;
  }, seconds * 1000);
}

function showEmailError(error) {
  if (error.code === "over_email_send_rate_limit" || error.code === "over_request_rate_limit" || error.status === 429) {
    const retrySeconds = Number(error.message?.match(/after (\d+) seconds?/i)?.[1]);
    codeOption.open = true;
    if (retrySeconds > 0) {
      delayResend(retrySeconds);
      status.textContent = "Please wait " + retrySeconds + " seconds before requesting another sign-in email.";
    } else {
      delayResend();
      status.textContent = "Alex OS has reached its email sending limit. Try again later, or enter a one-time code if you already have one.";
    }
    return;
  }
  if (error.code === "email_address_not_authorized") {
    status.textContent = "Alex OS email delivery does not allow this address. Contact the workspace owner.";
  } else if (error.code === "email_address_invalid") {
    status.textContent = "The sign-in service could not use this email address. Check the address and try again.";
  } else {
    status.textContent = "Alex OS could not send the sign-in email. Try again later.";
  }
}

function showAccount(user) {
  const signedIn = Boolean(user);
  button.textContent = signedIn ? "Account" : "Sign in";
  title.textContent = signedIn ? "Alex OS account" : "Sign in to Alex OS";
  signIn.hidden = signedIn;
  signOut.hidden = !signedIn;
  emailAddress.hidden = !user?.email;
  emailAddress.textContent = user?.email ?? "";
  if (signedIn) {
    status.textContent = "";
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

const callbackUrl = new URL(location.href);
const emailLinkResult = callbackUrl.searchParams.get("sign-in");
const fragment = new URLSearchParams(callbackUrl.hash.slice(1));
const expired = emailLinkResult === "expired" || fragment.get("error_code") === "otp_expired";
if (expired || emailLinkResult === "failed" || fragment.has("error") || fragment.has("error_code")) {
  callbackUrl.searchParams.delete("sign-in");
  if (fragment.has("error") || fragment.has("error_code")) callbackUrl.hash = "";
  history.replaceState(history.state, "", callbackUrl);
  dialog.showModal();
  codeOption.open = true;
  status.textContent = expired
    ? "This sign-in link has expired or was already used. Request a new email and use the latest link or code."
    : "This email link could not sign you in. Request a new email or enter the one-time code.";
}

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
    if (error) {
      showEmailError(error);
      return;
    }
    delayResend();
    codeForm.reset();
    codeOption.open = true;
    status.textContent = "Open the link in your latest email in this browser, or paste the code if one is included. You can resend in a minute.";
  } catch {
    status.textContent = "Could not connect to the sign-in service. Check your connection and try again.";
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
