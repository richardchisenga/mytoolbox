"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import WorkspaceShell from "../../components/WorkspaceShell";

const API = process.env.NEXT_PUBLIC_API_URL || "";

export default function AdminEmailPage() {
  const [summary, setSummary] = useState<any>(null);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [progress, setProgress] = useState({ processed: 0, sent: 0, failed: 0, total: 0 });
  const token = () => typeof window !== "undefined" ? localStorage.getItem("token") || "" : "";

  async function api(path: string, options: RequestInit = {}) {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}`, ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  }

  async function loadSummary() {
    setLoading(true); setError("");
    try {
      const me = await api("/api/auth/me");
      if (me.role !== "ADMIN") throw new Error("Administrator access required.");
      setSummary(await api("/api/admin/email/summary"));
    } catch (e: any) { setError(e.message || "Could not load email settings."); }
    finally { setLoading(false); }
  }

  useEffect(() => { loadSummary(); }, []);

  async function sendBroadcast() {
    if (!subject.trim() || subject.trim().length < 3 || !message.trim() || message.trim().length < 5) {
      setError("Enter a subject (at least 3 characters) and message (at least 5 characters)."); return;
    }
    if (!window.confirm(`Send this announcement to up to ${summary?.eligibleRecipients || 0} subscribed MyToolbox users? Each recipient receives a separate email.`)) return;
    setSending(true); setError(""); setNotice("");
    let offset = 0, sent = 0, failed = 0, processed = 0;
    const total = Number(summary?.eligibleRecipients || 0);
    setProgress({ processed: 0, sent: 0, failed: 0, total });
    try {
      let complete = total === 0;
      while (!complete) {
        const batch = await api("/api/admin/email/broadcast", {
          method: "POST",
          body: JSON.stringify({ subject: subject.trim(), message: message.trim(), offset, limit: 10 })
        });
        sent += Number(batch.sent || 0);
        failed += Number(batch.failed || 0);
        processed += Number(batch.processed || 0);
        offset = Number(batch.nextOffset ?? offset + Number(batch.processed || 0));
        complete = Boolean(batch.complete);
        setProgress({ processed, sent, failed, total: Number(batch.requested ?? total) });
        if (batch.fatal) throw new Error((batch.errors || []).join("; ") || "The mail server stopped sending. Check SMTP settings.");
        if (batch.processed === 0 && !complete) throw new Error("The server returned an empty batch before completing the broadcast.");
      }
      setNotice(`Broadcast finished. Sent: ${sent}. Failed: ${failed}. Processed: ${processed}.`);
      setSubject(""); setMessage("");
      await loadSummary();
    } catch (e: any) {
      setError(e.message || "The broadcast could not be completed.");
      setNotice(`Progress before stopping — sent: ${sent}, failed: ${failed}, processed: ${processed}.`);
    } finally { setSending(false); }
  }

  return <WorkspaceShell active="/admin">
    <main className="min-h-screen bg-gray-50 p-4 sm:p-6">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link href="/admin" className="text-sm font-semibold text-primary hover:underline">← Back to Admin Dashboard</Link>
            <h1 className="mt-3 text-2xl font-bold text-gray-900">Email Users</h1>
            <p className="mt-1 text-sm text-gray-600">Send service announcements to subscribed MyToolbox accounts.</p>
          </div>
          <button onClick={loadSummary} disabled={loading || sending} className="rounded-lg border bg-white px-4 py-2 text-sm font-semibold disabled:opacity-50">Refresh counts</button>
        </div>
        {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
        {notice && <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">{notice}</div>}
        {loading ? <div className="rounded-xl bg-white p-6 shadow-sm">Loading email settings…</div> : <>
          <section className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border bg-white p-5 shadow-sm"><p className="text-sm text-gray-500">Total accounts</p><p className="mt-1 text-2xl font-bold">{summary?.totalUsers ?? 0}</p></div>
            <div className="rounded-xl border bg-white p-5 shadow-sm"><p className="text-sm text-gray-500">Eligible recipients</p><p className="mt-1 text-2xl font-bold text-primary">{summary?.eligibleRecipients ?? 0}</p></div>
            <div className="rounded-xl border bg-white p-5 shadow-sm"><p className="text-sm text-gray-500">Unsubscribed</p><p className="mt-1 text-2xl font-bold">{summary?.unsubscribed ?? 0}</p></div>
          </section>
          <section className="rounded-xl border bg-white p-5 shadow-sm sm:p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-gray-900">Compose announcement</h2>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${summary?.configured ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}`}>{summary?.configured ? "Gmail SMTP configured" : "SMTP not configured"}</span>
            </div>
            {!summary?.configured && <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Add SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM, FRONTEND_URL and EMAIL_UNSUBSCRIBE_SECRET to the backend Render service before sending.</p>}
            <label className="mb-2 block text-sm font-semibold text-gray-700">Email subject</label>
            <input value={subject} onChange={e => setSubject(e.target.value)} maxLength={180} placeholder="e.g. New MyToolbox features available" className="mb-4 w-full rounded-lg border border-gray-300 p-3 outline-none focus:border-primary" />
            <label className="mb-2 block text-sm font-semibold text-gray-700">Message</label>
            <textarea value={message} onChange={e => setMessage(e.target.value)} maxLength={12000} rows={7} placeholder="Write your announcement. New lines are preserved in the email." className="w-full rounded-lg border border-gray-300 p-3 outline-none focus:border-primary" />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-gray-500"><span>Maximum 12,000 characters. Unsubscribed users are excluded.</span><span>{message.length}/12000</span></div>
            <button onClick={sendBroadcast} disabled={sending || !summary?.configured || !(summary?.eligibleRecipients > 0)} className="mt-5 rounded-lg bg-primary px-5 py-3 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{sending ? "Sending…" : "Send announcement"}</button>
          </section>
          {(sending || progress.processed > 0) && <section className="rounded-xl border bg-white p-5 shadow-sm">
            <div className="mb-2 flex justify-between text-sm"><b>Sending progress</b><span>{progress.processed} / {progress.total} processed</span></div>
            <div className="h-3 overflow-hidden rounded-full bg-gray-100"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progress.total ? Math.min(100, progress.processed / progress.total * 100) : 0}%` }} /></div>
            <p className="mt-3 text-sm text-gray-600">Sent: {progress.sent} · Failed: {progress.failed}</p>
          </section>}
          <p className="text-xs leading-5 text-gray-500">Each announcement is sent individually in batches of up to 10. Every message contains an unsubscribe link. Gmail has sending limits, so use this for occasional service updates rather than large marketing campaigns.</p>
        </>}
      </div>
    </main>
  </WorkspaceShell>;
}
