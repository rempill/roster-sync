"use client";

import FinishGoal from "./FinishGoal";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";

type Member = { id: string; name: string };
type Goal = { id: string; title: string; assigneeId: string | null; completed: boolean; completionNotes?: string | null; completedByName?: string | null; completedAt?: string | null };
type Message = { id: string; body: string; createdAt: string; author: Member };
type Workspace = { projectStatus: string; goals: Goal[]; messages: Message[]; hasMore: boolean };
type Api = (path: string, method?: string, body?: unknown) => Promise<any>;
const statuses = { NOT_STARTED: "Not started", IN_PROGRESS: "In progress", FINISHED: "Finished" };

function GoalEditor({ goal, members, busy, save, cancel }: { goal?: Goal; members: Member[]; busy: boolean; save: (value: Omit<Goal, "id">) => void; cancel?: () => void }) {
  const [title, setTitle] = useState(goal?.title || "");
  const [assigneeId, setAssignee] = useState(goal?.assigneeId || "");
  const [completed, setCompleted] = useState(goal?.completed || false);
  return <form className="goal-editor" onSubmit={event => { event.preventDefault(); save({ title: title.trim(), assigneeId: members.some(member => member.id === assigneeId) ? assigneeId : null, completed }); }}>
    <label>{goal ? "Edit goal title" : "New goal title"}<input required maxLength={200} value={title} onChange={event => setTitle(event.target.value)} placeholder="What should the team achieve?"/></label>
    <label>Assign to<select aria-label="Assign to" value={assigneeId} onChange={event => setAssignee(event.target.value)}><option value="">Unassigned</option>{members.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}</select></label>
    {goal && <label className="goal-completion"><input type="checkbox" checked={completed} onChange={event => setCompleted(event.target.checked)}/>Completed</label>}
    <div className="form-actions"><button className="button primary" disabled={busy || !title.trim()}>{goal ? "Save goal" : "Add goal"}</button>{cancel && <button type="button" className="button secondary" onClick={cancel}>Cancel</button>}</div>
  </form>;
}

export default function TeamWorkspace({ team, userId, api, perform, busy, membership }: { membership: ReactNode; team: { id: string; ownerId: string; members: Member[] }; userId: string; api: Api; perform: (fn: () => Promise<void>) => Promise<void>; busy: boolean }) {
  const [data, setData] = useState<Workspace | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [newGoalKey, setNewGoalKey] = useState(0);
  const [historyEnd, setHistoryEnd] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const chat = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const requestId = useRef(0);
  const owner = team.ownerId === userId;
  const path = "/teams/" + team.id;
  const load = useCallback(async () => {
    const request = ++requestId.current;
    try {
      const next: Workspace = await api(path + "/workspace");
      if (request !== requestId.current) return;
      setData(previous => {
        if (!previous) return next;
        const messages = new Map(previous.messages.map(item => [item.id, item]));
        for (const item of next.messages) messages.set(item.id, item);
        return { ...next, messages: [...messages.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)) };
      });
      setError("");
    } catch (reason) { if (request === requestId.current) { setError(reason instanceof Error ? reason.message : "Cannot load workspace."); setData(null); } }
  }, [api, path]);
  useEffect(() => {
    void load();
    const updated = (event: Event) => { if ((event as CustomEvent).detail.teamId === team.id) void load(); };
    const focus = () => { void load(); };
    window.addEventListener("workspace.updated", updated);
    window.addEventListener("focus", focus);
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 15000);
    return () => { ++requestId.current; window.clearInterval(timer); window.removeEventListener("workspace.updated", updated); window.removeEventListener("focus", focus); };
  }, [load, team.id, team.ownerId, team.members.length]);
  useEffect(() => {
    if (stickToBottom.current && chat.current) chat.current.scrollTop = chat.current.scrollHeight;
  }, [data?.messages]);
  async function mutate(endpoint: string, method: string, body?: unknown) {
    await api(path + endpoint, method, body);
    await load();
  }
  if (!data) return <section className="panel project-workspace"><h2>Project workspace</h2>{error ? <><p role="alert">{error}</p><button className="button secondary" onClick={() => { void load(); }}>Retry workspace</button></> : <p>Loading workspace...</p>}</section>;
  const orderedGoals = [...data.goals].sort((a, b) => Number(a.completed) - Number(b.completed) || (a.completed ? (b.completedAt ? Date.parse(b.completedAt) : 0) - (a.completedAt ? Date.parse(a.completedAt) : 0) : 0));
  const done = data.goals.filter(goal => goal.completed).length;
  return <div className="project-workspace">
    <div className="project-settings"><section className="panel project-status"><h2>Project status</h2>{owner ? <label>Project state<select aria-label="Project state" value={data.projectStatus} disabled={busy} onChange={event => { const status = event.target.value; void perform(() => mutate("/project-status", "PUT", { status })); }}>{Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label> : <p className="pill" aria-label="Project state">{statuses[data.projectStatus as keyof typeof statuses]}</p>}<p className="muted">The team lead manages project status and goals.</p></section>{membership}</div>
    <section className="panel project-goals"><div className="section-heading"><h2>Team goals</h2><span>{done} / {data.goals.length} completed</span></div>
      {owner && <GoalEditor key={newGoalKey} members={team.members} busy={busy} save={value => { void perform(async () => { await mutate("/goals", "POST", value); setNewGoalKey(key => key + 1); }); }}/>}
      {!data.goals.length && <p>No goals yet.{owner ? " Add the first milestone below." : " Your team lead can add milestones here."}</p>}
      <div className="goal-list">{orderedGoals.map(goal => <article className="goal-item" key={goal.id} aria-label={"Goal: " + goal.title}>{editing === goal.id && owner ? <GoalEditor goal={goal} members={team.members} busy={busy} cancel={() => setEditing(null)} save={value => { void perform(async () => { await mutate("/goals/" + goal.id, "PUT", value); setEditing(null); }); }}/> : <><div className="goal-summary"><input type="checkbox" aria-label={"Complete goal: " + goal.title} checked={goal.completed} disabled={!owner || busy} onChange={event => { const completed = event.target.checked;
        ++requestId.current;
        setData(current => current ? { ...current, goals: current.goals.map(item => item.id === goal.id ? { ...item, completed, completedAt: completed ? item.completedAt || new Date().toISOString() : null } : item) } : current);
        void perform(async () => {
          try { await mutate("/goals/" + goal.id, "PUT", { title: goal.title, assigneeId: goal.assigneeId, completed }); }
          catch (reason) { await load(); throw reason; }
        }); }}/><div><strong className={goal.completed ? "goal-done" : ""}>{goal.title}</strong><small>{team.members.find(member => member.id === goal.assigneeId)?.name || "Unassigned"}</small></div></div>{goal.completed && goal.completionNotes && <div className="skill-explanation"><small>Completed by {goal.completedByName}</small><p>{goal.completionNotes}</p></div>}{!goal.completed && goal.assigneeId === userId && <FinishGoal busy={busy} save={notes => perform(() => mutate("/goals/" + goal.id + "/finish", "POST", { notes }))}/>}{owner && <div className="goal-actions"><button className="button secondary" disabled={busy} onClick={() => setEditing(goal.id)}>Edit goal</button><button className="button danger" disabled={busy} onClick={() => { void perform(() => mutate("/goals/" + goal.id, "DELETE")); }}>Delete goal</button></div>}</>}</article>)}</div>
    </section>
    <section className="panel team-chat"><h2>Team chat</h2><p className="muted">Only current team members can read and send messages.</p>
      {!historyEnd && data.hasMore && <button className="button secondary" disabled={loadingOlder} onClick={async () => {
        setLoadingOlder(true);
        try {
          const before = data.messages[0].id;
          const older: Workspace = await api(path + "/workspace?before=" + encodeURIComponent(before));
          stickToBottom.current = false;
          setData(previous => previous ? { ...previous, messages: [...new Map([...older.messages, ...previous.messages].map(item => [item.id, item])).values()] } : previous);
          setHistoryEnd(!older.hasMore);
        } catch (reason) { setError(reason instanceof Error ? reason.message : "Cannot load older messages."); }
        finally { setLoadingOlder(false); }
      }}>Load older messages</button>}
      <div className="chat-messages" ref={chat} role="log" aria-label="Team messages" aria-live="polite" onScroll={() => { const box = chat.current; if (box) stickToBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 60; }}>
        {!data.messages.length && <p>No messages yet. Start the conversation.</p>}{data.messages.map(item => <article className={"chat-message" + (item.author.id === userId ? " own-message" : "")} key={item.id}><header><strong>{item.author.name}{item.author.id === userId ? " (you)" : ""}</strong><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></header><p>{item.body}</p></article>)}
      </div>
      {error && <p role="alert">{error}</p>}
      <form className="chat-compose" onSubmit={event => { event.preventDefault(); const text = message.trim(); if (busy || !text) return; void perform(async () => { await mutate("/messages", "POST", { body: text }); setMessage(""); stickToBottom.current = true; if (chat.current) chat.current.scrollTop = chat.current.scrollHeight; }); }}><label>Message your team<textarea disabled={busy} value={message} onKeyDown={event => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
          event.preventDefault();
          if (!busy && message.trim()) event.currentTarget.form?.requestSubmit();
        }
      }} onChange={event => setMessage(event.target.value)} required maxLength={2000} rows={3} placeholder="Share an update or ask a question"/></label><div className="section-heading"><button className="button primary" disabled={busy || !message.trim()}>Send message</button></div></form>
    </section>
  </div>;
}
