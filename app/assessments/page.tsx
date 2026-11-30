"use client";

import WorkspaceShell from "../components/WorkspaceShell";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeftIcon, DocumentTextIcon, PlusIcon, TrashIcon, ArrowPathIcon, ArrowDownTrayIcon } from "@heroicons/react/24/outline";

interface Question {
  id: string;
  type: "multiple-choice" | "short-answer" | "essay";
  question: string;
  options?: string[];
  answer?: string;
  marks: number;
}

const API = process.env.NEXT_PUBLIC_API_URL || "";

export default function AssessmentsPage() {
  const [title, setTitle] = useState("");
  const [grade, setGrade] = useState("");
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");
  const [type, setType] = useState("test");
  const [description, setDescription] = useState("");
  const [questions, setQuestions] = useState<Question[]>([]);
  const [saved, setSaved] = useState<any[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [teacherProfile, setTeacherProfile] = useState<any>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const registeredGrades: string[] = Array.isArray(teacherProfile?.grades) ? teacherProfile.grades : [];
  const registeredSubjects: string[] = Array.isArray(teacherProfile?.subjects) ? teacherProfile.subjects : [];

  const totalMarks = useMemo(() => questions.reduce((sum, q) => sum + Number(q.marks || 0), 0), [questions]);

  const authHeaders = () => ({
    "Content-Type": "application/json",
    Authorization: `Bearer ${localStorage.getItem("token") || ""}`,
  });

  useEffect(() => {
    const loadProfile = async () => {
      try {
        const response = await fetch(`${API}/api/auth/me`, { headers: authHeaders() });
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error || "Could not load your registered teaching details.");
        setTeacherProfile(data);
        setGrade(Array.isArray(data.grades) ? data.grades[0] || "" : "");
        setSubject(Array.isArray(data.subjects) ? data.subjects[0] || "" : "");
      } catch (e: any) { setError(e.message || "Could not load your registered teaching details."); }
      finally { setProfileLoading(false); }
    };
    const load = async () => {
      try {
        const response = await fetch(`${API}/api/assessments`, { headers: authHeaders() });
        if (response.ok) {
          const data = await response.json();
          setSaved(Array.isArray(data) ? data : []);
        }
      } catch (e) {
        console.error("Failed to load assessments", e);
      }
    };
    load();
    loadProfile();
  }, []);

  const addQuestion = () => setQuestions((current) => [
    ...current,
    { id: `q-${Date.now()}-${current.length}`, type: "short-answer", question: "", marks: 5 },
  ]);

  const removeQuestion = (id: string) => setQuestions((current) => current.filter((q) => q.id !== id));

  const updateQuestion = (id: string, field: keyof Question, value: any) => {
    setQuestions((current) => current.map((q) => q.id === id ? { ...q, [field]: value } : q));
  };

  const generateAssessment = async () => {
    setError(""); setMessage("");
    if (!title || !grade || !subject || !topic) {
      setError("Please provide title, grade, subject and topic.");
      return;
    }
    if (!registeredGrades.includes(grade) || !registeredSubjects.includes(subject)) {
      setError("Select a grade/form and subject from your registered teaching assignments."); return;
    }
    const token = localStorage.getItem("token");
    if (!token) { setError("Please sign in first."); return; }

    setIsGenerating(true);
    try {
      const response = await fetch(`${API}/api/assessments/generate`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ title, type, subject, grade, topic, description }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Failed to generate assessment");
      setQuestions(Array.isArray(data.questions) ? data.questions : []);
      setDescription(data.description || description);
      setMessage(`Assessment generated: ${data.questions?.length || 0} questions.`);
    } catch (e: any) {
      setError(e.message || "Failed to generate assessment.");
    } finally {
      setIsGenerating(false);
    }
  };

  const saveAssessment = async () => {
    setError(""); setMessage("");
    if (!title || !type || !questions.length) { setError("Generate or add at least one question before saving."); return; }
    if (!registeredGrades.includes(grade) || !registeredSubjects.includes(subject)) { setError("This assessment is outside your registered teaching assignments."); return; }
    setIsSaving(true);
    try {
      const response = await fetch(`${API}/api/assessments`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ title, type, subject, grade, description, questions, maxScore: totalMarks }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Failed to save assessment");
      setSaved((current) => [data, ...current].slice(0, 20));
      setMessage("Assessment saved successfully.");
    } catch (e: any) {
      setError(e.message || "Failed to save assessment.");
    } finally {
      setIsSaving(false);
    }
  };

  // Export the current assessment or any saved assessment as a Word-compatible
  // .doc file. The document includes the student paper and, when answers are
  // present, a separate teacher marking guide.
  const exportToWord = (assessment?: any) => {
    const data = assessment || {
      title, grade, subject, topic, type, description, questions, maxScore: totalMarks
    };
    const items: Question[] = Array.isArray(data.questions) ? data.questions : [];
    if (!items.length) {
      setError("Generate or add at least one question before exporting.");
      return;
    }

    const escapeHtml = (value: any) => String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;")
      .replace(/\r?\n/g, "<br />");

    const documentTitle = String(data.title || "Assessment");
    const assessmentType = String(data.type || "assessment").replace(/[-_]/g, " ").toUpperCase();
    const marks = Number(data.maxScore ?? items.reduce((sum, question) => sum + Number(question.marks || 0), 0));
    const hasAnswers = items.some(question => String(question.answer || "").trim());
    const questionHtml = items.map((question, index) => {
      const options = question.type === "multiple-choice" && Array.isArray(question.options)
        ? `<ol class="options" type="A">${question.options.map(option => `<li>${escapeHtml(option)}</li>`).join("")}</ol>`
        : "";
      return `<div class="question">
        <div class="question-heading"><strong>${index + 1}. ${escapeHtml(question.question || "Question")}</strong><span class="marks">[${Number(question.marks || 0)} marks]</span></div>
        ${options}
        ${question.type === "essay" ? '<div class="answer-space"></div>' : ""}
      </div>`;
    }).join("");

    const answerHtml = items.map((question, index) => `
      <div class="answer-item">
        <p><strong>${index + 1}. Answer / marking points</strong> <span class="marks">[${Number(question.marks || 0)} marks]</span></p>
        <p>${String(question.answer || "").trim() ? escapeHtml(question.answer) : "____________________________________________________________"}</p>
      </div>`
    ).join("");

    const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(documentTitle)}</title>
<style>
  @page { size: A4; margin: 20mm 18mm; }
  body { font-family: Arial, sans-serif; color: #172033; font-size: 11pt; line-height: 1.5; }
  .school { text-align: center; font-size: 12pt; font-weight: bold; text-transform: uppercase; margin-bottom: 4px; }
  h1 { text-align: center; font-size: 17pt; margin: 6px 0 2px; color: #183b64; }
  .subtitle { text-align: center; font-weight: bold; letter-spacing: 1px; margin-bottom: 18px; }
  table.meta { width: 100%; border-collapse: collapse; margin: 14px 0; }
  table.meta td { border: 1px solid #aab4c2; padding: 7px; width: 50%; }
  .instructions { border: 1px solid #aab4c2; padding: 10px; margin: 12px 0 18px; }
  .instructions h2 { font-size: 11pt; margin: 0 0 5px; }
  .question { margin: 0 0 16px; page-break-inside: avoid; }
  .question-heading { display: flex; justify-content: space-between; gap: 12px; }
  .marks { white-space: nowrap; font-weight: bold; }
  .options { margin: 7px 0 0 28px; padding-left: 12px; }
  .options li { padding: 2px 0; }
  .answer-space { height: 60px; border-bottom: 1px solid #c7ccd4; margin-top: 8px; }
  .total { margin-top: 18px; padding: 10px; border: 1px solid #183b64; text-align: right; font-weight: bold; }
  .teacher-guide { page-break-before: always; }
  .teacher-guide h2 { text-align: center; color: #183b64; font-size: 16pt; }
  .answer-item { margin: 0 0 14px; page-break-inside: avoid; }
  .footer { margin-top: 28px; text-align: center; font-size: 9pt; color: #667085; border-top: 1px solid #c7ccd4; padding-top: 8px; }
</style>
</head>
<body>
  <div class="school">${escapeHtml(teacherProfile?.school || "School Name")}</div>
  <h1>${escapeHtml(documentTitle)}</h1>
  <div class="subtitle">${escapeHtml(assessmentType)}</div>
  <table class="meta">
    <tr><td><strong>Grade / Form:</strong> ${escapeHtml(data.grade || "")}</td><td><strong>Subject:</strong> ${escapeHtml(data.subject || "")}</td></tr>
    <tr><td><strong>Topic:</strong> ${escapeHtml(data.topic || topic || "")}</td><td><strong>Date:</strong> ${new Date().toLocaleDateString("en-GB")}</td></tr>
    <tr><td><strong>Learner's Name:</strong> ______________________________</td><td><strong>Class / Stream:</strong> __________________</td></tr>
    <tr><td><strong>Time Allowed:</strong> __________________</td><td><strong>Total Marks:</strong> ${marks}</td></tr>
  </table>
  ${String(data.description || "").trim() ? `<div class="instructions"><h2>INSTRUCTIONS</h2>${escapeHtml(data.description)}</div>` : ""}
  <div class="questions">${questionHtml}</div>
  <div class="total">TOTAL: ${marks} MARKS</div>
  ${hasAnswers ? `<section class="teacher-guide"><h2>TEACHER'S MARKING GUIDE</h2>${answerHtml}</section>` : ""}
  <div class="footer">Prepared with MyToolbox · ${escapeHtml(teacherProfile?.school || "")}</div>
</body>
</html>`;

    const blob = new Blob(["\\ufeff", html], { type: "application/msword" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const safeName = documentTitle.replace(/[^a-z0-9_-]+/gi, "_").replace(/^_+|_+$/g, "") || "assessment";
    anchor.href = url;
    anchor.download = `${safeName}_assessment.doc`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage("Word assessment exported. Open the downloaded .doc file in Microsoft Word.");
  };

  return <WorkspaceShell active="/assessments">
      {(
    <div className="min-h-screen bg-cream">
      <header className="bg-primary text-white shadow-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex justify-between items-center h-16">
          <div className="flex items-center space-x-4">
            <Link href="/dashboard" className="hover:text-secondary"><ArrowLeftIcon className="w-5 h-5" /></Link>
            <span className="text-2xl font-bold">mytoolbox</span>
          </div>
          <nav className="hidden md:flex space-x-6">
            <Link href="/dashboard" className="hover:text-secondary">Dashboard</Link>
            <Link href="/generate" className="hover:text-secondary">Lessons</Link>
            <Link href="/schemes" className="hover:text-secondary">Schemes</Link>
            <Link href="/assessments" className="text-secondary font-semibold">Assessments</Link>
            <Link href="/notes" className="hover:text-secondary">Notes</Link>
          </nav>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-primary flex items-center gap-3"><DocumentTextIcon className="w-8 h-8 text-secondary" /> Activity Sheets & Assessments</h1>
          <p className="text-dark/70 mt-1">Create topic-specific worksheets, quizzes, tests and exams.</p>
          <p className="mt-2 text-xs text-green-900 bg-green-50 border border-green-100 rounded-lg px-3 py-2">Registered school: <strong>{teacherProfile?.school || (profileLoading ? "Loading..." : "Not recorded")}</strong> · Your grades/forms and subjects are restricted to your registration.</p>
        </div>

        {error && <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700">⚠️ {error}</div>}
        {message && <div className="mb-4 p-3 rounded-lg bg-green-50 border border-green-200 text-green-700">✅ {message}</div>}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div>
            <div className="bg-white rounded-xl shadow-sm border border-highlight p-6">
              <h2 className="text-lg font-semibold text-primary mb-4">Generate Assessment</h2>
              <div className="space-y-4">
                <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full px-4 py-2 border border-gray-300 rounded-md" placeholder="Title e.g. Photosynthesis Test" />
                <select value={type} onChange={(e) => setType(e.target.value)} className="w-full px-4 py-2 border border-gray-300 rounded-md">
                  <option value="quiz">Quiz</option><option value="test">Test</option><option value="exam">Exam</option><option value="assignment">Assignment</option>
                </select>
                <select value={grade} onChange={(e) => setGrade(e.target.value)} disabled={profileLoading || !registeredGrades.length} className="w-full px-4 py-2 border border-gray-300 rounded-md">
                  <option value="">Select your registered grade/form</option>
                  {registeredGrades.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
                <select value={subject} onChange={(e) => setSubject(e.target.value)} disabled={profileLoading || !registeredSubjects.length} className="w-full px-4 py-2 border border-gray-300 rounded-md">
                  <option value="">Select your registered subject</option>
                  {registeredSubjects.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
                {(!profileLoading && (!registeredGrades.length || !registeredSubjects.length)) && <p className="rounded-lg bg-amber-50 border border-amber-200 p-2 text-xs text-amber-900">Your teaching assignments are missing. Ask your MyToolbox administrator to update your registered school, grades/forms and subjects.</p>}
                <input value={topic} onChange={(e) => setTopic(e.target.value)} className="w-full px-4 py-2 border border-gray-300 rounded-md" placeholder="Specific topic e.g. Photosynthesis" />
                <textarea value={description} onChange={(e) => setDescription(e.target.value)} className="w-full px-4 py-2 border border-gray-300 rounded-md" rows={3} placeholder="Optional instructions or scope" />
                <button onClick={generateAssessment} disabled={isGenerating || profileLoading || !registeredGrades.length || !registeredSubjects.length} className="btn-primary w-full py-2.5 flex items-center justify-center gap-2 disabled:opacity-50">
                  {isGenerating ? <><ArrowPathIcon className="w-5 h-5 animate-spin" /> Generating...</> : <><DocumentTextIcon className="w-5 h-5" /> Generate Assessment</>}
                </button>
                <button onClick={saveAssessment} disabled={isSaving || !questions.length || !registeredGrades.includes(grade) || !registeredSubjects.includes(subject)} className="btn-secondary w-full py-2.5 disabled:opacity-50">
                  {isSaving ? "Saving..." : `Save Assessment (${totalMarks} marks)`}
                </button>
              </div>
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-highlight p-6 mt-6">
              <h2 className="text-lg font-semibold text-primary mb-3">Saved Assessments</h2>
              {saved.length === 0 ? <p className="text-sm text-dark/60">No saved assessments yet.</p> : <div className="space-y-2">{saved.map((a) => <div key={a.id} className="p-3 border rounded-lg"><div className="font-medium">{a.title}</div><div className="text-xs text-gray-500">{a.subject || ""} · {a.grade || ""} · {a.type} · {a.maxScore || 0} marks</div><button type="button" onClick={() => exportToWord(a)} disabled={!Array.isArray(a.questions) || !a.questions.length} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline disabled:opacity-50"><ArrowDownTrayIcon className="w-3.5 h-3.5" /> Export Word</button></div>)}</div>}
            </div>
          </div>

          <div className="lg:col-span-2">
            <div className="bg-white rounded-xl shadow-sm border border-highlight p-6">
              <div className="flex flex-wrap justify-between items-center gap-3 mb-4"><h2 className="text-lg font-semibold text-primary">Questions</h2><div className="flex flex-wrap gap-2"><button onClick={() => exportToWord()} disabled={!questions.length} className="btn-primary flex items-center gap-2 text-sm disabled:opacity-50"><ArrowDownTrayIcon className="w-4 h-4" /> Export Word</button><button onClick={addQuestion} className="btn-secondary flex items-center gap-2 text-sm"><PlusIcon className="w-4 h-4" /> Add Question</button></div></div>
              {questions.length === 0 ? <p className="text-center text-dark/60 py-12">No questions yet. Enter a specific topic and generate an assessment.</p> : <div className="space-y-4">
                {questions.map((q, index) => <div key={q.id} className="border border-gray-200 rounded-lg p-4">
                  <div className="flex justify-between"><span className="text-sm font-semibold text-primary">Question {index + 1}</span><button onClick={() => removeQuestion(q.id)} className="text-red-500"><TrashIcon className="w-5 h-5" /></button></div>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mt-3">
                    <select value={q.type} onChange={(e) => updateQuestion(q.id, "type", e.target.value)} className="px-3 py-2 border rounded-md"><option value="multiple-choice">Multiple Choice</option><option value="short-answer">Short Answer</option><option value="essay">Essay</option></select>
                    <input type="number" min="1" max="50" value={q.marks} onChange={(e) => updateQuestion(q.id, "marks", Number(e.target.value))} className="px-3 py-2 border rounded-md" />
                    <input value={q.answer || ""} onChange={(e) => updateQuestion(q.id, "answer", e.target.value)} className="px-3 py-2 border rounded-md md:col-span-2" placeholder="Answer / marking point (optional)" />
                  </div>
                  <textarea value={q.question} onChange={(e) => updateQuestion(q.id, "question", e.target.value)} className="mt-3 w-full px-3 py-2 border rounded-md" rows={3} placeholder="Question" />
                  {q.type === "multiple-choice" && <input value={(q.options || []).join(", ")} onChange={(e) => updateQuestion(q.id, "options", e.target.value.split(",").map((x) => x.trim()).filter(Boolean))} className="mt-3 w-full px-3 py-2 border rounded-md" placeholder="Option A, Option B, Option C, Option D" />}
                </div>)}
                <div className="p-3 bg-primary/5 rounded-lg font-semibold text-primary">Total Marks: {totalMarks}</div>
              </div>}
            </div>
          </div>
        </div>
      </main>
    </div>
  )}
    </WorkspaceShell>;
}
