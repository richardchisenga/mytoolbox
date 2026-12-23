"use client";

import { useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "";

export default function UnsubscribeForm({ token }: { token: string }) {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);

  async function unsubscribe() {
    if (!token) { setMessage("This unsubscribe link is invalid or incomplete."); return; }
    setLoading(true);
    setMessage("");
    try {
      const response = await fetch(`${API}/api/email/unsubscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || "Could not update email preferences.");
      setMessage(data?.message || "You have been unsubscribed.");
      setDone(true);
    } catch (error: any) {
      setMessage(error.message || "Could not process your request.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-gray-50 flex items-center justify-center p-5">
      <section className="bg-white max-w-lg w-full rounded-xl shadow-sm border p-8 text-center">
        <h1 className="text-2xl font-bold text-primary">MyToolbox Email Preferences</h1>
        {!message && <p className="text-gray-600 my-5">Confirm that you no longer want to receive MyToolbox announcement emails. This will not affect important account or security messages.</p>}
        {message && <p className={`my-5 text-sm ${done ? "text-green-700" : "text-red-700"}`}>{message}</p>}
        {!done && <button onClick={unsubscribe} disabled={loading || !token} className="bg-primary text-white rounded-lg px-6 py-3 font-semibold disabled:opacity-50">{loading ? "Updating..." : "Unsubscribe from email updates"}</button>}
        {done && <p className="text-sm text-gray-500">You can close this page now.</p>}
      </section>
    </main>
  );
}
