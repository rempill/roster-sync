"use client";

export default function AccountEmail({ email, verified, busy, resend }: {
  email: string; verified: boolean | undefined; busy: boolean; resend: () => void;
}) {
  return <section className="account-email" aria-label="Account email">
    <div className="account-email-heading"><h3>Email address</h3><span className={"verification-badge " + (verified === true ? "verified" : verified === false ? "unverified" : "unknown")} aria-label="Email verification status" data-verified={verified === undefined ? "unknown" : String(verified)}>{verified === true ? "Verified" : verified === false ? "Not verified" : "Status unavailable"}</span></div>
    <label>University email<input aria-label="Your university email" type="email" value={email} readOnly autoComplete="email"/></label>
    <p>{verified === true ? "Your account email is marked as verified." : verified === false ? "Verify this address using the link sent to your university inbox." : "Refresh the page to load your verification status."}</p>
    {verified === false && <button className="button secondary" type="button" disabled={busy} onClick={resend}>Resend verification email</button>}
  </section>;
}
