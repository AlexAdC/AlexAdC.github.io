import { connectAlexOs } from "./quick-notes-cloud-config.mjs";

const button = document.querySelector("#workspace-account");
const dialog = document.querySelector("#workspace-account-dialog");
const title = document.querySelector("#workspace-account-title");
const signIn = document.querySelector("#workspace-sign-in");
const passwordForm = document.querySelector("#workspace-password-sign-in");
const signInWithPassword = passwordForm.querySelector("button");
const emailOption = document.querySelector("#workspace-email-option");
const emailForm = document.querySelector("#workspace-email-request");
const email = document.querySelector("#workspace-sign-in-email");
const sendLink = emailForm.querySelector("button");
const codeOption = document.querySelector("#workspace-code-option");
const codeForm = document.querySelector("#workspace-code-sign-in");
const verifyCode = codeForm.querySelector("button");
const emailAddress = document.querySelector("#workspace-email");
const passwordSettings = document.querySelector("#workspace-password-settings");
const passwordUpdateForm = document.querySelector("#workspace-password-update");
const savePassword = passwordUpdateForm.querySelector("button");
const signOut = document.querySelector("#workspace-sign-out");
const status = document.querySelector("#workspace-account-status");
let connection;
let resendTimer;
let accountId;

function setSignInBusy(busy) {
  signInWithPassword.disabled = busy;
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

function clearPasswords() {
  passwordForm.elements.password.value = "";
  passwordUpdateForm.elements.password.value = "";
  passwordUpdateForm.elements.confirmation.value = "";
}

function showAccount(user) {
  const signedIn = Boolean(user);
  button.textContent = signedIn ? "Account" : "Sign in";
  title.textContent = signedIn ? "Alex OS account" : "Sign in to Alex OS";
  signIn.hidden = signedIn;
  signOut.hidden = !signedIn;
  emailAddress.hidden = !user?.email;
  emailAddress.textContent = user?.email ?? "";
  passwordSettings.hidden = !user?.email;
  passwordUpdateForm.elements.email.value = user?.email ?? "";
  if (accountId === user?.id) return;

  accountId = user?.id;
  status.textContent = "";
  clearPasswords();
  codeForm.reset();
  emailOption.open = false;
  codeOption.open = false;
  passwordSettings.open = false;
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

dialog.addEventListener("close", clearPasswords);
emailOption.addEventListener("toggle", () => {
  if (emailOption.open && !email.value) email.value = passwordForm.elements.email.value;
});

const callbackUrl = new URL(location.href);
const emailLinkResult = callbackUrl.searchParams.get("sign-in");
const fragment = new URLSearchParams(callbackUrl.hash.slice(1));
const expired = emailLinkResult === "expired" || fragment.get("error_code") === "otp_expired";
if (expired || emailLinkResult === "failed" || fragment.has("error") || fragment.has("error_code")) {
  callbackUrl.searchParams.delete("sign-in");
  if (fragment.has("error") || fragment.has("error_code")) callbackUrl.hash = "";
  history.replaceState(history.state, "", callbackUrl);
  dialog.showModal();
  emailOption.open = true;
  codeOption.open = true;
  status.textContent = expired
    ? "This sign-in link has expired or was already used. Request a new email and use the latest link or code."
    : "This email link could not sign you in. Request a new email or enter the one-time code.";
}

passwordForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (signInWithPassword.disabled || accountId) return;
  const credentials = {
    email: passwordForm.elements.email.value.trim(),
    password: passwordForm.elements.password.value
  };
  setSignInBusy(true);
  status.textContent = "";
  try {
    const client = await connect();
    const { error } = await client.auth.signInWithPassword(credentials);
    if (error) {
      status.textContent = error.status === 429 || error.code === "over_request_rate_limit"
        ? "Too many sign-in attempts. Try again in a few minutes."
        : "Check your email and password, or sign in with an email link.";
      return;
    }
    dialog.close();
  } catch {
    status.textContent = "Could not connect to the sign-in service. Check your connection and try again.";
  } finally {
    setSignInBusy(false);
  }
});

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

passwordUpdateForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (!accountId || passwordSettings.hidden || savePassword.disabled || signOut.disabled) return;
  const { password, confirmation } = passwordUpdateForm.elements;
  if (password.value !== confirmation.value) {
    status.textContent = "The passwords do not match.";
    confirmation.focus();
    return;
  }

  const owner = accountId;
  const newPassword = password.value;
  savePassword.disabled = true;
  signOut.disabled = true;
  status.textContent = "";
  try {
    const client = await connect();
    if (accountId !== owner) return;
    const { error } = await client.auth.updateUser({ password: newPassword });
    if (accountId !== owner) return;
    if (error) {
      if (["reauthentication_needed", "session_expired", "session_not_found"].includes(error.code)) {
        status.textContent = "Sign in again before setting a password.";
      } else if (error.code === "weak_password" || error.code === "same_password") {
        status.textContent = error.message;
      } else {
        status.textContent = "Could not save your password. Try again.";
      }
      return;
    }
    clearPasswords();
    passwordSettings.open = false;
    status.textContent = "Password saved. You can now sign in with it on another device.";
  } catch {
    if (accountId === owner) status.textContent = "Could not connect to save your password. Try again.";
  } finally {
    savePassword.disabled = false;
    signOut.disabled = false;
  }
});

signOut.addEventListener("click", async () => {
  if (signOut.disabled) return;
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
