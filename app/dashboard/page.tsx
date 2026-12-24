"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AcademicCapIcon,
  ArrowRightIcon,
  ArrowTopRightOnSquareIcon,
  BookOpenIcon,
  CalendarDaysIcon,
  ChartBarSquareIcon,
  ClipboardDocumentCheckIcon,
  DocumentTextIcon,
  FolderOpenIcon,
  PencilSquareIcon,
  PlusIcon,
  PresentationChartLineIcon,
  SparklesIcon,
} from "@heroicons/react/24/outline";

const navigation = [
  { label: "Overview", href: "/dashboard", icon: ChartBarSquareIcon },
  { label: "Lesson plans", href: "/generate", icon: BookOpenIcon },
  { label: "Schemes of work", href: "/schemes", icon: CalendarDaysIcon },
  { label: "Weekly forecast", href: "/weekly-forecast", icon: PresentationChartLineIcon },
  { label: "Records of work", href: "/record-of-work", icon: DocumentTextIcon },
  { label: "Assessments", href: "/assessments", icon: ClipboardDocumentCheckIcon },
  { label: "Lesson notes", href: "/notes", icon: PencilSquareIcon },
];

const tools = [
  {
    title: "Lesson plans",
    description: "Prepare a lesson around your grade, subject and topic.",
    href: "/generate",
    icon: BookOpenIcon,
    action: "Create a lesson",
  },
  {
    title: "Schemes of work",
    description: "Map out teaching content across the school term.",
    href: "/schemes",
    icon: CalendarDaysIcon,
    action: "Build a scheme",
  },
  {
    title: "Weekly forecasts",
    description: "Set out the teaching and learning planned for the week.",
    href: "/weekly-forecast",
    icon: PresentationChartLineIcon,
    action: "Prepare a forecast",
  },
  {
    title: "Records of work",
    description: "Keep track of the content covered with your class.",
    href: "/record-of-work",
    icon: DocumentTextIcon,
    action: "Open records",
  },
  {
    title: "Assessments",
    description: "Create tests and classroom assessments for your learners.",
    href: "/assessments",
    icon: ClipboardDocumentCheckIcon,
    action: "Create an assessment",
  },
  {
    title: "Lesson notes",
    description: "Store and organise notes and teaching resources.",
    href: "/notes",
    icon: FolderOpenIcon,
    action: "View your notes",
  },
];

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 40 40" fill="none">
        <path d="M6.5 10.5c5.1-2.1 9.7-1.4 13.5 2v20c-3.8-3.4-8.4-4.1-13.5-2v-20Z" fill="currentColor" opacity=".96" />
        <path d="M33.5 10.5c-5.1-2.1-9.7-1.4-13.5 2v20c3.8-3.4 8.4-4.1 13.5-2v-20Z" fill="currentColor" opacity=".62" />
        <path d="M20 12.5v20" stroke="#FFF8E1" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function safeArray(value: any): any[] {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.assessments)) return value.assessments;
  if (Array.isArray(value?.data)) return value.data;
  return [];
}

function shortDate(value: string | undefined) {
  if (!value) return "Saved";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Saved";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [lessons, setLessons] = useState<any[]>([]);
  const [stats, setStats] = useState({ lessons: 0, schemes: 0, assessments: 0 });

  useEffect(() => {
    const fetchDashboardData = async () => {
      const token = localStorage.getItem("token");
      if (!token) {
        router.push("/login");
        return;
      }

      const api = process.env.NEXT_PUBLIC_API_URL || "";
      const headers = { Authorization: `Bearer ${token}` };

      try {
        const userResponse = await fetch(`${api}/api/auth/me`, { headers });
        if (!userResponse.ok) {
          localStorage.removeItem("token");
          router.push("/login");
          return;
        }

        const userData = await userResponse.json();
        setUser(userData);

        const [lessonsResponse, schemesResponse, assessmentsResponse] = await Promise.all([
          fetch(`${api}/api/lessons/mine`, { headers }),
          fetch(`${api}/api/schemes/mine`, { headers }),
          fetch(`${api}/api/assessments`, { headers }),
        ]);

        const [lessonData, schemeData, assessmentData] = await Promise.all([
          lessonsResponse.ok ? lessonsResponse.json() : Promise.resolve([]),
          schemesResponse.ok ? schemesResponse.json() : Promise.resolve([]),
          assessmentsResponse.ok ? assessmentsResponse.json() : Promise.resolve([]),
        ]);

        const userLessons = safeArray(lessonData);
        const userSchemes = safeArray(schemeData);
        const userAssessments = safeArray(assessmentData);

        setLessons(userLessons.slice(0, 5));
        setStats({
          lessons: userLessons.length,
          schemes: userSchemes.length,
          assessments: userAssessments.length,
        });
      } catch (error) {
        console.error("Failed to fetch dashboard data:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchDashboardData();
  }, [router]);

  const logout = () => {
    localStorage.removeItem("token");
    router.push("/login");
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-cream">
        <div className="text-center">
          <div className="w-10 h-10 border-[3px] border-primary border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="mt-4 text-sm text-gray-500">Opening your workspace…</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  const firstName = user.fullName?.trim()?.split(/\s+/)[0] || "Teacher";
  const initials = (user.fullName || "T")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part: string) => part[0])
    .join("")
    .toUpperCase();

  const statCards = [
    { label: "Lesson plans", value: stats.lessons, icon: BookOpenIcon },
    { label: "Schemes of work", value: stats.schemes, icon: CalendarDaysIcon },
    { label: "Assessments", value: stats.assessments, icon: ClipboardDocumentCheckIcon },
    { label: "Curriculum options", value: "CBC / OBC", icon: AcademicCapIcon },
  ];

  return (
    <div className="dash-page">
      <aside className="dash-sidebar">
        <Link href="/dashboard" className="dash-brand">
          <BrandMark />
          <span><strong>mytoolbox</strong><small>YOUR TEACHING WORKSPACE</small></span>
        </Link>

        <div className="dash-nav-label">WORKSPACE</div>
        <nav className="dash-nav" aria-label="Workspace navigation">
          {navigation.slice(0, 1).map((item) => {
            const Icon = item.icon;
            return <Link href={item.href} key={item.href} className="active"><Icon />{item.label}</Link>;
          })}
        </nav>

        <div className="dash-nav-label">TEACHING TOOLS</div>
        <nav className="dash-nav" aria-label="Teaching tools">
          {navigation.slice(1).map((item) => {
            const Icon = item.icon;
            return <Link href={item.href} key={item.href}><Icon />{item.label}</Link>;
          })}
        </nav>

        <div className="dash-nav-label">ACCOUNT</div>
        <nav className="dash-nav">
          <Link href="/profile"><AcademicCapIcon />Profile settings</Link>
          <Link href="/pricing"><SparklesIcon />Plans &amp; pricing</Link>
        </nav>

        <div className="dash-sidebar-bottom">
          <strong>Ready for your next lesson?</strong>
          <p>Start with a topic and build a plan you can review and make your own.</p>
          <Link href="/generate">Create a lesson plan <ArrowRightIcon className="inline w-3 h-3" /></Link>
        </div>
      </aside>

      <div className="dash-main">
        <header className="dash-topbar">
          <div className="dash-breadcrumb">MyToolbox <span className="mx-2 text-gray-300">/</span> <strong>Overview</strong></div>
          <div className="dash-topbar-right">
            <span>{user.school || "Your teaching workspace"}</span>
            <div className="dash-profile-chip">
              <span className="dash-avatar">{initials}</span>
              <span className="dash-profile-name">{user.fullName}</span>
            </div>
            <button onClick={logout} className="dash-logout">Log out</button>
          </div>
        </header>

        <nav className="dash-mobile-nav" aria-label="Mobile workspace navigation">
          <Link href="/dashboard" className="active">Overview</Link>
          <Link href="/generate">Lesson plans</Link>
          <Link href="/schemes">Schemes</Link>
          <Link href="/weekly-forecast">Weekly forecast</Link>
          <Link href="/record-of-work">Records</Link>
          <Link href="/assessments">Assessments</Link>
          <Link href="/notes">Notes</Link>
        </nav>

        <main className="dash-content">
          <section className="dash-welcome">
            <div>
              <div className="dash-overline">YOUR TEACHING DESK</div>
              <h1>Good to see you, {firstName}.</h1>
              <p>{user.school ? `${user.school} · ` : ""}Let’s make space for what matters most: your learners.</p>
            </div>
            <div className="dash-welcome-actions">
              <Link href="/schemes" className="dash-action-secondary"><CalendarDaysIcon /> New scheme</Link>
              <Link href="/generate" className="dash-action-primary"><PlusIcon /> New lesson plan</Link>
            </div>
          </section>

          <section className="dash-highlight">
            <div className="dash-highlight-copy">
              <div className="dash-highlight-label"><SparklesIcon /> PLAN WITH PURPOSE</div>
              <h2>Your next lesson starts with one topic.</h2>
              <p>Choose your curriculum, class and subject. Build a structured first draft, then review it and shape it for your learners.</p>
            </div>
            <Link href="/generate" className="dash-highlight-link">Start planning <ArrowRightIcon /></Link>
            <div className="dash-highlight-decoration" aria-hidden="true" />
          </section>

          <div className="dash-section-title">
            <div><h2>Your workspace at a glance</h2><p>A snapshot of the documents you have saved here.</p></div>
            <Link href="/pricing">View account plans</Link>
          </div>

          <section className="dash-stats" aria-label="Workspace summary">
            {statCards.map((stat) => {
              const Icon = stat.icon;
              return (
                <div className="dash-stat" key={stat.label}>
                  <span className="dash-stat-icon"><Icon /></span>
                  <span><strong>{stat.value}</strong><small>{stat.label}</small></span>
                </div>
              );
            })}
          </section>

          <div className="dash-section-title">
            <div><h2>Your teaching tools</h2><p>Choose what you need to prepare next.</p></div>
          </div>

          <section className="dash-tools-grid">
            {tools.map((tool) => {
              const Icon = tool.icon;
              return (
                <Link href={tool.href} className="dash-tool-card" key={tool.title}>
                  <div className="dash-tool-head"><span><Icon /></span><span><ArrowTopRightOnSquareIcon /></span></div>
                  <h3>{tool.title}</h3>
                  <p>{tool.description}</p>
                  <div className="dash-tool-link">{tool.action} <ArrowRightIcon /></div>
                </Link>
              );
            })}
          </section>

          <section className="dash-bottom-grid">
            <div className="dash-panel">
              <div className="dash-panel-heading">
                <h2>Recently saved lesson plans</h2>
                <Link href="/dashboard/lessons">View all lessons <ArrowRightIcon className="inline w-3 h-3" /></Link>
              </div>
              {lessons.length === 0 ? (
                <div className="dash-empty">
                  You have not saved a lesson plan yet.<br />
                  <Link href="/generate">Create your first lesson plan <ArrowRightIcon className="inline w-3 h-3" /></Link>
                </div>
              ) : (
                lessons.map((lesson) => (
                  <div className="dash-lesson-row" key={lesson.id}>
                    <div className="dash-lesson-leading">
                      <span className="dash-lesson-icon"><BookOpenIcon /></span>
                      <span className="dash-lesson-copy">
                        <strong>{lesson.title || lesson.topic || "Untitled lesson plan"}</strong>
                        <small>{[lesson.grade, lesson.subject].filter(Boolean).join(" · ") || "Lesson plan"}</small>
                      </span>
                    </div>
                    <div className="dash-lesson-meta">
                      <span>{shortDate(lesson.createdAt || lesson.date)}</span>
                      <button aria-label={`Open ${lesson.title || lesson.topic || "lesson plan"}`} onClick={() => router.push(`/dashboard/lessons/${lesson.id}`)}><PencilSquareIcon /></button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="dash-panel">
              <div className="dash-panel-heading"><h2>Quick access</h2></div>
              <div className="dash-quick-actions">
                <Link href="/notes"><FolderOpenIcon /> Upload or organise notes</Link>
                <Link href="/assessments"><ClipboardDocumentCheckIcon /> Create a class assessment</Link>
                <Link href="/weekly-forecast"><PresentationChartLineIcon /> Prepare your weekly forecast</Link>
                <Link href="/record-of-work"><DocumentTextIcon /> Update record of work</Link>
                <Link href="/pricing"><SparklesIcon /> Manage your plan</Link>
              </div>
            </div>
          </section>

          <div className="dash-footer-note">MyToolbox · A practical teaching workspace for Zambia</div>
        </main>
      </div>
    </div>
  );
}
