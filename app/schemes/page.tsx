"use client";

import WorkspaceShell from "../components/WorkspaceShell";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeftIcon, ArrowDownTrayIcon, PlusIcon } from "@heroicons/react/24/outline";

export default function SchemesPage() {
  const router = useRouter();
  const [grade, setGrade] = useState("");
  const [subject, setSubject] = useState("");
  const [curriculum, setCurriculum] = useState<"cbc" | "obc">("cbc");
  const [subtopic, setSubtopic] = useState("");
  const [term, setTerm] = useState("1");
  const [totalWeeks, setTotalWeeks] = useState(13);
  const [assessmentWeeks, setAssessmentWeeks] = useState<number[]>([6, 13]);
  const [testTopics, setTestTopics] = useState<{ [key: number]: string }>({});
  const [weekTopics, setWeekTopics] = useState<{ [key: number]: string }>({});
  const [weekSubtopics, setWeekSubtopics] = useState<{ [key: number]: string }>({});
  const [newAssessmentWeek, setNewAssessmentWeek] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatedScheme, setGeneratedScheme] = useState<any>(null);
  const [error, setError] = useState("");
  const [isDownloading, setIsDownloading] = useState(false);
  const [savedSchemes, setSavedSchemes] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [curriculumSubjects, setCurriculumSubjects] = useState<string[]>([]);
  const [curriculumTopics, setCurriculumTopics] = useState<string[]>([]);
  const [sourceStatus, setSourceStatus] = useState("NO_LOCAL_SOURCE");
  const [teacherProfile, setTeacherProfile] = useState<any>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const registeredGrades: string[] = Array.isArray(teacherProfile?.grades) ? teacherProfile.grades : [];
  const registeredSubjects: string[] = Array.isArray(teacherProfile?.subjects) ? teacherProfile.subjects : [];
  const gradeOptions = (curriculum === "cbc"
    ? ["Grade 1", "Grade 2", "Grade 3", "Grade 4", "Grade 5", "Grade 6", "Form 1", "Form 2", "Form 3", "Form 4"]
    : [...Array.from({ length: 12 }, (_, i) => `Grade ${i + 1}`), ...Array.from({ length: 6 }, (_, i) => `Form ${i + 1}`)]
  ).filter(value => registeredGrades.some(item => item.toLowerCase().replace(/\s+/g, "") === value.toLowerCase().replace(/\s+/g, "")));

  useEffect(() => {
    const loadTeacherProfile = async () => {
      try {
        const token = localStorage.getItem("token");
        if (!token) { router.push("/login"); return; }
        const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error || "Could not load your registered teaching details.");
        setTeacherProfile(data);
        setGrade(Array.isArray(data.grades) ? data.grades[0] || "" : "");
        setSubject(Array.isArray(data.subjects) ? data.subjects[0] || "" : "");
      } catch (e: any) {
        setError(e.message || "Could not load your registered teaching details.");
      } finally { setProfileLoading(false); }
    };
    loadTeacherProfile();
  }, [router]);

  useEffect(() => {
    if (grade && !gradeOptions.includes(grade)) setGrade(gradeOptions[0] || "");
  }, [grade, gradeOptions.join("|")]);
  useEffect(() => {
    if (subject && !registeredSubjects.includes(subject)) setSubject(registeredSubjects[0] || "");
  }, [subject, teacherProfile]);

  useEffect(() => {
    const loadCurriculum = async () => {
      if (curriculum !== "cbc" || !grade || !term) {
        setCurriculumSubjects([]);
        setCurriculumTopics([]);
        setSourceStatus(curriculum === "obc" ? "OBC_MODE" : "NO_LOCAL_SOURCE");
        return;
      }
      try {
        const params = new URLSearchParams({ curriculum, grade, term });
        const subjectRes = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/curriculum/subjects?${params}`);
        if (subjectRes.ok) setCurriculumSubjects((await subjectRes.json()).subjects || []);
        if (subject) {
          const topicParams = new URLSearchParams({ curriculum, grade, subject, term });
          const topicRes = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/curriculum/topics?${topicParams}`);
          if (topicRes.ok) {
            const data = await topicRes.json();
            setCurriculumTopics(data.topics || []);
            setSourceStatus(data.hasLocalSource ? "VERIFIED_LOCAL_PACK_AVAILABLE" : "NO_LOCAL_SOURCE");
          }
        }
      } catch (e) {
        console.warn("Curriculum catalog unavailable", e);
        setSourceStatus("NO_LOCAL_SOURCE");
      }
    };
    loadCurriculum();
  }, [curriculum, grade, subject, term]);

  // Fetch saved schemes
  useEffect(() => {
    const fetchSchemes = async () => {
      try {
        const token = localStorage.getItem("token");
        if (!token) {
          router.push("/login");
          return;
        }

        const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/schemes/mine`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        if (response.ok) {
          const data = await response.json();
          setSavedSchemes(data);
        }
      } catch (error) {
        console.error("Error fetching schemes:", error);
      } finally {
        setIsLoading(false);
      }
    };

    fetchSchemes();
  }, [router]);

  const addAssessmentWeek = () => {
    const week = parseInt(newAssessmentWeek);
    if (!week || week < 1 || week > totalWeeks) {
      alert(`Please enter a valid week (1-${totalWeeks})`);
      return;
    }
    if (assessmentWeeks.includes(week)) {
      alert(`Week ${week} is already an assessment week`);
      return;
    }
    setAssessmentWeeks([...assessmentWeeks, week].sort((a, b) => a - b));
    setNewAssessmentWeek("");
  };

  const removeAssessmentWeek = (week: number) => {
    setAssessmentWeeks(assessmentWeeks.filter(w => w !== week));
    const newTopics = { ...testTopics };
    delete newTopics[week];
    setTestTopics(newTopics);
  };

  const updateTestTopic = (week: number, topic: string) => {
    setTestTopics({ ...testTopics, [week]: topic });
  };

  const updateWeekTopic = (week: number, topic: string) => {
    setWeekTopics({ ...weekTopics, [week]: topic });
  };

  const updateWeekSubtopic = (week: number, value: string) => {
    setWeekSubtopics({ ...weekSubtopics, [week]: value });
  };

  const generateScheme = async () => {
    setError("");
    if (!grade || !subject || !registeredGrades.includes(grade) || !registeredSubjects.includes(subject)) {
      setError("Please select a grade/form and subject from your registered teaching assignments.");
      return;
    }

    if (assessmentWeeks.length === 0) {
      setError("Please add at least one assessment week");
      return;
    }

    const missingTopics = [];
    for (let i = 1; i <= totalWeeks; i++) {
      if (!weekTopics[i] && !assessmentWeeks.includes(i)) {
        missingTopics.push(i);
      }
    }
    if (missingTopics.length > 0) {
      setError(`Please add topics for weeks: ${missingTopics.join(', ')}`);
      return;
    }

    setIsGenerating(true);
    try {
      const token = localStorage.getItem("token");
      if (!token) {
        router.push("/login");
        return;
      }

      const testTopicMap: { [key: number]: string } = {};
      assessmentWeeks.forEach(week => {
        testTopicMap[week] = testTopics[week] || `Assessment - Week ${week}`;
      });

      const response = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/api/schemes/generate`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            grade,
            subject,
            subtopic,
            curriculum,
            term,
            weeks: totalWeeks,
            assessmentWeeks,
            testTopics: testTopicMap,
            weekTopics,
            weekSubtopics,
          }),
        }
      );

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || "Failed to generate scheme");
      }

      const data = await response.json();
      setGeneratedScheme(data);
      setSavedSchemes([data, ...savedSchemes]);
    } catch (error: any) {
      console.error("Generation failed:", error);
      setError(error.message || "Failed to generate scheme. Please try again.");
    } finally {
      setIsGenerating(false);
    }
  };

  const downloadScheme = async (format: 'word' | 'pdf') => {
    if (!generatedScheme) return;
    
    setIsDownloading(true);
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/api/schemes/export/${generatedScheme.id}/${format}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      if (response.ok) {
        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${generatedScheme.subject}_Scheme_of_Work_Term_${generatedScheme.term}.${format === 'word' ? 'docx' : 'pdf'}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
      } else {
        alert('Failed to download scheme');
      }
    } catch (error) {
      console.error('Download error:', error);
      alert('Failed to download scheme');
    } finally {
      setIsDownloading(false);
    }
  };

  // ============ RENDER SCHEME TABLE ============
  const renderSchemeTable = (scheme: any) => {
    if (!scheme.weeks || scheme.weeks.length === 0) {
      return <p className="text-gray-500 text-center py-8">No weeks data available</p>;
    }

    // CBC follows the Ministry-style format in the supplied reference:
    // Week | Topic | Sub-topic | Specific competences | Learning activities |
    // Expected standards | T/L Resources | Strategies/Techniques | Reference
    if (scheme.curriculum === "cbc") {
      const display = (value: any) => Array.isArray(value) ? value.join("\n") : (value ?? "-");
      return (
        <div className="bg-white border border-gray-300 overflow-x-auto shadow-sm">
          <table className="w-full text-xs border-collapse min-w-[1500px]">
            <thead>
              <tr className="bg-gray-100">
                {[
                  "week", "Topic", "Sub- topic", "Specific competences", "Learning activities",
                  "Expected standards", "T/L RESOURCES", "STRATEGIES / TECHNIQUES", "REFERENCE"
                ].map((heading, i) => (
                  <th key={heading} className={`p-2 border border-gray-400 text-center font-bold text-gray-800 ${i === 0 ? "w-14" : ""}`}>
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {scheme.weeks.map((week: any, idx: number) => {
                // New CBC data is stored at week level. Older schemes stored the
                // same information inside week.topics[0], so support both.
                const legacy = Array.isArray(week.topics) && week.topics.length > 0 ? week.topics[0] : {};
                return (
                  <tr key={idx} className="align-top">
                    <td className="p-2 border border-gray-400 text-center font-bold">{week.week}</td>
                    <td className="p-2 border border-gray-400 font-semibold">{week.topic || legacy.topic || "-"}</td>
                    <td className="p-2 border border-gray-400">{week.subTopic || week.subtopic || legacy.subTopic || legacy.subtopic || scheme.subtopic || "-"}</td>
                    <td className="p-2 border border-gray-400 whitespace-pre-line">{display(week.specificCompetences || week.specificCompetence || legacy.specificCompetences || legacy.specificCompetence || week.competencies || legacy.competencies || week.specificOutcome || legacy.specificOutcome)}</td>
                    <td className="p-2 border border-gray-400 whitespace-pre-line">{display(week.learningActivities || legacy.learningActivities || week.activities || legacy.activities || legacy.methods)}</td>
                    <td className="p-2 border border-gray-400">{week.expectedStandards || legacy.expectedStandards || week.specificOutcome || legacy.specificOutcome || "-"}</td>
                    <td className="p-2 border border-gray-400 whitespace-pre-line">{display(week.resources || legacy.resources || week.aids || legacy.aids)}</td>
                    <td className="p-2 border border-gray-400 whitespace-pre-line">{display(week.strategies || legacy.strategies || week.methods || legacy.methods)}</td>
                    <td className="p-2 border border-gray-400 whitespace-pre-line">{display(week.reference || legacy.reference || week.references || legacy.references || "Teacher-provided curriculum materials")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    }

    // OBC display remains unchanged for backward compatibility.
    return (
      <div className="bg-white border border-gray-300 rounded-lg overflow-x-auto shadow-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-100 border-b-2 border-gray-300">
              <th className="p-2 border-r border-gray-300 text-center font-bold text-gray-800">WEEK</th>
              <th className="p-2 border-r border-gray-300 text-left font-bold text-gray-800">TOPIC</th>
              <th className="p-2 border-r border-gray-300 text-left font-bold text-gray-800">OBJECTIVES / OUTCOMES</th>
              <th className="p-2 border-r border-gray-300 text-left font-bold text-gray-800">TEACHING & LEARNING METHODS</th>
              <th className="p-2 border-r border-gray-300 text-left font-bold text-gray-800">TEACHING & LEARNING AIDS</th>
              <th className="p-2 border-r border-gray-300 text-left font-bold text-gray-800">REFERENCE BOOKS</th>
              <th className="p-2 border-r border-gray-300 text-left font-bold text-gray-800">KNOWLEDGE</th>
              <th className="p-2 border-r border-gray-300 text-left font-bold text-gray-800">SKILLS</th>
              <th className="p-2 border-l border-gray-300 text-left font-bold text-gray-800">VALUES</th>
            </tr>
          </thead>
          <tbody>
            {scheme.weeks.map((week: any, idx: number) => {
              const topicRows = Array.isArray(week.topics) && week.topics.length > 0 ? week.topics : [{
                topic: week.topic, specificOutcome: week.specificOutcome, methods: week.methods,
                aids: week.aids, references: week.references, objectives: week.objectives,
                knowledge: week.knowledge, skills: week.skills, values: week.values
              }];
              const displayList = (value: any) => Array.isArray(value) ? value.join(', ') : (value ?? '-');
              return (
                <tr key={idx} className={idx % 2 === 0 ? 'bg-white' : 'bg-gray-50'}>
                  <td className="p-2 border border-gray-300 text-center font-bold">{week.week}</td>
                  <td className="p-2 border border-gray-300">{topicRows.map((t: any, i: number) => <div key={i}><strong>{t.topic || '-'}</strong>{i < topicRows.length - 1 && <hr className="my-1 border-gray-200" />}</div>)}</td>
                  <td className="p-2 border border-gray-300 text-xs">{topicRows.map((t: any, i: number) => <div key={i}>{displayList(t.objectives) || t.specificOutcome || '-'}</div>)}</td>
                  <td className="p-2 border border-gray-300 text-xs">{topicRows.map((t: any, i: number) => <div key={i}>{displayList(t.methods)}</div>)}</td>
                  <td className="p-2 border border-gray-300 text-xs">{topicRows.map((t: any, i: number) => <div key={i}>{displayList(t.aids)}</div>)}</td>
                  <td className="p-2 border border-gray-300 text-xs">{topicRows.map((t: any, i: number) => <div key={i}>{displayList(t.references)}</div>)}</td>
                  <td className="p-2 border border-gray-300 text-xs">{topicRows.map((t: any, i: number) => <div key={i}>{t.knowledge || '-'}</div>)}</td>
                  <td className="p-2 border border-gray-300 text-xs">{topicRows.map((t: any, i: number) => <div key={i}>{t.skills || '-'}</div>)}</td>
                  <td className="p-2 border border-gray-300 text-xs">{topicRows.map((t: any, i: number) => <div key={i}>{t.values || '-'}</div>)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  // ============ RENDER SAVED SCHEMES LIST ============
  const renderSavedSchemes = () => {
    if (savedSchemes.length === 0) {
      return (
        <div className="bg-white border border-gray-300 rounded-lg p-8 text-center">
          <p className="text-gray-500">No schemes generated yet.</p>
          <p className="text-gray-400 text-sm mt-2">Generate your first scheme of work below.</p>
        </div>
      );
    }

    return (
      <div className="space-y-6">
        {savedSchemes.map((scheme, index) => (
          <div key={index} className="bg-white border border-gray-300 rounded-lg p-4">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-lg font-bold text-gray-800">
                  {scheme.school || 'School'} — {scheme.subject}
                </h3>
                <p className="text-sm text-gray-600">
                  {scheme.grade} · {scheme.term} · {scheme.year} · {scheme.curriculum === 'obc' ? 'OBC' : 'CBC'}
                </p>
                <p className="text-sm text-gray-500 mt-1">
                  Subtopic: {scheme.subtopic || 'None'}
                </p>
                <p className="text-sm text-gray-500">
                  Assessment Weeks: {scheme.assessmentWeeks?.join(', ') || 'None'}
                </p>
              </div>
              <button
                onClick={() => setGeneratedScheme(scheme)}
                className="bg-gray-800 text-white px-4 py-2 rounded-md hover:bg-gray-700 text-sm"
              >
                View
              </button>
            </div>
            {renderSchemeTable(scheme)}
          </div>
        ))}
      </div>
    );
  };

  // ============ MAIN RENDER ============
  return <WorkspaceShell active="/schemes">
      {(
    <div className="min-h-screen bg-white p-6">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <header className="mb-8 border-b-2 border-gray-300 pb-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <Link href="/dashboard" className="text-gray-600 hover:text-gray-800">
                <ArrowLeftIcon className="w-5 h-5" />
              </Link>
              <h1 className="text-2xl font-bold text-gray-800">Schemes of Work</h1>
              <p className="mt-2 rounded-lg border border-green-100 bg-green-50 px-3 py-2 text-xs text-green-900">Registered school: <strong>{teacherProfile?.school || (profileLoading ? "Loading..." : "Not recorded")}</strong> · Grades/forms: <strong>{registeredGrades.join(", ") || "None"}</strong> · Subjects: <strong>{registeredSubjects.join(", ") || "None"}</strong></p>
            </div>
            <nav className="flex gap-6 text-sm">
              <Link href="/dashboard" className="text-gray-600 hover:text-gray-800">Dashboard</Link>
              <Link href="/generate" className="text-gray-600 hover:text-gray-800">Generate</Link>
              <Link href="/schemes" className="text-gray-900 font-semibold">Schemes</Link>
            </nav>
          </div>
        </header>

        {/* Loading State */}
        {isLoading && (
          <div className="text-center py-12">
            <p className="text-gray-500">Loading schemes...</p>
          </div>
        )}

        {/* Saved Schemes */}
        {!isLoading && !generatedScheme && (
          <>
            <h2 className="text-xl font-semibold text-gray-800 mb-4">Saved Schemes</h2>
            {renderSavedSchemes()}
            
            <div className="mt-8 border-t border-gray-200 pt-8">
              <h2 className="text-xl font-semibold text-gray-800 mb-4">Generate New Scheme</h2>
            </div>
          </>
        )}

        {/* Generated Scheme View */}
        {generatedScheme && (
          <div>
            <div className="flex items-center justify-between mb-6">
              <div>
                <button
                  onClick={() => setGeneratedScheme(null)}
                  className="text-gray-600 hover:text-gray-800 flex items-center gap-2 mb-2"
                >
                  <ArrowLeftIcon className="w-4 h-4" /> Back to schemes
                </button>
                <h2 className="text-2xl font-bold text-gray-800">
                  {generatedScheme.school} — {generatedScheme.subject}
                </h2>
                <p className="text-sm text-gray-600">
                  {generatedScheme.grade} · {generatedScheme.term} · {generatedScheme.year}
                </p>
                <p className="text-sm text-gray-500 mt-1">
                  Curriculum: {generatedScheme.curriculum === 'obc' ? 'OBC — Objective-Based Curriculum' : 'CBC — Competency-Based Curriculum'}
                </p>
                <p className="text-sm text-gray-500 mt-1">
                  Subtopic: {generatedScheme.subtopic || 'None'}
                </p>
                <p className="text-sm text-gray-500">
                  Assessment Weeks: {generatedScheme.assessmentWeeks?.join(', ') || 'None'}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => downloadScheme('word')}
                  disabled={isDownloading}
                  className="bg-gray-800 text-white px-4 py-2 rounded-md hover:bg-gray-700 disabled:opacity-50 flex items-center gap-2"
                >
                  <ArrowDownTrayIcon className="w-4 h-4" /> Word
                </button>
                <button
                  onClick={() => downloadScheme('pdf')}
                  disabled={isDownloading}
                  className="bg-gray-800 text-white px-4 py-2 rounded-md hover:bg-gray-700 disabled:opacity-50 flex items-center gap-2"
                >
                  <ArrowDownTrayIcon className="w-4 h-4" /> PDF
                </button>
              </div>
            </div>

            {renderSchemeTable(generatedScheme)}

            <div className="mt-6 bg-gray-50 border border-gray-300 rounded-lg p-4 flex flex-wrap items-center gap-3">
              <span className="text-gray-700 font-semibold">✓ CBC Mapped</span>
              <span className="text-sm text-gray-500">|</span>
              <span className="text-sm text-gray-500">{generatedScheme.totalWeeks} weeks · Full term coverage</span>
              <span className="text-sm text-gray-500">|</span>
              <span className="text-sm text-gray-700 font-semibold">Aligned to CBC scheme format</span>
              <span className="text-sm text-gray-500">|</span>
              <span className="text-sm text-gray-600 font-semibold">📝 {generatedScheme.assessmentWeeks?.length || 0} assessment weeks</span>
            </div>
          </div>
        )}

        {/* Generation Form */}
        {!generatedScheme && !isLoading && (
          <div className="max-w-4xl bg-white border border-gray-300 rounded-lg p-6 mt-4">
            {error && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-600 text-sm mb-4">
                ❌ {error}
              </div>
            )}

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700">Curriculum</label>
              <select
                value={curriculum}
                onChange={(e) => setCurriculum(e.target.value as "cbc" | "obc")}
                className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-gray-400"
              >
                <option value="cbc">CBC — New 2024 Competence-Based Syllabus</option>
                <option value="obc">OBC — Old / Legacy Syllabus</option>
              </select>
              <p className="mt-1 text-xs text-gray-500">CBC uses the current 2024 syllabus; OBC uses the old / legacy syllabus structure. The selected curriculum controls generation, display and export.</p>
              {curriculum === "cbc" && (
                <p className={`mt-2 text-xs p-2 rounded-md ${sourceStatus === "VERIFIED_LOCAL_PACK_AVAILABLE" ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-700"}`}>
                  {sourceStatus === "VERIFIED_LOCAL_PACK_AVAILABLE" ? "✓ Verified local curriculum source pack available. Topic suggestions will come from that source pack." : sourceStatus === "OFFICIAL_SOURCE_REGISTERED_NO_LOCAL_PACK" ? "✓ Official CDC/DCD source registered. The generator will use verified reference titles and will not invent page numbers." : "No verified CDC source is registered for this selection. You can still enter custom topics without false official claims."}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700">Grade</label>
                <select
                  value={grade}
                  onChange={(e) => setGrade(e.target.value)}
                  disabled={profileLoading || gradeOptions.length === 0}
                  required
                  className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-gray-400"
                >
                  <option value="">Select grade/form</option>
                  {gradeOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
                {curriculum === "cbc" && (
                  <p className="mt-1 text-xs text-gray-500">
                    New 2024 CBC uses Grade 1–6 for primary and Forms at secondary level. For registered secondary subjects such as Biology, use Form 1–4 for the Ordinary Level syllabus.
                  </p>
                )}
                {curriculum === "obc" && (
                  <p className="mt-1 text-xs text-amber-600">
                    OBC supports the older Grade/Form labels, including Grade 11.
                  </p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">Subject</label>
                <select
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  disabled={profileLoading || registeredSubjects.length === 0}
                  className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-gray-400"
                  required
                >
                  <option value="">Select your registered subject</option>
                  {registeredSubjects.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </div>
            </div>

            <div className="mt-4">
              <label className="block text-sm font-medium text-gray-700">Subtopic</label>
              <input
                type="text"
                value={subtopic}
                onChange={(e) => setSubtopic(e.target.value)}
                className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-gray-400"
                placeholder="e.g. Cell Biology, Algebra, etc."
              />
            </div>

            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700">Term</label>
                <select
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-gray-400"
                >
                  <option value="1">Term 1</option>
                  <option value="2">Term 2</option>
                  <option value="3">Term 3</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">Total Weeks</label>
                <input
                  type="number"
                  value={totalWeeks}
                  onChange={(e) => setTotalWeeks(parseInt(e.target.value) || 13)}
                  className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-gray-400"
                  min="1"
                  max="20"
                />
              </div>
            </div>

            {/* Week Topics */}
            <div className="mt-6 border-t border-gray-200 pt-4">
              <h3 className="text-lg font-semibold text-gray-800 mb-3">Week Topics</h3>
              <p className="text-sm text-gray-500 mb-3">
                Enter the topic for each week. Assessment weeks will be marked automatically.
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {Array.from({ length: totalWeeks }, (_, i) => {
                  const week = i + 1;
                  const isAssessment = assessmentWeeks.includes(week);
                  return (
                    <div key={week} className="p-3 rounded-lg border border-gray-200 bg-white">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-gray-700">
                          Week {week}
                          {isAssessment && (
                            <span className="ml-2 text-xs bg-gray-200 text-gray-700 px-2 py-0.5 rounded-full">Test</span>
                          )}
                        </span>
                        {isAssessment && (
                          <span className="text-xs text-gray-500">(Assessment week)</span>
                        )}
                      </div>
                      {isAssessment ? (
                        <input
                          type="text"
                          value={testTopics[week] || `Assessment - Week ${week}`}
                          onChange={(e) => updateTestTopic(week, e.target.value)}
                          placeholder="Enter test topic"
                          className="mt-1 w-full px-3 py-1 border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-gray-400 text-sm"
                        />
                      ) : (
                        <>
                          <input
                            type="text"
                            value={weekTopics[week] || ""}
                            onChange={(e) => updateWeekTopic(week, e.target.value)}
                            placeholder={`Enter topic for Week ${week}`}
                            list={curriculumTopics.length > 0 ? `scheme-topics-${week}` : undefined}
                            className="mt-1 w-full px-3 py-1 border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-gray-400 text-sm"
                          />
                          {curriculumTopics.length > 0 && <datalist id={`scheme-topics-${week}`}>{curriculumTopics.map((item) => <option key={item} value={item} />)}</datalist>}
                          {curriculum === "cbc" && (
                            <input
                              type="text"
                              value={weekSubtopics[week] || ""}
                              onChange={(e) => updateWeekSubtopic(week, e.target.value)}
                              placeholder="Enter sub-topic"
                              className="mt-1 w-full px-3 py-1 border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-gray-400 text-sm"
                            />
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Assessment Weeks */}
            <div className="mt-6 border-t border-gray-200 pt-4">
              <h3 className="text-lg font-semibold text-gray-800 mb-3">Select Assessment Weeks</h3>
              <p className="text-sm text-gray-500 mb-3">
                Add weeks that will have tests or assessments
              </p>

              <div className="flex gap-2">
                <input
                  type="number"
                  value={newAssessmentWeek}
                  onChange={(e) => setNewAssessmentWeek(e.target.value)}
                  placeholder={`Week (1-${totalWeeks})`}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-gray-400"
                  min="1"
                  max={totalWeeks}
                />
                <button
                  onClick={addAssessmentWeek}
                  className="bg-gray-200 text-gray-700 px-4 py-2 rounded-md hover:bg-gray-300 flex items-center gap-1"
                >
                  <PlusIcon className="w-4 h-4" /> Add
                </button>
              </div>

              {assessmentWeeks.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {assessmentWeeks.map((week) => (
                    <span key={week} className="bg-gray-100 text-gray-700 px-3 py-1 rounded-full text-sm flex items-center gap-2">
                      Week {week}
                      <button
                        onClick={() => removeAssessmentWeek(week)}
                        className="text-gray-400 hover:text-gray-600"
                      >
                        ✕
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-6">
              <button
                onClick={generateScheme}
                disabled={isGenerating || profileLoading || !registeredGrades.length || !registeredSubjects.length || !gradeOptions.length}
                className="bg-gray-800 text-white px-6 py-2 rounded-md hover:bg-gray-700 disabled:opacity-50"
              >
                {isGenerating ? "Generating..." : "Generate Scheme"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )}
    </WorkspaceShell>;
}
