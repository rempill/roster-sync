"use client";
import { useState } from "react";
export default function FinishGoal({ busy, save }: { busy: boolean; save: (notes: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState("");
  const words = notes.trim() ? notes.trim().split(/\s+/u).length : 0;
  if (!open) return <button className="button primary" disabled={busy} onClick={() => setOpen(true)}>Finish goal</button>;
  return <form className="goal-editor" onSubmit={event => { event.preventDefault(); if (words && words <= 20) void save(notes.trim()); }}><label>What did you complete?<textarea required maxLength={2000} value={notes} onChange={event => setNotes(event.target.value)} rows={2}/></label><small aria-live="polite">{words} / 20 words</small>{words > 20 && <p role="alert">Use at most 20 words.</p>}<div className="form-actions"><button type="button" className="button secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</button><button className="button primary" disabled={busy || !words || words > 20}>Confirm finish</button></div></form>;
}
