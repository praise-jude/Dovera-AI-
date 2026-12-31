import { useEffect, useState } from "react";
import * as api from "../lib/api";
import type { Account as AccountInfo } from "../lib/api";
import { Button } from "../components/ui";
import { PasswordInput } from "../components/PasswordInput";
import { useStore } from "../lib/store";

export function Account() {
  const { setAccountSaved } = useStore();
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [claimEmail, setClaimEmail] = useState("");
  const [claimPassword, setClaimPassword] = useState("");
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimed, setClaimed] = useState(false);
  const [claimCode, setClaimCode] = useState("");
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [claimNote, setClaimNote] = useState<string | null>(null);

  // Forgot password: email → code → new password.
  const [showReset, setShowReset] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [resetSent, setResetSent] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNote, setResetNote] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);

  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [showLogin, setShowLogin] = useState(false);

  useEffect(() => {
    api
      .ensureAuth()
      .then(() => api.getAccount())
      .then(setAccount)
      .catch(() => setError("Couldn't load your account."));
  }, []);

  // Step 1 sends a code to the email; step 2 saves the email and password with that code.
  const doClaim = async () => {
    setClaimError(null);
    if (claimPassword.length < 8) {
      setClaimError("Password must be at least 8 characters.");
      return;
    }
    const email = claimEmail.trim();
    setClaimBusy(true);
    try {
      if (codeSentTo !== email.toLowerCase()) {
        setClaimNote(await api.sendCode(email, "claim"));
        setCodeSentTo(email.toLowerCase());
        setClaimCode("");
        return;
      }
      const updated = await api.setCredentials(email, claimPassword, claimCode.trim());
      setAccount(updated);
      setAccountSaved(true);
      setClaimed(true);
      setClaimNote(null);
    } catch (err) {
      setClaimError(err instanceof api.ApiError ? err.message : "Couldn't save your account. Please try again.");
    } finally {
      setClaimBusy(false);
    }
  };

  const doLogin = async () => {
    setLoginError(null);
    setLoginBusy(true);
    try {
      await api.login(loginEmail, loginPassword);
      window.location.reload();
    } catch (err) {
      setLoginBusy(false);
      setLoginError(err instanceof api.ApiError ? err.message : "Incorrect email or password.");
    }
  };

  const doReset = async () => {
    setResetError(null);
    setResetBusy(true);
    try {
      if (!resetSent) {
        setResetNote(await api.sendCode(resetEmail.trim(), "reset"));
        setResetSent(true);
      } else {
        if (resetPassword.length < 8) { setResetError("Password must be at least 8 characters."); return; }
        await api.resetPassword(resetEmail.trim(), resetCode.trim(), resetPassword);
        window.location.reload();
      }
    } catch (err) {
      setResetError(err instanceof api.ApiError ? err.message : "Couldn't do that. Please try again.");
    } finally {
      setResetBusy(false);
    }
  };

  const [delOpen, setDelOpen] = useState(false);
  const [delWord, setDelWord] = useState("");
  const [delPassword, setDelPassword] = useState("");
  const [delBusy, setDelBusy] = useState(false);
  const [delError, setDelError] = useState<string | null>(null);
  const doDelete = async () => {
    setDelBusy(true); setDelError(null);
    try {
      await api.deleteAccount(delWord, account?.isDeviceAccount ? undefined : delPassword);
      api.logout();
      window.alert("Your account and everything in it has been deleted.");
      window.location.reload();
    } catch (err) {
      setDelError(err instanceof api.ApiError ? err.message : "Couldn't delete the account. Please try again.");
    } finally { setDelBusy(false); }
  };

  const doLogout = () => {
    if (!window.confirm("Log out of this account on this device?")) return;
    api.logout();
    window.location.reload();
  };

  return (
    <div className="screen account-screen vup">
      <div className="real-badge" style={{ marginBottom: 14 }}>
        <span className="real-badge-dot" /> Real account, real login
      </div>

      {error && <p className="disclaimer-note" style={{ color: "var(--danger)" }}>{error}</p>}
      {!account && !error && <p className="disclaimer-note">Loading…</p>}

      {account && (
        <>
          {account.isDeviceAccount ? (
            <>
              <div style={{ fontSize: 18, fontWeight: 700, margin: "0 2px 6px" }}>Sign up</div>
              <p className="disclaimer-note" style={{ margin: "0 2px 14px" }}>
                Save your account with your email and a password, so your videos and credits are never lost and you can
                log in on any phone or computer. Everything you've made so far stays with you.
              </p>

              <div className="section-label" style={{ marginTop: 0 }}>Email</div>
              <input
                className="text-input"
                type="email"
                placeholder="you@example.com"
                value={claimEmail}
                onChange={(e) => { setClaimEmail(e.target.value); setClaimNote(null); }}
                style={{ marginBottom: 12 }}
              />
              <div className="section-label" style={{ marginTop: 0 }}>Password</div>
              <PasswordInput
                autoComplete="new-password"
                placeholder="At least 8 characters"
                value={claimPassword}
                onChange={setClaimPassword}
                style={{ marginBottom: 14 }}
              />
              {codeSentTo === claimEmail.trim().toLowerCase() && (
                <>
                  <div className="section-label" style={{ marginTop: 0 }}>Code from your email</div>
                  <input
                    className="text-input"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="6-digit code"
                    value={claimCode}
                    onChange={(e) => setClaimCode(e.target.value.replace(/\D/g, ""))}
                    style={{ marginBottom: 12, letterSpacing: 4 }}
                    aria-label="Code from your email"
                  />
                </>
              )}
              {claimNote && <p className="disclaimer-note" style={{ margin: "0 2px 10px" }}>{claimNote}</p>}
              {claimError && <p className="disclaimer-note" style={{ color: "var(--danger)" }}>{claimError}</p>}
              {codeSentTo === claimEmail.trim().toLowerCase() ? (
                <>
                  <Button variant="primary" full disabled={claimBusy || claimCode.length !== 6} onClick={doClaim}>
                    {claimBusy ? "Saving…" : "Save my account"}
                  </Button>
                  <button className="link-btn" style={{ marginTop: 8 }} disabled={claimBusy} onClick={() => { setCodeSentTo(null); setClaimNote(null); }}>
                    Didn't get it? Send a new code
                  </button>
                </>
              ) : (
                <Button variant="primary" full disabled={claimBusy || !claimEmail} onClick={doClaim}>
                  {claimBusy ? "Sending…" : "Email me a code"}
                </Button>
              )}
              <p className="disclaimer-note" style={{ margin: "8px 2px 0" }}>
                We email you a 6-digit code to prove the email is yours. Your projects and credits stay on this account.
              </p>
            </>
          ) : (
            <div className="card" style={{ marginBottom: 16 }}>
              {claimed && (
                <p className="disclaimer-note" style={{ color: "var(--accent)", margin: "0 0 8px" }}>
                  Saved — you can now log in with this email on any device.
                </p>
              )}
              <div style={{ fontSize: 13.5, fontWeight: 600 }}>Signed in as</div>
              <div style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 2 }}>{account.email}</div>
            </div>
          )}

          <Button variant="ghost" full onClick={doLogout} style={{ marginTop: account.isDeviceAccount ? 8 : 0 }}>
            Log out of this device
          </Button>

          <div className="section-label">{account.isDeviceAccount ? "Already have an account? Log in" : "Log in to a different account"}</div>
          {!showLogin ? (
            <>
              <Button variant="secondary" full onClick={() => setShowLogin(true)}>
                Log in with email &amp; password
              </Button>
              <button className="link-btn" style={{ marginTop: 8 }} onClick={() => { setShowLogin(true); setShowReset(true); }}>
                Forgot password?
              </button>
            </>
          ) : (
            <>
              <input
                className="text-input"
                type="email"
                placeholder="you@example.com"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                style={{ marginBottom: 10 }}
              />
              <PasswordInput
                autoComplete="current-password"
                placeholder="Password"
                value={loginPassword}
                onChange={setLoginPassword}
                style={{ marginBottom: 12 }}
              />
              {loginError && <p className="disclaimer-note" style={{ color: "var(--danger)" }}>{loginError}</p>}
              <Button variant="primary" full disabled={loginBusy || !loginEmail || !loginPassword} onClick={doLogin}>
                {loginBusy ? "Logging in…" : "Log in"}
              </Button>
              <p className="disclaimer-note" style={{ margin: "8px 2px 0" }}>
                This replaces the account currently active on this device.
              </p>
              <button className="link-btn" style={{ marginTop: 8 }} onClick={() => { setShowReset(!showReset); setResetEmail(resetEmail || loginEmail); }}>
                Forgot password?
              </button>
            </>
          )}

          {showLogin && showReset && (
            <div className="card" style={{ marginTop: 12 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 8 }}>Reset your password</div>
              <input
                className="text-input"
                type="email"
                placeholder="you@example.com"
                value={resetEmail}
                disabled={resetSent}
                onChange={(e) => setResetEmail(e.target.value)}
                style={{ marginBottom: 10 }}
                aria-label="Your account email"
              />
              {resetSent && (
                <>
                  <input
                    className="text-input"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="6-digit code"
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value.replace(/\D/g, ""))}
                    style={{ marginBottom: 10, letterSpacing: 4 }}
                    aria-label="Code from your email"
                  />
                  <PasswordInput
                    autoComplete="new-password"
                    placeholder="New password (at least 8 characters)"
                    value={resetPassword}
                    onChange={setResetPassword}
                    style={{ marginBottom: 12 }}
                    aria-label="New password"
                  />
                </>
              )}
              {resetNote && <p className="disclaimer-note" style={{ margin: "0 2px 10px" }}>{resetNote}</p>}
              {resetError && <p className="disclaimer-note" style={{ color: "var(--danger)" }}>{resetError}</p>}
              <Button variant="primary" full disabled={resetBusy || !resetEmail || (resetSent && (resetCode.length !== 6 || !resetPassword))} onClick={doReset}>
                {resetBusy ? "Please wait…" : resetSent ? "Set new password and log in" : "Email me a code"}
              </Button>
              {resetSent && (
                <button className="link-btn" style={{ marginTop: 8 }} disabled={resetBusy} onClick={() => { setResetSent(false); setResetNote(null); setResetCode(""); }}>
                  Use a different email or send a new code
                </button>
              )}
              <p className="disclaimer-note" style={{ margin: "8px 2px 0" }}>
                Setting a new password signs you out on your other devices.
              </p>
            </div>
          )}

          <div className="section-label">Delete my account</div>
          {account.isOwner ? <p className="disclaimer-note" style={{ margin: "0 2px" }}>Owner accounts can't be deleted from the app.</p> : !delOpen ? (
            <button className="link-btn" style={{ color: "var(--danger)" }} onClick={() => setDelOpen(true)}>Delete my account and all my videos</button>
          ) : (
            <div className="card" style={{ display: "grid", gap: 10 }}>
              <p className="disclaimer-note" style={{ margin: 0 }}>
                This deletes your account for good: your videos, uploads, music, brand kit, connected social accounts and any credits left. It can't be undone. Download any videos you want to keep first.
              </p>
              {!account.isDeviceAccount && <PasswordInput autoComplete="current-password" placeholder="Your password" value={delPassword} onChange={setDelPassword} aria-label="Your password" />}
              <input className="text-input" value={delWord} onChange={(e) => setDelWord(e.target.value)} placeholder="Type DELETE to confirm" aria-label="Type DELETE to confirm" autoComplete="off" />
              {delError && <p className="disclaimer-note" style={{ margin: 0, color: "var(--danger)" }}>{delError}</p>}
              <Button variant="primary" full disabled={delBusy || delWord.trim().toUpperCase() !== "DELETE" || (!account.isDeviceAccount && !delPassword)} onClick={doDelete}>{delBusy ? "Deleting…" : "Delete my account for good"}</Button>
              <button className="link-btn" style={{ justifySelf: "start" }} onClick={() => { setDelOpen(false); setDelError(null); setDelWord(""); setDelPassword(""); }}>Cancel</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
