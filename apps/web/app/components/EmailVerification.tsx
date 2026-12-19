"use client";

import { useState } from "react";

export default function EmailVerification({ email, busy, api, perform, verified, back, toast }: {
  email: string; busy: boolean;
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  perform: (fn: () => Promise<void>) => Promise<void>;
  verified: (result: any) => void; back: () => void; toast: (message: string) => void;
}) {
  const login = !!sessionStorage.getItem("rostersync-login-challenge");
  const [code, setCode] = useState("");
  return <section aria-label="Email verification">
    <h3>{login ? "Enter your login code" : "Please enter your verification code"}</h3>
    <p>We sent a 6-digit code to <strong>{email}</strong>. It expires in 10 minutes.</p>
    <form onSubmit={event => { event.preventDefault(); void perform(async () => {
      const result = await api("/auth/verify-code", "POST", { email, code, challenge: sessionStorage.getItem("rostersync-login-challenge") || undefined });
      sessionStorage.removeItem("rostersync-login-challenge");
      verified(result); toast(result.message);
    }); }}>
      <label>Verification code<input name="verificationCode" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required autoFocus value={code} onChange={event => setCode(event.target.value.replace(/[^0-9]/g, ""))} placeholder="123456"/></label>
      <button className="button primary wide" disabled={busy || code.length !== 6}>{login ? "Sign in" : "Verify email"}</button>
    </form>
    <button className="auth-switch" disabled={busy} onClick={() => { void perform(async () => {
      await api(login ? "/auth/resend-login" : "/auth/resend", "POST", { email, ...(login ? { challenge: sessionStorage.getItem("rostersync-login-challenge") } : {}) });
      setCode(""); toast("Check your inbox. You can request a new code once per minute.");
    }); }}>Resend code</button>
    <button className="auth-switch" disabled={busy} onClick={back}>Back to sign in</button>
  </section>;
}
