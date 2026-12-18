import assert from "node:assert/strict";

export async function verificationCode(email, excludedIds = []) {
  const mailpit = process.env.MAILPIT_URL || (process.env.SMTP_HOST ? "http://mailpit:8025" : "http://localhost:8025");
  for (let attempt = 0; attempt < 200; attempt++) {
    const listing = await (await fetch(mailpit + "/api/v1/search?query=" + encodeURIComponent("to:" + email))).json();
    for (const message of listing.messages || []) {
      if (!message.To?.some(recipient => recipient.Address === email)) continue;
      if (!["Verify your RosterSync email", "Your RosterSync login code"].includes(message.Subject) || excludedIds.includes(message.ID)) continue;
      const contents = await (await fetch(mailpit + "/api/v1/message/" + message.ID)).json();
      const code = contents.Text?.match(/Your (?:verification|login) code: ([0-9]{6})/);
      if (code) return { code: code[1], id: message.ID, text: contents.Text };
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("Verification email not delivered: " + email);
}

export async function verifiedAccount(registration, credentials, base = process.env.API_URL || "http://127.0.0.1:8000") {
  if (!registration.verificationRequired) return registration;
  assert.equal(registration.token, undefined);
  const { code } = await verificationCode(credentials.email);
  const verify = await fetch(base + "/auth/verify-code", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: credentials.email, code }) });
  const data = await verify.json();
  assert.equal(verify.status, 201, JSON.stringify(data));
  assert.equal(data.user.emailVerified, true);
  return data;
}
