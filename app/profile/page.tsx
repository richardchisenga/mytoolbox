"use client";

import WorkspaceShell from "../components/WorkspaceShell";
import { useEffect, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "";

export default function ProfilePage() {
  const [profile, setProfile] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const load = async () => {
      try {
        const token = localStorage.getItem("token");
        if (!token) throw new Error("Please sign in to view your registration details.");
        const response = await fetch(`${API}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error || "Could not load your profile.");
        setProfile(data);
      } catch (e: any) {
        setError(e.message || "Could not load your profile.");
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  return <WorkspaceShell active="/profile">
    <main className="mx-auto max-w-4xl p-6 md:p-8">
      <h1 className="text-3xl font-bold text-primary">Teacher Registration Profile</h1>
      <p className="mt-2 text-sm text-gray-600">MyToolbox uses these registered details to control your teaching workspace and identify the school printed on your teaching documents.</p>
      {error && <div role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {loading ? <p className="mt-6 text-sm text-gray-500">Loading registration details...</p> : profile && <div className="mt-6 space-y-5 rounded-2xl border border-amber-100 bg-white p-6 shadow-sm">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div><p className="text-xs font-semibold uppercase text-gray-500">Teacher name</p><p className="mt-1 font-semibold text-gray-900">{profile.fullName || "—"}</p></div>
          <div><p className="text-xs font-semibold uppercase text-gray-500">Email</p><p className="mt-1 font-semibold text-gray-900">{profile.email || "—"}</p></div>
          <div className="sm:col-span-2"><p className="text-xs font-semibold uppercase text-gray-500">Registered school</p><p className="mt-1 font-semibold text-green-900">{profile.school || "Not recorded"}</p></div>
          <div><p className="text-xs font-semibold uppercase text-gray-500">Province</p><p className="mt-1 text-gray-900">{profile.province || "—"}</p></div>
          <div><p className="text-xs font-semibold uppercase text-gray-500">District</p><p className="mt-1 text-gray-900">{profile.district || "—"}</p></div>
        </div>
        <div className="border-t pt-5">
          <p className="text-xs font-semibold uppercase text-gray-500">Registered grades / forms</p>
          <div className="mt-2 flex flex-wrap gap-2">{(profile.grades || []).length ? profile.grades.map((value: string) => <span key={value} className="rounded-full bg-green-50 px-3 py-1 text-sm font-medium text-green-900">{value}</span>) : <span className="text-sm text-red-600">No grade/form assigned</span>}</div>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase text-gray-500">Registered subjects</p>
          <div className="mt-2 flex flex-wrap gap-2">{(profile.subjects || []).length ? profile.subjects.map((value: string) => <span key={value} className="rounded-full bg-amber-50 px-3 py-1 text-sm font-medium text-amber-900">{value}</span>) : <span className="text-sm text-red-600">No subject assigned</span>}</div>
        </div>
        <div className="rounded-lg border border-blue-100 bg-blue-50 p-3 text-sm text-blue-900">
          These details are read-only for teachers. For a correction, contact your MyToolbox administrator. Only an administrator can update your registered school, grades/forms and subjects.
        </div>
      </div>}
    </main>
  </WorkspaceShell>;
}
