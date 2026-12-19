"use client";

import { useEffect, useState } from "react";
import TeamWorkspace from "./TeamWorkspace";

type Profile = { id: string; email: string; name: string; skills: string[]; availability: number[] };
type Team = { id: string; name: string; description: string; ownerId: string; capacity: number; openSpots: number; members: Profile[]; requiredSkills: string[] };
type Candidate = { candidate: Profile; score: number; commonHours: number; addedSkills: string[]; reasons: string[]; candidateMissingSkills: string[]; missingSkills: string[] };
type Api = (path: string, method?: string, body?: unknown) => Promise<any>;

export default function MyTeam({ team, user, api, perform, refresh, toast, busy, compare, requests }: {
  team: Team; user: Profile; api: Api; perform: (fn: () => Promise<void>) => Promise<void>; refresh: () => Promise<void>;
  toast: (message: string) => void; busy: boolean; compare: () => void; requests: () => void;
}) {
  const [confirm, setConfirm] = useState<"leave" | "delete" | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [candidateError, setCandidateError] = useState("");
  const [loading, setLoading] = useState(false);
  const [candidatePage, setCandidatePage] = useState(0);
  const owner = team.ownerId === user.id;
  const sharedHours = user.availability.filter((slot, index) => slot && team.members.every(member => member.availability[index])).length / 2;
  const loadCandidates = async () => {
    if (!owner || !team.openSpots) { setCandidates([]); return; }
    setLoading(true); setCandidateError("");
    try { setCandidates(await api("/teams/" + team.id + "/candidates")); setCandidatePage(0); }
    catch (error) { setCandidateError(error instanceof Error ? error.message : "Cannot load candidates."); }
    finally { setLoading(false); }
  };
  useEffect(() => { void loadCandidates(); }, [team, owner, api]);
  return <div className="my-team-workspace">
    <section className="team-overview panel">
      <div className="team-overview-main"><div className="project-icon color-0">RS</div><div><span className="eyebrow">{owner ? "YOU LEAD THIS TEAM" : "YOUR PROJECT TEAM"}</span><h2>{team.name}</h2><p>{team.description}</p><div className="tags">{team.requiredSkills.map(skill => <span key={skill}>{skill}</span>)}</div></div></div>
      <div className="team-overview-stats"><div><strong>{team.members.length}<small> / {team.capacity}</small></strong><span>Members on board</span><div className="capacity-track"><i style={{ width: team.members.length / team.capacity * 100 + "%" }}/></div></div><div><strong>{team.openSpots}</strong><span>{team.openSpots ? "Open positions" : "Team is full"}</span></div><div><strong>{sharedHours}<small>h</small></strong><span>Shared weekly availability</span></div></div>
    </section>
    <section className="panel team-roster"><h2>The people behind it</h2>{team.members.map((member, index) => <div className="member-row team-member" key={member.id}><span className={"avatar av-" + index % 3}>{member.name.split(" ").map(p => p[0]).slice(0, 2).join("")}</span><div><strong>{member.name}{member.id === user.id ? " (you)" : ""}</strong><small>{member.email}</small><div className="tags">{member.skills.length ? member.skills.map(skill => <span key={skill}>{skill}</span>) : <span>Skills not set yet</span>}</div></div><span className="pill">{member.id === team.ownerId ? "TEAM LEAD" : "MEMBER"}</span></div>)}
      {team.openSpots > 0 && <div className="open-seat">{team.openSpots} {team.openSpots === 1 ? "seat" : "seats"} for new perspectives.</div>}
    </section>
    <aside className="team-tools">
      <section className="panel"><h2>Team actions</h2><button className="button secondary wide" onClick={compare}>Compare schedules</button>{owner && <><button className="button secondary wide" onClick={requests}>Review requests</button>
        <form className="team-invite-form" onSubmit={event => { event.preventDefault(); const email = new FormData(event.currentTarget).get("email"); void perform(async () => { await api("/teams/" + team.id + "/invite", "POST", { email }); await refresh(); await loadCandidates(); toast("Invitation sent inside RosterSync."); }); }}><label>Invite a student<input name="email" type="email" required placeholder="student@stud.ubbcluj.ro"/></label><button className="button primary wide" disabled={busy || !team.openSpots}>Send invitation</button><p className="muted">Team invitations appear in the student's account. Email copies are delivered when the mail service is configured.</p></form>
        <button className="button secondary wide" disabled={busy} onClick={() => perform(async () => { const result = await api("/teams/" + team.id + "/roster"); const link = document.createElement("a"); const url = URL.createObjectURL(new Blob([result.csv], { type: "text/csv" })); link.href = url; link.download = result.filename; link.click(); URL.revokeObjectURL(url); })}>Export roster CSV</button></>}
      </section>

    </aside>
    <TeamWorkspace membership={<section className="panel team-manage"><h2>Your membership</h2><p>{team.members.length === 1 ? "You are the only member. You can delete this team." : owner ? "If you leave, another member automatically becomes the team lead." : "Leave to join or create another team."}</p>
        <button className="button danger wide" disabled={busy} onClick={() => setConfirm(team.members.length === 1 ? "delete" : "leave")}>{team.members.length === 1 ? "Delete team" : "Leave team"}</button>
        {confirm && <div className="team-confirm" role="alertdialog" aria-labelledby="membership-title"><h3 id="membership-title">{confirm === "delete" ? "Delete this team?" : "Leave this team?"}</h3><p>{confirm === "delete" ? "This removes the team and its applications permanently." : "Your membership ends. You can apply again later."}</p><div className="team-confirm-actions"><button className="button secondary" onClick={() => setConfirm(null)} disabled={busy}>Cancel</button><button className="button danger-solid" disabled={busy} onClick={() => perform(async () => { await api("/teams/" + team.id + (confirm === "leave" ? "/leave" : ""), confirm === "leave" ? "POST" : "DELETE", confirm === "leave" ? {} : undefined); setConfirm(null); await refresh(); toast(confirm === "leave" ? "You left the team." : "Team deleted."); })}>{confirm === "delete" ? "Confirm delete" : "Confirm leave"}</button></div></div>}
      </section>} key={team.id} team={team} userId={user.id} api={api} perform={perform} busy={busy}/>
    {owner && <section className="panel candidate-panel"><div className="section-heading"><div><h2>Recommended candidates</h2><p>Available students ranked for this team, using the same transparent formula.</p></div><button className="button secondary" disabled={loading} onClick={() => { setCandidatePage(0); void loadCandidates(); }}>Refresh candidates</button></div>
      {candidateError && <p role="alert">{candidateError}</p>}{loading && <p>Loading recommendations...</p>}{!loading && !candidates.length && <p>{team.openSpots ? "No available candidates without a pending request." : "Your team is full. Recommendations return when a position opens."}</p>}
      <div className="candidate-grid">{candidates.slice(candidatePage * 6, candidatePage * 6 + 6).map(item => <article className="candidate-card" key={item.candidate.id}><div className="section-heading"><h3>{item.candidate.name}</h3><strong>{item.score}%</strong></div><div className="tags">{item.candidate.skills.map(skill => <span key={skill}>{skill}</span>)}</div><p>{item.commonHours} shared hours per week</p><p>{item.addedSkills.length ? "Adds: " + item.addedSkills.join(", ") : "No new required skills"}</p><details><summary>Why this match?</summary><ul>{item.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul><div className="skill-explanation"><strong>Not listed by this candidate</strong><p>{item.candidateMissingSkills?.length ? item.candidateMissingSkills.join(", ") : "This candidate lists every required skill."}</p></div><div className="skill-explanation"><strong>Still missing from the team</strong><p>{item.missingSkills?.length ? item.missingSkills.join(", ") : "Together, all required skills are covered."}</p></div></details><button className="button primary" disabled={busy} onClick={() => perform(async () => { await api("/teams/" + team.id + "/invite", "POST", { email: item.candidate.email }); await refresh(); await loadCandidates(); toast("Invitation sent inside RosterSync."); })}>Invite candidate</button></article>)}</div>
      {candidates.length > 6 && <div className="pagination"><button className="button secondary" disabled={!candidatePage} onClick={() => setCandidatePage(p => p - 1)}>Previous</button><span>Page {candidatePage + 1} of {Math.ceil(candidates.length / 6)}</span><button className="button secondary" disabled={(candidatePage + 1) * 6 >= candidates.length} onClick={() => setCandidatePage(p => p + 1)}>Next</button></div>}
    </section>}
  </div>;
}
