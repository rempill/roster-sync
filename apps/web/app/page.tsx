"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { usePathname, useRouter } from "next/navigation";
import MyTeam from "./components/MyTeam";
import Requests from "./components/Requests";
import DeleteAccount from "./components/DeleteAccount";
import AccountEmail from "./components/AccountEmail";
import EmailVerification from "./components/EmailVerification";

type Profile = { id: string; email: string; emailVerified?: boolean; name: string; skills: string[]; ambition: number; availability: number[] };
type Team = { id: string; name: string; description: string; requiredSkills: string[]; capacity: number; ownerId: string; members: Profile[]; openSpots: number };
type Rank = { teamId: string; score: number; commonHours: number; commonSlots: number[]; components: { schedule: number; skills: number; ambition: number }; addedSkills: string[]; missingSkills: string[]; candidateMissingSkills: string[]; reasons: string[]; longestWindowHours: number };
type Request = { id: string; userId: string; kind: string; status: string; user: Profile; team: Team };
type Notice = { id: string; message: string; createdAt: string; readAt: string | null };
type Tab = "Discover" | "My team" | "Schedule" | "Requests" | "Profile";
const tabPaths: Record<Tab, string> = { Discover: "/discover", "My team": "/my-team", Schedule: "/schedule", Requests: "/requests", Profile: "/profile" };
const API = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(/\/$/, "");
const initials = (name: string) => name.split(" ").map(p => p[0]).slice(0, 2).join("");
const days = ["Mon", "Tue", "Wed", "Thu", "Fri"];
function monday() {
  const now = new Date();
  now.setDate(now.getDate() - (now.getDay() + 6) % 7);
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
}

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const paths: Record<string, React.ReactNode> = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></>,
    people: <><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 4v2"/></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4M17 3v4M3 11h18M8 15h2M14 15h2"/></>,
    inbox: <><path d="M4 4h16l2 13v3H2v-3L4 4Z"/><path d="M2 15h6l2 3h4l2-3h6"/></>,
    user: <><circle cx="12" cy="8" r="4"/><path d="M4 22v-2a8 8 0 0 1 16 0v2"/></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6"/></>,
    spark: <><path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    plus: <path d="M12 5v14M5 12h14"/>,
    logout: <><path d="M9 4H4v16h5M14 8l4 4-4 4M8 12h13"/></>,
    check: <path d="m5 12 4 4L19 6"/>,
    search: <><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></>,
    upload: <><path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name] || paths.grid}</svg>;
}

export default function Home() {
  const [token, setToken] = useState("");
  const activeToken = useRef(token);
  activeToken.current = token;
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<Profile | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [ranks, setRanks] = useState<Rank[]>([]);
  const [requests, setRequests] = useState<Request[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const router = useRouter();
  const pathname = usePathname();
  const tab: Tab = (Object.keys(tabPaths) as Tab[]).find(name => tabPaths[name] === pathname) || "Discover";
  const setTab = (name: Tab) => router.push(tabPaths[name]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const [live, setLive] = useState(false);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [week, setWeek] = useState(monday);
  const [calendar, setCalendar] = useState("");
  const [draft, setDraft] = useState<Profile | null>(null);
  const scheduleDrag = useRef<{ pointerId: number; value: number } | null>(null);
  useEffect(() => {
    const stop = () => { scheduleDrag.current = null; };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("blur", stop);
    };
  }, []);
  useEffect(() => { scheduleDrag.current = null; }, [tab]);
  function paintSlot(index: number, value: number) {
    setDraft(current => current ? { ...current, availability: current.availability.map((bit, i) => i === index ? value : bit) } : current);
  }

  const [compare, setCompare] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [recommendationsOnly, setRecommendationsOnly] = useState(false);
  const [minimumHours, setMinimumHours] = useState(0);
  const [authHelp, setAuthHelp] = useState<"forgot" | "reset" | "resend" | null>(null);
  const [verificationEmail, setVerificationEmail] = useState("");
  const [loginEmail, setLoginEmail] = useState("");
  const [authLinkToken, setAuthLinkToken] = useState("");
  const [fullWeek, setFullWeek] = useState(false);

  useEffect(() => {
    setToken(sessionStorage.getItem("rostersync-token") || "");
    setVerificationEmail(sessionStorage.getItem("rostersync-verification-email") || "");
    setReady(true);
    const fragment = new URLSearchParams(location.hash.slice(1));
    if (fragment.get("reset")) { setAuthLinkToken(fragment.get("reset")!); setAuthHelp("reset"); history.replaceState(null, "", location.pathname); }
    if (fragment.get("verify")) {
      const token = fragment.get("verify")!;
      history.replaceState(null, "", location.pathname);
      fetch(API + "/auth/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) })
        .then(async response => { const result = await response.json(); if (!response.ok) throw new Error(result.message); setToast(result.message); setVerificationEmail(""); sessionStorage.removeItem("rostersync-verification-email"); })
        .catch(error => setError(error.message));
    }
  }, []);
  const api = useCallback(async (path: string, method = "GET", body?: unknown) => {
    const response = await fetch(API + path, { method, credentials: "include", headers: { "Content-Type": "application/json", ...(token && token !== "cookie" ? { Authorization: "Bearer " + token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Request failed.");
    return data;
  }, [token]);
  const refresh = useCallback(async () => {
    const [profile, list, ranked, pending, feed] = await Promise.all([api("/me"), api("/teams"), api("/teams/rank"), api("/applications"), api("/notifications")]);
    if (activeToken.current !== token) return;
    setUser(profile); setTeams(list); setRanks(ranked); setRequests(pending); setNotices(feed);
    setDraft(current => current || profile);
  }, [api, token]);
  useEffect(() => {
    if (!token) return;
    let active = true;
    refresh().catch(e => { if (!active) return; setError(e.message); if (/session|Sign in|Account not found/.test(e.message)) { sessionStorage.removeItem("rostersync-token"); setToken(""); setUser(null); } });
    const socket = io(new URL(API || "/", location.href).origin, { auth: token === "cookie" ? {} : { token }, path: API.startsWith("/") ? API + "/socket.io" : "/socket.io", withCredentials: true, transports: ["websocket", "polling"] });
    socket.on("connect", () => { setLive(true); refresh().catch(error => setError(error.message)); });
    socket.on("disconnect", () => setLive(false));
    socket.on("connect_error", error => { if (!active) return; setLive(false); if (error.message === "Unauthorized") { sessionStorage.removeItem("rostersync-token"); setToken(""); setUser(null); setError("Session expired. Sign in again."); } });
    socket.on("workspace.updated", (event: { teamId: string }) => window.dispatchEvent(new CustomEvent("workspace.updated", { detail: event })));
    socket.on("team.updated", () => { refresh().catch(e => setError(e.message)); });
    socket.on("notification", (notice: Notice) => { setNotices(old => [notice, ...old.filter(n => n.id !== notice.id)].slice(0, 30)); setToast(notice.message); });
    return () => { active = false; socket.removeAllListeners(); socket.disconnect(); };
  }, [token, refresh]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(""), 5000); return () => clearTimeout(timer); }, [toast]);

  async function action(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong."); } finally { setBusy(false); }
  }
  async function signIn(form: FormData) {
    await action(async () => {
      const email = String(form.get("email") || "").trim().toLowerCase();
      const data = await api("/auth/" + authMode, "POST", { email, password: form.get("password"), ...(authMode === "register" ? { name: form.get("name") } : {}) });
      if (data.verificationRequired) { if (data.challenge) sessionStorage.setItem("rostersync-login-challenge", data.challenge); else sessionStorage.removeItem("rostersync-login-challenge"); setVerificationEmail(email); sessionStorage.setItem("rostersync-verification-email", email); setAuthHelp(null); setToast(data.message); return; }
      sessionStorage.setItem("rostersync-token", data.token); setToken(data.token); setUser(data.user); setDraft(data.user);
    });
  }
  const ownTeam = teams.find(team => team.members.some(member => member.id === user?.id));
  const shownDays = fullWeek ? [...days, "Sat", "Sun"] : days;
  const firstSlot = fullWeek ? 0 : 18;
  const visibleRows = fullWeek ? 48 : 18;
  const pending = requests.filter(r => r.status === "PENDING");
  const rankedIds = ranks.map(rank => rank.teamId);
  const visibleTeams = [...teams].sort((a, b) => {
    const aIndex = rankedIds.indexOf(a.id), bIndex = rankedIds.indexOf(b.id);
    return (aIndex < 0 ? 999 : aIndex) - (bIndex < 0 ? 999 : bIndex);
  }).filter(team => [team.name, team.description, ...team.requiredSkills].join(" ").toLowerCase().includes(search.toLowerCase()))
    .filter(team => !recommendationsOnly || ranks.filter(rank => rank.commonHours >= minimumHours).slice(0, 3).some(rank => rank.teamId === team.id))
    .filter(team => minimumHours === 0 || (ranks.find(rank => rank.teamId === team.id)?.commonHours ?? -1) >= minimumHours);
  const selectedTeam = teams.find(t => t.id === compare);
  const sharedSlots = draft?.availability.map((bit, i) => bit && (selectedTeam ? selectedTeam.members.every(member => member.availability[i]) : true)) || [];

  function teamCard(team: Team, index: number) {
    const rank = ranks.find(r => r.teamId === team.id);
    const applied = requests.some(r => r.team.id === team.id && r.userId === user?.id && ["PENDING", "APPROVED"].includes(r.status));
    const mine = team.members.some(member => member.id === user?.id);
    return <article className="team-card" key={team.id}>
      <div className="card-top"><div className={"project-icon color-" + index % 3}><Icon name={index % 2 ? "people" : "grid"} size={26}/></div>{rank && <span className="match"><Icon name="spark" size={13}/>{rank.score}% match</span>}{mine && <span className="match">Your team</span>}</div>
      <h3>{team.name}</h3><p className="description">{team.description}</p>
      <div className="tags">{team.requiredSkills.map(skill => <span key={skill}>{skill}</span>)}</div>
      <div className="card-detail"><Icon name="clock" size={15}/><span>{rank ? rank.commonHours + "h shared availability" : "Compare your availability"}</span></div>
      {rank && <div className="score-breakdown" aria-label="Compatibility breakdown"><span>Schedule {rank.components.schedule}%</span><span>Skills {rank.components.skills}%</span><span>Ambition {rank.components.ambition}%</span></div>}
      {rank && <details className="match-explanation"><summary>Why this match?</summary><ul>{rank.reasons?.map(reason => <li key={reason}>{reason}</li>)}</ul><div className="skill-explanation" aria-label="Your missing skills"><strong>Missing from your profile</strong><p>{rank.candidateMissingSkills?.length ? rank.candidateMissingSkills.join(", ") : "You have listed every skill required by this team."}</p><small>These are required skills you have not listed. A teammate may already cover them.</small></div><div className="skill-explanation" aria-label="Team missing skills"><strong>Still missing from the team</strong><p>{rank.missingSkills?.length ? rank.missingSkills.join(", ") : "Together, you cover all required skills."}</p><small>Skills nobody in the team, including you, has listed.</small></div></details>}
      <div className="card-footer"><div className="members">{team.members.map((member, i) => <span title={member.name} className={"avatar av-" + i % 3} key={member.id}>{initials(member.name)}</span>)}<small>{team.members.length}/{team.capacity} members</small></div>
        <button className="text-button" disabled={busy || !!ownTeam || applied || team.openSpots === 0} onClick={() => action(async () => { await api("/teams/" + team.id + "/apply", "POST", {}); await refresh(); setToast("Application sent. The team owner will review it."); })}>{mine ? "Joined" : applied ? "Requested" : team.openSpots === 0 ? "Full" : "Apply"}<Icon name="arrow" size={16}/></button>
      </div>
      <button className="compare-link" onClick={() => { setCompare(team.id); setDraft(user); setTab("Schedule"); }}>View schedule overlap</button>
    </article>;
  }

  if (!ready) return <main className="loading">Loading RosterSync...</main>;
  if (!token) return <main className="auth-shell">
    <section className="auth-story"><div className="brand"><span className="brand-mark"><Icon name="people" size={25}/></span>RosterSync<span className="brand-dot">.</span></div><span className="eyebrow">BETTER TOGETHER</span><h1>Your next great<br/>project starts<br/>with your people<span>.</span></h1><p>Shared ambition. Complementary skills. A schedule that actually works. Find your university project team.</p><div className="auth-art"><span className="orbit orbit-one">AM</span><span className="orbit orbit-two">MP</span><span className="orbit orbit-three">VI</span><div className="art-center"><Icon name="spark" size={45}/><span>Find your fit.</span></div></div><small>Built for the students of UBB Cluj.</small></section>
    <section className="auth-form"><div className="auth-box"><span className="pill">UNIVERSITY WORKSPACE</span><h2>{authMode === "login" ? "Good to have you here." : "Make room for possibility."}</h2><p>{authMode === "login" ? "Sign in and find a team you click with." : "Create your student profile to get started."}</p>
      {verificationEmail ? <EmailVerification email={verificationEmail} busy={busy} api={api} perform={action} toast={setToast} verified={result => {
        if (result.token) { sessionStorage.setItem("rostersync-token", result.token); setToken(result.token); setUser(result.user); setDraft(result.user); }
        setLoginEmail(verificationEmail); setVerificationEmail(""); sessionStorage.removeItem("rostersync-verification-email"); setAuthMode("login"); setAuthHelp(null); setError("");
      }} back={() => { setLoginEmail(verificationEmail); setVerificationEmail(""); sessionStorage.removeItem("rostersync-verification-email"); setAuthMode("login"); setAuthHelp(null); setError(""); }}/> : <>
      <form hidden={!!authHelp} onSubmit={e => { e.preventDefault(); void signIn(new FormData(e.currentTarget)); }}>
        {authMode === "register" && <label>Your name<input name="name" autoComplete="name" minLength={2} required placeholder="Alex Morgan"/></label>}
        <label>University email<input name="email" type="email" defaultValue={loginEmail} autoComplete="email" required placeholder="you@stud.ubbcluj.ro"/></label>
        <label>Password<input name="password" type="password" autoComplete={authMode === "login" ? "current-password" : "new-password"} minLength={authMode === "register" && process.env.NEXT_PUBLIC_DEMO_MODE === "false" ? 12 : 8} maxLength={128} required placeholder={authMode === "register" && process.env.NEXT_PUBLIC_DEMO_MODE === "false" ? "At least 12 characters" : "At least 8 characters"}/></label>
        <button className="button primary wide" disabled={busy}>{busy ? "Please wait..." : authMode === "login" ? "Sign in" : "Create account"}<Icon name="arrow" size={18}/></button>
      </form>
      <button className="auth-switch" onClick={() => { setAuthMode(authMode === "login" ? "register" : "login"); setError(""); }}>{authMode === "login" ? "New here? Create an account" : "Already have an account? Sign in"}</button>
      <button className="auth-switch" onClick={() => setAuthHelp(authHelp ? null : "forgot")}>{authHelp ? "Back to sign in" : "Forgot your password?"}</button>
      <button className="auth-switch" onClick={() => setAuthHelp(authHelp === "resend" ? null : "resend")}>Resend verification email</button>
      {authHelp && <form className="auth-help" onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); void action(async () => { const result = await api("/auth/" + authHelp, "POST", authHelp === "reset" ? { token: authLinkToken, password: data.get("newPassword") } : { email: data.get("helpEmail") }); setToast(result.message);
        if (authHelp === "resend") { const email = String(data.get("helpEmail")).trim().toLowerCase(); setVerificationEmail(email); sessionStorage.setItem("rostersync-verification-email", email); }
        setAuthHelp(null); }); }}><h3>{authHelp === "reset" ? "Choose a new password" : authHelp === "resend" ? "Verify your university email" : "Reset your password"}</h3>{authHelp === "reset" ? <label>New password<input name="newPassword" type="password" minLength={12} maxLength={128} required autoComplete="new-password"/></label> : <label>Account email<input name="helpEmail" type="email" required autoComplete="email"/></label>}<button className="button secondary wide" disabled={busy}>{authHelp === "reset" ? "Save new password" : "Send instructions"}</button></form>}
      </>}
      <p className="demo-note">Use your university email. Verified accounts also require a login code.</p>
      {error && <div className="error" role="alert">{error}</div>}
      {toast && <div className="auth-message" role="status">{toast}</div>}
    </div></section>
  </main>;
  if (!user || !draft) return <main className="loading">{error || "Opening your workspace..."}</main>;

  return <div className="app-shell">
    <aside className="sidebar"><div className="brand"><span className="brand-mark"><Icon name="people" size={23}/></span>RosterSync<span className="brand-dot">.</span></div><div className="workspace-label">YOUR WORKSPACE</div><nav aria-label="Main navigation">
      {(["Discover", "My team", "Schedule", "Requests", "Profile"] as Tab[]).map((name, i) => <button key={name} aria-label={name} className={tab === name ? "nav-item active" : "nav-item"} onClick={() => { setTab(name); setError(""); if (name === "Profile" || name === "Schedule") setDraft(user); }}><Icon name={["grid", "people", "calendar", "inbox", "user"][i]}/>{name}{name === "Requests" && pending.length > 0 && <span className="nav-badge">{pending.length}</span>}</button>)}
    </nav><div className="sidebar-bottom"><div className="semester"><span className="semester-dot"/><div><strong>UBB Cluj</strong><small>Student workspace</small></div></div><button className="profile-switch" onClick={() => action(async () => { await api("/auth/logout", "POST", {}); setToken(""); setUser(null); setDraft(null); setTeams([]); setRequests([]); setNotices([]); setRanks([]); sessionStorage.removeItem("rostersync-token"); })}><span className="avatar av-0">{initials(user.name)}</span><span><strong>{user.name}</strong><small>Sign out</small></span><Icon name="logout" size={18}/></button></div></aside>
    <div className="workspace"><header className="topbar"><span>Workspace <span className="breadcrumb">/</span> <strong>{tab}</strong></span><div className="topbar-right"><span className={"live " + (live ? "" : "offline")}><i/>{live ? "Live updates" : "Connecting..."}</span><span className="avatar av-0">{initials(user.name)}</span></div></header>
      <main className="main-content">
      {error && <div className="error" role="alert">{error}<button aria-label="Dismiss error" onClick={() => setError("")}>x</button></div>}
      {tab === "Discover" && <>
        <div className="heading-row"><div><div className="eyebrow">GOOD THINGS START WITH THE RIGHT TEAM</div><h1>Find your people<span>.</span></h1><p>Different skills. Shared ambition. Your next project team is here.</p></div><button className="button primary" onClick={() => setCreating(!creating)} disabled={!!ownTeam}><Icon name="plus" size={18}/>Create a team</button></div>
        <div className="stats"><div><span className="stat-icon"><Icon name="people"/></span><section><strong>{teams.filter(t => t.openSpots > 0).length}<small>teams open</small></strong><p>Find a place to contribute</p></section></div><div><span className="stat-icon"><Icon name="clock"/></span><section><strong>{user.availability.reduce((a, b) => a + b, 0) / 2}<small>hours available</small></strong><p>Your weekly room for ideas</p></section></div><div><span className="stat-icon"><Icon name="spark"/></span><section><strong>{ranks[0]?.score ?? "--"}<small>best match score</small></strong><p>Based on what makes you, you</p></section></div></div>
        <div className="discovery-banner"><div><span className="pill">A LITTLE SCIENCE. A LOT OF POTENTIAL.</span><h2>Great teams are more than a coincidence.</h2><p>We connect your skills, free time and goals to help you find your fit.</p><button onClick={() => { setDraft(user); setTab("Profile"); }}>Fine-tune your profile<Icon name="arrow" size={16}/></button></div><div className="banner-art"><div className="art-tile tile-a"><Icon name="calendar" size={25}/><span>Shared time</span></div><div className="art-tile tile-b"><Icon name="spark" size={25}/><span>Shared goals</span></div><div className="art-tile tile-c"><Icon name="people" size={25}/><span>Your people</span></div></div></div>
        {creating && <form className="panel create-form" onSubmit={e => { e.preventDefault(); const data = new FormData(e.currentTarget); void action(async () => { await api("/teams", "POST", { name: data.get("name"), description: data.get("description"), requiredSkills: String(data.get("skills")).split(",").map(s => s.trim()).filter(Boolean), capacity: Number(data.get("capacity")) }); await refresh(); setCreating(false); setTab("My team"); setToast("Your team is ready."); }); }}><h2>Start something together.</h2><div className="form-grid"><label>Team name<input name="name" required minLength={3} maxLength={80}/></label><label>Team size<input name="capacity" type="number" min={2} max={10} defaultValue={4} required/></label></div><label>What are you building?<textarea name="description" required minLength={5} maxLength={1000}/></label><label>Skills you need, separated by commas<input name="skills" placeholder="React, Python, Figma"/></label><div className="form-actions"><button type="button" className="button secondary" onClick={() => setCreating(false)}>Cancel</button><button className="button primary" disabled={busy}>Create team</button></div></form>}
        <div className="recommendation-tools"><button className={"button " + (recommendationsOnly ? "primary" : "secondary")} onClick={() => { setRecommendationsOnly(value => !value); setSearch(""); }}>{recommendationsOnly ? "Show all teams" : "Find My Team"}</button><label>Minimum shared hours<select aria-label="Minimum shared hours" value={minimumHours} onChange={event => setMinimumHours(Number(event.target.value))}><option value={0}>No minimum</option><option value={2}>At least 2 hours</option><option value={4}>At least 4 hours</option></select></label><p>{recommendationsOnly ? "Your top 3 matches. Expand Why this match? to compare the reasons." : "Choose a time requirement or explore every team."}</p></div>
        <div className="section-heading"><div><h2>A good place to start <span className="count">{visibleTeams.length}</span></h2><p>Teams ranked by your skills, schedule and ambition.</p></div><label className="search"><Icon name="search" size={18}/><input aria-label="Search teams" value={search} onChange={e => { setSearch(e.target.value); setRecommendationsOnly(false); }} placeholder="Find a team or skill"/></label></div>
        <div className="team-grid">{visibleTeams.map(teamCard)}</div>{visibleTeams.length === 0 && <div className="empty">No teams match your search. Try another skill.</div>}
      </>}
      {tab === "My team" && <><div className="heading-row"><div><div className="eyebrow">YOUR PROJECT WORKSPACE</div><h1>Your team<span>.</span></h1><p>Members, shared time and the next step for your project.</p></div></div>{ownTeam ? <MyTeam team={ownTeam} user={user} api={api} perform={action} refresh={refresh} toast={setToast} busy={busy} compare={() => { setCompare(ownTeam.id); setDraft(user); setTab("Schedule"); }} requests={() => setTab("Requests")}/> : <div className="panel empty"><h2>Your team is still out there.</h2><p>Discover a team or create your own.</p><button className="button primary" onClick={() => setTab("Discover")}>Discover teams</button></div>}</>}
      {tab === "Schedule" && <><div className="heading-row"><div><div className="eyebrow">MAKE TIME FOR GOOD IDEAS</div><h1>Find your common ground<span>.</span></h1><p>Each cell is 30 minutes. Click or drag across cells to update your weekly availability.</p></div><button className="button primary" disabled={busy} onClick={() => action(async () => { await api("/me", "PUT", draft); await refresh(); setToast("Availability saved."); })}><Icon name="check" size={18}/>Save availability</button></div>
        <section className="panel"><div className="schedule-toolbar"><label>Compare with a team<select value={compare} onChange={e => setCompare(e.target.value)}><option value="">My availability</option>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label><button className="button secondary" onClick={() => setFullWeek(value => !value)}>{fullWeek ? "Weekday view" : "Full week: all 336 slots"}</button><div className="legend"><span><i className="available"/>Available</span>{selectedTeam && <span><i className="shared"/>Shared time</span>}<span><i/>Busy</span></div></div>
        <div className="schedule-grid" style={{ gridTemplateColumns: "50px repeat(" + shownDays.length + ", minmax(0, 1fr))" }}><span/>{shownDays.map(day => <strong key={day}>{day}</strong>)}{Array.from({ length: visibleRows }, (_, row) => <div className="schedule-row" key={row}><time>{String(Math.floor((firstSlot + row) / 2)).padStart(2, "0")}:{row % 2 ? "30" : "00"}</time>{shownDays.map((day, d) => { const index = d * 48 + firstSlot + row; return <button key={day} aria-label={day + " " + (Math.floor((firstSlot + row) / 2)) + ":" + (row % 2 ? "30" : "00")} aria-pressed={!!draft.availability[index]} className={(draft.availability[index] ? "slot available" : "slot") + (selectedTeam && sharedSlots[index] ? " shared" : "")} onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary || event.pointerType === "touch") return;
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          const value = draft.availability[index] ? 0 : 1;
          scheduleDrag.current = { pointerId: event.pointerId, value };
          paintSlot(index, value);
        }} onPointerEnter={event => {
          const drag = scheduleDrag.current;
          if (!drag || drag.pointerId !== event.pointerId) return;
          if (!(event.buttons & 1)) { scheduleDrag.current = null; return; }
          paintSlot(index, drag.value);
        }} onPointerUp={event => {
          if (event.pointerType === "touch") paintSlot(index, draft.availability[index] ? 0 : 1);
        }} onClick={event => {
          if (event.detail === 0) paintSlot(index, draft.availability[index] ? 0 : 1);
        }}/>; })}</div>)}</div>
        <p className="schedule-caption">{selectedTeam ? sharedSlots.filter(Boolean).length / 2 + " shared hours this week with " + selectedTeam.name : draft.availability.reduce((a, b) => a + b, 0) / 2 + " available hours across your full week"}</p></section>
        <section className="panel"><h2>Bring your calendar along.</h2><p>Import an .ics file. Classes block your default weekday availability, 09:00-18:00. Recurring events are expanded for the selected week.</p><div className="form-grid"><label>Week starting Monday<input type="date" value={week} onChange={e => setWeek(e.target.value)} required/></label><label>Calendar file<input type="file" accept=".ics,text/calendar" onChange={e => { const file = e.target.files?.[0]; if (file) { if (file.size > 1000000) { setError("Calendar must be smaller than 1 MB."); return; } file.text().then(setCalendar).catch(() => setError("Cannot read calendar file.")); } }}/></label></div><button className="button secondary" disabled={busy || !calendar} onClick={() => action(async () => { const result = await api("/calendar/import", "POST", { ics: calendar, weekStart: week, timezone: "Europe/Bucharest" }); setDraft({ ...user, availability: result.availability }); await refresh(); setToast(result.eventsImported + " calendar events imported."); })}><Icon name="upload" size={18}/>Import calendar</button></section>
      </>}
      {tab === "Profile" && <><div className="heading-row"><div><div className="eyebrow">WHAT MAKES YOU, YOU</div><h1>A little about you<span>.</span></h1><p>Better profiles make better matches.</p></div></div><form className="panel profile-form" onSubmit={e => { e.preventDefault(); void action(async () => { const saved = await api("/me", "PUT", { ...draft, skills: draft.skills.map(skill => skill.trim()).filter(Boolean) }); setDraft(saved); await refresh(); setToast("Profile updated. Your matches are refreshed."); }); }}><div className="profile-title"><span className="avatar large av-0">{initials(draft.name)}</span><div><h2>{draft.name}</h2><p>{user.email}</p></div></div><AccountEmail email={user.email} verified={user.emailVerified} busy={busy} resend={() => action(async () => { const result = await api("/auth/resend", "POST", { email: user.email }); setToast(result.message); })}/><label>Your name<input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} required minLength={2} maxLength={80}/></label><label>Your skills, separated by commas<input value={draft.skills.join(",")} onChange={e => setDraft({ ...draft, skills: e.target.value.split(",") })} placeholder="React, TypeScript, Python"/></label><label>Academic ambition: {draft.ambition}/10<input type="range" min={1} max={10} value={draft.ambition} onChange={e => setDraft({ ...draft, ambition: Number(e.target.value) })}/></label><p className="muted">We balance schedule overlap (45%), skill coverage (35%) and shared ambition (20%).</p><button className="button primary" disabled={busy}>Save profile<Icon name="check" size={18}/></button></form><DeleteAccount api={api} perform={action} busy={busy} deleted={() => { sessionStorage.removeItem("rostersync-token"); sessionStorage.removeItem("rostersync-verification-email"); setToken(""); setUser(null); setDraft(null); setAuthMode("login"); setToast("Account deleted."); }}/></>}
      {tab === "Requests" && <Requests userId={user.id} requests={requests} notices={notices} api={api} perform={action} refresh={refresh} toast={setToast} busy={busy}/>}
      <footer className="footer"><span>Built for better together.</span><span>RosterSync / {process.env.NEXT_PUBLIC_DEMO_MODE === "false" ? "Student workspace" : "Demo workspace"}</span></footer>
      </main>
    </div>{toast && <div className="toast" role="status"><Icon name="check" size={18}/>{toast}</div>}
  </div>;
}
