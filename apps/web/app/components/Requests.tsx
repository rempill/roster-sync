"use client";

import { useState } from "react";

type Request = { id: string; userId: string; kind: string; status: string; user: { name: string; email: string; skills: string[] }; team: { name: string; ownerId: string } };
type Notice = { id: string; message: string; createdAt: string; readAt: string | null };
export default function Requests({ userId, requests, notices, api, perform, refresh, toast, busy }: {
  userId: string; requests: Request[]; notices: Notice[]; api: (path: string, method?: string, body?: unknown) => Promise<any>;
  perform: (fn: () => Promise<void>) => Promise<void>; refresh: () => Promise<void>; toast: (message: string) => void; busy: boolean;
}) {
  const [approving, setApproving] = useState<Request | null>(null);
  const resolve = (path: string, message: string) => perform(async () => { await api(path, "POST", {}); setApproving(null); await refresh(); toast(message); });
  return <>
    <div className="heading-row"><div><div className="eyebrow">APPLICATIONS AND ACTIVITY</div><h1>Keep things moving<span>.</span></h1><p>Review applications, invitations and your latest team updates.</p></div></div>
    <section className="panel"><h2>Applications & invitations</h2>{!requests.length && <p className="empty">Nothing here yet. Your next connection starts in Discover.</p>}
      {requests.map(request => <div className="request-row" key={request.id}><div><strong>{request.kind === "INVITE" ? "Invitation to " + request.team.name : request.user.name + " applied to " + request.team.name}</strong><small>{request.kind === "INVITE" ? request.user.email : request.user.skills.join(" / ")}</small>{request.status === "CLOSED" && <small>This request is no longer actionable.</small>}</div><span className="pill">{request.status}</span>
        {request.status === "PENDING" && request.kind === "APPLICATION" && request.team.ownerId === userId && <><button className="button primary small" disabled={busy} onClick={() => setApproving(request)}>Approve</button><button className="button secondary small" disabled={busy} onClick={() => resolve("/applications/" + request.id + "/reject", "Application declined.")}>Decline</button></>}
        {request.status === "PENDING" && request.kind === "APPLICATION" && request.userId === userId && <button className="button secondary small" disabled={busy} onClick={() => resolve("/applications/" + request.id + "/withdraw", "Application withdrawn.")}>Withdraw application</button>}
        {request.status === "PENDING" && request.kind === "INVITE" && request.userId === userId && <><button className="button primary small" disabled={busy} onClick={() => resolve("/invitations/" + request.id + "/accept", "You joined the team.")}>Accept invitation</button><button className="button secondary small" disabled={busy} onClick={() => resolve("/invitations/" + request.id + "/decline", "Invitation declined.")}>Decline invitation</button></>}
      </div>)}
      {approving && <div className="approval-confirm" role="alertdialog" aria-labelledby="approve-title"><h3 id="approve-title">Approve {approving.user.name}?</h3><p>This adds the student to {approving.team.name}. Capacity is checked again when you confirm. Other pending requests close if the team becomes full.</p><div className="form-actions"><button className="button secondary" onClick={() => setApproving(null)} disabled={busy}>Cancel</button><button className="button primary" disabled={busy} onClick={() => resolve("/applications/" + approving.id + "/approve", "Student added to the team.")}>Confirm approval</button></div></div>}
    </section>
    <section className="panel"><div className="section-heading"><h2>Activity</h2><button className="button secondary" disabled={busy || !notices.some(n => !n.readAt)} onClick={() => resolve("/notifications/read", "Activity marked as read.")}>Mark all as read</button></div>{!notices.length && <p className="muted">You are all caught up.</p>}{notices.map(notice => <div className={"notice-row " + (notice.readAt ? "" : "unread")} key={notice.id}>{!notice.readAt && <span className="notice-dot" aria-label="Unread"/>}<p>{notice.message}</p><time>{new Date(notice.createdAt).toLocaleString("en-GB")}</time></div>)}</section>
  </>;
}
