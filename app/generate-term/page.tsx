"use client";

import { useEffect, useState } from "react";
import WorkspaceShell from "../components/WorkspaceShell";

const API = process.env.NEXT_PUBLIC_API_URL || "";
export default function GenerateTermPage() {
  const [schemes, setSchemes] = useState<any[]>([]);
  const [schemeId, setSchemeId] = useState("");
  const [classSize, setClassSize] = useState("40");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState("");
  useEffect(() => { const load = async () => { try { const token = localStorage.getItem("token"); const r = await fetch(`${API}/api/schemes/mine`, { headers: { Authorization: `Bearer ${token}` } }); if (r.ok) setSchemes(await r.json()); else setError("Could not load saved schemes."); } catch { setError("Could not connect to MyToolbox."); } }; load(); }, []);
  const selected = schemes.find(s => s.id === schemeId);
  const generate = async () => { if (!schemeId) return; setBusy(true); setError(""); setResult(null); try { const token = localStorage.getItem("token"); const r = await fetch(`${API}/api/lessons/generate-from-scheme`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ schemeId, classSize: Number(classSize) || 40 }) }); const d = await r.json(); if (!r.ok) throw new Error(d.error || "Batch generation failed"); setResult(d); } catch (e: any) { setError(e.message || "Batch generation failed"); } finally { setBusy(false); } };
  return <WorkspaceShell active="/generate-term"><main className="mx-auto max-w-5xl space-y-5 p-4">
    <div><p className="text-sm font-semibold uppercase tracking-wide text-green-800">Curriculum Engine 2.0</p><h1 className="text-2xl font-bold">Generate term lesson plans</h1><p className="mt-1 text-gray-600">Create individual lesson plans from the topics in a saved Scheme of Work. Each lesson still passes through the normal syllabus check and account limits.</p></div>
    <section className="space-y-3 rounded-xl border bg-white p-4">
      <label className="block text-sm font-semibold">Choose a saved Scheme of Work</label>
      <select className="w-full rounded-lg border p-3" value={schemeId} onChange={e => { setSchemeId(e.target.value); setResult(null); }}><option value="">Select scheme</option>{schemes.map(s => <option key={s.id} value={s.id}>{s.subject} — {s.grade} — {s.term} ({s.curriculum?.toUpperCase() || "CBC"})</option>)}</select>
      <label className="block text-sm font-semibold">Class size</label><input className="w-full rounded-lg border p-3" type="number" min="1" max="200" value={classSize} onChange={e => setClassSize(e.target.value)} />
      {selected && <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">This batch will process up to 20 instructional weeks from <b>{selected.subject}</b>, {selected.grade}, {selected.term}. Assessment and revision weeks are skipped. CBC lessons without a matched official syllabus row will be stopped, not passed off as verified.</div>}
      <button disabled={!schemeId || busy} onClick={generate} className="rounded-lg bg-green-800 px-5 py-3 font-semibold text-white disabled:opacity-50">{busy ? "Generating lessons…" : "Generate lesson plans from scheme"}</button>
      {error && <p className="text-sm text-red-700">{error}</p>}
    </section>
    {result && <section className="space-y-3 rounded-xl border bg-white p-4"><h2 className="text-lg font-bold">Batch results</h2><p>{result.generated} of {result.totalRequested} lesson plans generated.</p><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="border-b p-2">Week</th><th className="border-b p-2">Topic</th><th className="border-b p-2">Status</th><th className="border-b p-2">Source</th></tr></thead><tbody>{result.results.map((r:any,i:number)=><tr key={i}><td className="border-b p-2">{r.week}</td><td className="border-b p-2">{r.topic || "—"}</td><td className="border-b p-2">{r.status}{r.reason ? ` — ${r.reason}` : ""}</td><td className="border-b p-2">{r.curriculumSourceStatus || "—"}</td></tr>)}</tbody></table></div><p className="text-sm text-gray-600">Open My Lessons to review each generated plan and edit it before printing.</p></section>}
  </main></WorkspaceShell>;
}
