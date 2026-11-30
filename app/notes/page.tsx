"use client";

import WorkspaceShell from "../components/WorkspaceShell";
import { useEffect, useRef, useState } from "react";
import { ArrowDownTrayIcon, ArrowUpTrayIcon, DocumentTextIcon, PencilSquareIcon, TrashIcon, BookOpenIcon } from "@heroicons/react/24/outline";

const API = process.env.NEXT_PUBLIC_API_URL || "";
const TYPES = [
  { value: "notes", label: "Teaching notes" },
  { value: "syllabus", label: "Teacher-uploaded syllabus" },
  { value: "teaching-module", label: "Teaching module" },
  { value: "scheme-of-work", label: "Scheme of work" },
  { value: "worksheet", label: "Worksheet / activity" },
  { value: "other", label: "Other teaching material" },
];

export default function NotesPage() {
  const [notes, setNotes] = useState<any[]>([]);
  const [teacherProfile, setTeacherProfile] = useState<any>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const registeredGrades: string[] = Array.isArray(teacherProfile?.grades) ? teacherProfile.grades : [];
  const registeredSubjects: string[] = Array.isArray(teacherProfile?.subjects) ? teacherProfile.subjects : [];
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [grade, setGrade] = useState("");
  const [term, setTerm] = useState("");
  const [topic, setTopic] = useState("");
  const [documentType, setDocumentType] = useState("notes");
  const [curriculum, setCurriculum] = useState("both");
  const [content, setContent] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [testGrade, setTestGrade] = useState("");
  const [testSubject, setTestSubject] = useState("");
  const [testCurriculum, setTestCurriculum] = useState("obc");
  const [testTopic, setTestTopic] = useState("");
  const [testSubtopic, setTestSubtopic] = useState("");
  const [testTerm, setTestTerm] = useState("");
  const [matchCheck, setMatchCheck] = useState<any>(null);
  const [checkingMatch, setCheckingMatch] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const token = () => typeof window !== "undefined" ? localStorage.getItem("token") || "" : "";
  const jsonHeaders = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${token()}` });

  const loadTeacherProfile = async () => {
    setProfileLoading(true);
    try {
      const response = await fetch(`${API}/api/auth/me`, { headers: { Authorization: `Bearer ${token()}` } });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Could not read your registered teaching details.");
      setTeacherProfile(data);
      setGrade((current) => current || (Array.isArray(data.grades) ? data.grades[0] : "") || "");
      setSubject((current) => current || (Array.isArray(data.subjects) ? data.subjects[0] : "") || "");
      setTestGrade((current) => current || (Array.isArray(data.grades) ? data.grades[0] : "") || "");
      setTestSubject((current) => current || (Array.isArray(data.subjects) ? data.subjects[0] : "") || "");
    } catch (e: any) {
      setError(e.message || "Could not read your registered teaching details.");
    } finally {
      setProfileLoading(false);
    }
  };

  const loadNotes = async () => {
    try {
      setLoading(true);
      const response = await fetch(`${API}/api/notes`, { headers: { Authorization: `Bearer ${token()}` } });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Failed to load teaching library");
      setNotes(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setError(e.message || "Failed to load teaching library");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadNotes(); loadTeacherProfile(); }, []);

  const reset = () => {
    setTitle(""); setSubject(registeredSubjects[0] || ""); setGrade(registeredGrades[0] || ""); setTerm(""); setTopic("");
    setDocumentType("notes"); setCurriculum("both"); setContent(""); setEditingId(null);
  };

  const save = async () => {
    setError(""); setMessage("");
    if (!title.trim() || !content.trim()) { setError("A title and readable content are required."); return; }
    if (!registeredGrades.includes(grade) || !registeredSubjects.includes(subject)) {
      setError("Choose a grade/form and subject from your registered teaching assignments."); return;
    }
    setSaving(true);
    try {
      const response = await fetch(`${API}/api/notes${editingId ? `/${editingId}` : ""}`, {
        method: editingId ? "PUT" : "POST", headers: jsonHeaders(),
        body: JSON.stringify({ title: title.trim(), content, subject, grade, term, topic, documentType, curriculum })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Failed to save teaching material");
      setMessage(editingId ? "Teaching material updated. The AI will use it for matching lessons." : "Teaching material saved to your private library. The AI can now use it.");
      reset(); await loadNotes();
    } catch (e: any) {
      setError(e.message || "Failed to save material");
    } finally { setSaving(false); }
  };

  const upload = async (file: File) => {
    setError(""); setMessage("");
    if (!registeredGrades.includes(grade) || !registeredSubjects.includes(subject)) {
      setError("Choose a grade/form and subject from your registered teaching assignments before uploading."); return;
    }
    if (!/\.(pdf|docx|txt|md|csv|json)$/i.test(file.name)) {
      setError("Supported files: PDF, DOCX, TXT, MD, CSV and JSON. Scanned PDFs may need selectable text."); return;
    }
    if (file.size > 15 * 1024 * 1024) { setError("Maximum upload size is 15 MB per file."); return; }
    setSaving(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("title", title.trim() || file.name.replace(/\.[^.]+$/, ""));
      form.append("subject", subject);
      form.append("grade", grade);
      form.append("term", term);
      form.append("topic", topic);
      form.append("documentType", documentType);
      form.append("curriculum", curriculum);
      const response = await fetch(`${API}/api/notes/upload`, {
        method: "POST", headers: { Authorization: `Bearer ${token()}` }, body: form
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Failed to upload teaching material");
      setMessage(`Uploaded and indexed ${data.sourceFileName || file.name}. ${data.extractedCharacters || 0} readable characters are ready for AI lesson generation.`);
      reset(); await loadNotes();
    } catch (e: any) {
      setError(e.message || "Failed to upload file");
    } finally { setSaving(false); }
  };

  const edit = (note: any) => {
    setEditingId(note.id); setTitle(note.title || ""); setSubject(note.subject || registeredSubjects[0] || ""); setGrade(note.grade || registeredGrades[0] || "");
    setTerm(note.term || ""); setTopic(note.topic || ""); setDocumentType(note.documentType || "notes");
    setCurriculum(note.curriculum || "both"); setContent(note.content || "");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const remove = async (id: string) => {
    if (!confirm("Delete this teaching material? The AI will no longer use it.")) return;
    try {
      const response = await fetch(`${API}/api/notes/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token()}` } });
      if (!response.ok) { const data = await response.json(); throw new Error(data?.error || "Failed to delete material"); }
      setNotes(current => current.filter(item => item.id !== id));
      setMessage("Teaching material deleted.");
    } catch (e: any) { setError(e.message || "Failed to delete material"); }
  };

  const downloadOriginal = async (note: any) => {
    try {
      const response = await fetch(`${API}/api/notes/${note.id}/file`, { headers: { Authorization: `Bearer ${token()}` } });
      if (!response.ok) { const data = await response.json(); throw new Error(data?.error || "Original file is unavailable"); }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = url;
      anchor.download = note.sourceFileName || "teaching-resource"; anchor.click(); URL.revokeObjectURL(url);
    } catch (e: any) { setError(e.message || "Download failed"); }
  };


  const checkLibraryMatch = async () => {
    setError(""); setMessage(""); setMatchCheck(null);
    if (!registeredGrades.includes(testGrade) || !registeredSubjects.includes(testSubject)) {
      setError("Choose the grade/form and subject you are testing from your registered teaching assignments."); return;
    }
    if (!testTopic.trim()) { setError("Enter the topic you want to test."); return; }
    setCheckingMatch(true);
    try {
      const params = new URLSearchParams({
        grade: testGrade, subject: testSubject, term: testTerm, topic: testTopic.trim(),
        subtopic: testSubtopic.trim(), curriculum: testCurriculum
      });
      const response = await fetch(`${API}/api/notes/match-preview?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token()}` }
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Could not test your teaching-library materials.");
      setMatchCheck(data);
    } catch (e: any) {
      setError(e.message || "Could not test your teaching-library materials.");
    } finally { setCheckingMatch(false); }
  };

  const typeLabel = (value: string) => TYPES.find(item => item.value === value)?.label || "Teaching material";
  const inputClass = "w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-800 focus:border-green-700 focus:outline-none focus:ring-2 focus:ring-green-100";

  return <WorkspaceShell active="/notes">
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-green-800"><BookOpenIcon className="h-5 w-5"/> Personal resources</div>
          <h1 className="text-3xl font-bold text-green-900">My Teaching Library</h1>
          <p className="mt-2 max-w-3xl text-sm text-gray-600">Keep your own notes, syllabi, modules and schemes in one private place. MyToolbox automatically searches matching materials when you generate a lesson.</p>
          <p className="mt-2 text-xs font-medium text-gray-600">Registered school: <span className="text-green-900">{teacherProfile?.school || (profileLoading ? "Loading..." : "Not set")}</span></p>
          <p className="mt-1 text-xs text-gray-500">Your allowed grades/forms and subjects come from your registration record.</p>
        </div>
        <div className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <strong>Private to your account</strong><p className="mt-1 text-xs text-green-800">Maximum 15 MB per upload · 100 MB total</p>
        </div>
      </div>

      {error && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {message && <div role="status" className="mb-4 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{message}</div>}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(320px,420px)_1fr]">
        <section className="h-fit rounded-2xl border border-amber-100 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-green-900">{editingId ? "Edit resource" : "Add teaching material"}</h2>
            <button type="button" onClick={() => fileRef.current?.click()} disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-green-800 px-3 py-2 text-sm font-semibold text-white hover:bg-green-900 disabled:opacity-50"><ArrowUpTrayIcon className="h-4 w-4"/> Upload file</button>
            <input ref={fileRef} type="file" accept=".pdf,.docx,.txt,.md,.csv,.json" className="hidden" onChange={event => { const file = event.target.files?.[0]; if (file) upload(file); event.currentTarget.value = ""; }}/>
          </div>
          <p className="mb-4 text-xs leading-5 text-gray-500">PDF, Word DOCX or text files are read and indexed automatically. The original uploaded file is also kept in your account library.</p>
          <div className="space-y-3">
            <div><label className="mb-1 block text-xs font-semibold text-gray-700">Title</label><input className={inputClass} value={title} onChange={e=>setTitle(e.target.value)} placeholder="e.g. Biology Form 1 teaching notes"/></div>
            <div><label className="mb-1 block text-xs font-semibold text-gray-700">Document type</label><select className={inputClass} value={documentType} onChange={e=>setDocumentType(e.target.value)}>{TYPES.map(type=><option key={type.value} value={type.value}>{type.label}</option>)}</select></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="mb-1 block text-xs font-semibold text-gray-700">Registered grade / form</label><select required className={inputClass} value={grade} onChange={e=>setGrade(e.target.value)} disabled={profileLoading || registeredGrades.length===0}><option value="">Select your assigned grade/form</option>{registeredGrades.map((item:string)=><option key={item} value={item}>{item}</option>)}</select></div>
              <div><label className="mb-1 block text-xs font-semibold text-gray-700">Registered subject</label><select required className={inputClass} value={subject} onChange={e=>setSubject(e.target.value)} disabled={profileLoading || registeredSubjects.length===0}><option value="">Select your assigned subject</option>{registeredSubjects.map((item:string)=><option key={item} value={item}>{item}</option>)}</select></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="mb-1 block text-xs font-semibold text-gray-700">Term</label><select className={inputClass} value={term} onChange={e=>setTerm(e.target.value)}><option value="">Any term</option><option value="Term 1">Term 1</option><option value="Term 2">Term 2</option><option value="Term 3">Term 3</option></select></div>
              <div><label className="mb-1 block text-xs font-semibold text-gray-700">Curriculum</label><select className={inputClass} value={curriculum} onChange={e=>setCurriculum(e.target.value)}><option value="both">CBC and OBC</option><option value="cbc">CBC</option><option value="obc">OBC</option></select></div>
            </div>
            <div><label className="mb-1 block text-xs font-semibold text-gray-700">Topic (optional)</label><input className={inputClass} value={topic} onChange={e=>setTopic(e.target.value)} placeholder="e.g. Coordination and Response"/></div>
            <div><label className="mb-1 block text-xs font-semibold text-gray-700">Or write / paste your notes</label><textarea className={inputClass} rows={9} value={content} onChange={e=>setContent(e.target.value)} placeholder="Paste lesson notes, topic details, examples, activities or outcomes here..."/></div>
            <div className="flex gap-2"><button type="button" onClick={save} disabled={saving || profileLoading || !registeredGrades.length || !registeredSubjects.length} className="btn-primary flex-1 disabled:opacity-50">{saving ? "Saving..." : editingId ? "Update material" : "Save to library"}</button>{editingId && <button type="button" onClick={reset} className="btn-secondary">Cancel</button>}</div>
            {(!profileLoading && (!registeredGrades.length || !registeredSubjects.length)) && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Your account has no registered teaching assignments. Ask your MyToolbox administrator to update your school, grades/forms and subjects before uploading materials.</p>}
          </div>
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900"><strong>Verification safeguard:</strong> teacher-uploaded syllabi and notes help the AI teach the topic, but they do not count as official CDC/Ministry verification. MyToolbox will show them separately from official sources.</div>
        </section>

        <section className="rounded-2xl border border-amber-100 bg-white p-5 shadow-sm">
          <div className="mb-5 rounded-xl border border-blue-100 bg-blue-50/70 p-4">
            <h2 className="font-bold text-blue-950">Test whether AI can read your notes</h2>
            <p className="mt-1 text-xs leading-5 text-blue-900">This runs the same topic-matching retrieval used by lesson generation. It shows the exact uploaded passages that would be sent to the AI, without generating a lesson.</p>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div><label className="mb-1 block text-xs font-semibold text-gray-700">Test grade / form</label><select className={inputClass} value={testGrade} onChange={e=>setTestGrade(e.target.value)} disabled={profileLoading || registeredGrades.length===0}><option value="">Select grade/form</option>{registeredGrades.map((item:string)=><option key={item} value={item}>{item}</option>)}</select></div>
              <div><label className="mb-1 block text-xs font-semibold text-gray-700">Test subject</label><select className={inputClass} value={testSubject} onChange={e=>setTestSubject(e.target.value)} disabled={profileLoading || registeredSubjects.length===0}><option value="">Select subject</option>{registeredSubjects.map((item:string)=><option key={item} value={item}>{item}</option>)}</select></div>
              <div><label className="mb-1 block text-xs font-semibold text-gray-700">Test curriculum</label><select className={inputClass} value={testCurriculum} onChange={e=>setTestCurriculum(e.target.value)}><option value="cbc">CBC</option><option value="obc">OBC</option></select></div>
              <div><label className="mb-1 block text-xs font-semibold text-gray-700">Topic</label><input className={inputClass} value={testTopic} onChange={e=>setTestTopic(e.target.value)} placeholder="e.g. Ecology"/></div>
              <div><label className="mb-1 block text-xs font-semibold text-gray-700">Subtopic</label><input className={inputClass} value={testSubtopic} onChange={e=>setTestSubtopic(e.target.value)} placeholder="e.g. Food chains and food webs"/></div>
              <div><label className="mb-1 block text-xs font-semibold text-gray-700">Term (optional)</label><select className={inputClass} value={testTerm} onChange={e=>setTestTerm(e.target.value)}><option value="">Any term</option><option value="Term 1">Term 1</option><option value="Term 2">Term 2</option><option value="Term 3">Term 3</option></select></div>
              <div className="flex items-end"><button type="button" onClick={checkLibraryMatch} disabled={checkingMatch || profileLoading || !testGrade || !testSubject} className="btn-primary w-full disabled:opacity-50">{checkingMatch ? "Checking library..." : "Test AI matching"}</button></div>
            </div>
            <p className="mt-2 text-[11px] text-blue-800">Set the test grade, subject and curriculum to exactly match your lesson generator. Grade 12 Biology should be tested under OBC.</p>
            {matchCheck?.diagnostics && <div className="mt-3 rounded-lg border border-blue-200 bg-white p-3 text-sm text-gray-800">
              <div className="font-semibold">{matchCheck.diagnostics.status}</div>
              <p className="mt-1 text-xs leading-5">{matchCheck.diagnostics.message}</p>
              <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-gray-600 sm:grid-cols-4">
                <div>Library items: <strong>{matchCheck.diagnostics.totalLibraryDocuments ?? 0}</strong></div>
                <div>Grade/subject: <strong>{matchCheck.diagnostics.gradeSubjectMatches ?? 0}</strong></div>
                <div>Term: <strong>{matchCheck.diagnostics.termMatches ?? 0}</strong></div>
                <div>Topic passages: <strong>{matchCheck.diagnostics.topicMatchedDocuments ?? 0}</strong></div>
              </div>
              {Array.isArray(matchCheck.diagnostics.libraryDocumentMetadata) && matchCheck.diagnostics.libraryDocumentMetadata.length > 0 && <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3"><p className="mb-2 text-xs font-semibold text-amber-950">Exact metadata comparison</p><div className="space-y-2">{matchCheck.diagnostics.libraryDocumentMetadata.map((item:any)=><div key={item.id} className="rounded-md bg-white p-2"><div className="text-xs font-semibold text-gray-800">{item.title}</div><p className="mt-1 text-[11px] text-gray-600">Saved grade/form: <strong>{item.grade || "Not assigned"}</strong> {item.gradeMatches ? "✓" : "✗"} · Saved subject: <strong>{item.subject || "Not assigned"}</strong> {item.subjectMatches ? "✓" : "✗"}</p><p className="mt-1 text-[11px] text-gray-600">Term: {item.term || "Any term"} · Curriculum: {(item.curriculum || "both").toUpperCase()}</p><p className="mt-1 text-[11px] font-medium text-amber-900">{item.matchReason}</p>{item.sourceFileName && <p className="mt-1 text-[11px] text-gray-500">File: {item.sourceFileName}</p>}</div>)}</div></div>}
              <p className="mt-2 text-[11px] text-gray-600">Tested selection: <strong>{testGrade} · {testSubject} · {testCurriculum.toUpperCase()}</strong></p>
              {notes.length > 0 && <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3"><p className="mb-2 text-xs font-semibold text-amber-950">Saved document metadata shown in your library</p><div className="space-y-2">{notes.slice(0, 10).map((item:any)=><div key={item.id} className="rounded-md bg-white p-2"><div className="text-xs font-semibold text-gray-800">{item.title}</div><p className="mt-1 text-[11px] text-gray-600">Saved as: <strong>{item.grade || "No grade"}</strong> · <strong>{item.subject || "No subject"}</strong> · {item.term || "Any term"} · {(item.curriculum || "both").toUpperCase()}</p>{item.sourceFileName && <p className="mt-1 text-[11px] text-gray-500">File: {item.sourceFileName}</p>}</div>)}</div></div>}
              {Array.isArray(matchCheck.matches) && matchCheck.matches.length > 0 && <div className="mt-3 space-y-2">{matchCheck.matches.map((item:any)=><div key={item.id} className="rounded-md bg-blue-50 p-2"><div className="text-xs font-semibold">{item.title}</div><div className="text-[11px] text-gray-600">{item.fileName} · {(item.locations || []).join("; ")}</div><p className="mt-1 text-xs leading-5">{item.evidencePreview}</p></div>)}</div>}
            </div>}
          </div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold text-green-900">Saved teaching materials</h2><p className="text-xs text-gray-500">{notes.length} item{notes.length===1?"":"s"} in your private library</p></div><button type="button" onClick={loadNotes} className="rounded-lg border border-green-200 px-3 py-2 text-xs font-semibold text-green-800 hover:bg-green-50">Refresh</button></div>
          {loading ? <p className="py-12 text-center text-sm text-gray-500">Loading your library...</p> : notes.length === 0 ? <div className="rounded-xl border border-dashed border-gray-300 px-6 py-14 text-center"><DocumentTextIcon className="mx-auto mb-3 h-10 w-10 text-gray-300"/><p className="font-semibold text-gray-700">Your teaching library is empty</p><p className="mt-1 text-sm text-gray-500">Upload a syllabus, module or your own notes. Matching materials will then be used automatically during lesson generation.</p></div> : <div className="space-y-3">{notes.map(note=><article key={note.id} className="rounded-xl border border-gray-200 p-4 transition hover:border-green-300">
            <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><div className="mb-1 flex flex-wrap items-center gap-2"><h3 className="font-semibold text-green-900">{note.title}</h3><span className="rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-semibold text-green-800">Stored</span></div><p className="text-xs text-gray-500">{typeLabel(note.documentType)}{note.grade?` · ${note.grade}`:""}{note.subject?` · ${note.subject}`:""}{note.term?` · ${note.term}`:""}</p>{note.topic && <p className="mt-1 text-xs text-gray-600">Topic: {note.topic}</p>}{note.sourceFileName && <p className="mt-1 truncate text-xs text-gray-400">File: {note.sourceFileName}</p>}</div>
              <div className="flex shrink-0 items-center gap-1">{note.sourceFileName && <button type="button" title="Download original file" onClick={()=>downloadOriginal(note)} className="rounded-md p-2 text-green-800 hover:bg-green-50"><ArrowDownTrayIcon className="h-4 w-4"/></button>}<button type="button" title="Edit" onClick={()=>edit(note)} className="rounded-md p-2 text-gray-600 hover:bg-gray-100"><PencilSquareIcon className="h-4 w-4"/></button><button type="button" title="Delete" onClick={()=>remove(note.id)} className="rounded-md p-2 text-red-600 hover:bg-red-50"><TrashIcon className="h-4 w-4"/></button></div>
            </div><p className="mt-3 line-clamp-4 whitespace-pre-wrap text-sm leading-6 text-gray-700">{note.content}</p><p className="mt-2 text-[11px] text-gray-400">{(note.content || "").length.toLocaleString()} extracted characters · Updated {new Date(note.updatedAt).toLocaleDateString()}</p>
          </article>)}</div>}
        </section>
      </div>
    </main>
  </WorkspaceShell>;
}
