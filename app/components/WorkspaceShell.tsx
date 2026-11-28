"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";

type WorkspaceShellProps = {
  active?: string;
  children: ReactNode;
};

const navigation = [
  { label: "Overview", href: "/dashboard", short: "OV", group: "Workspace" },
  { label: "Create a lesson", href: "/generate", short: "CL", group: "Workspace" },
  { label: "Generate term lessons", href: "/generate-term", short: "GT", group: "Workspace" },
  { label: "My lessons", href: "/dashboard/lessons", short: "ML", group: "Workspace" },
  { label: "Schemes of work", href: "/schemes", short: "SW", group: "Planning" },
  { label: "Weekly forecast", href: "/weekly-forecast", short: "WF", group: "Planning" },
  { label: "Record of work", href: "/record-of-work", short: "RW", group: "Planning" },
  { label: "Assessments", href: "/assessments", short: "AS", group: "Resources" },
  { label: "Teaching notes", href: "/notes", short: "TN", group: "Resources" },
  { label: "Profile", href: "/profile", short: "PR", group: "Account" },
  { label: "Admin console", href: "/admin", short: "AD", group: "Account" },
  { label: "Syllabus import centre", href: "/admin/curriculum-import", short: "SI", group: "Account" },
];

function isActivePath(pathname: string, href: string) {
  if (href === "/dashboard") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function WorkspaceShell({ active, children }: WorkspaceShellProps) {
  const pathname = usePathname() || "/dashboard";
  const router = useRouter();
  const activeHref = active || navigation.find((item) => isActivePath(pathname, item.href))?.href || "/dashboard";
  const activeItem = navigation.find((item) => item.href === activeHref);

  const signOut = () => {
    localStorage.removeItem("token");
    router.push("/login");
  };

  const groups = ["Workspace", "Planning", "Resources", "Account"];

  return (
    <div className="workspace-page">
      <aside className="workspace-sidebar" aria-label="Main navigation">
        <Link href="/dashboard" className="workspace-brand">
          <span className="workspace-brand-mark" aria-hidden="true">M</span>
          <span className="workspace-brand-copy">
            <strong>mytoolbox</strong>
            <small>TEACHING WORKSPACE</small>
          </span>
        </Link>

        {groups.map((group) => (
          <div className="workspace-nav-group" key={group}>
            <p className="workspace-nav-label">{group}</p>
            <nav className="workspace-nav">
              {navigation.filter((item) => item.group === group).map((item) => {
                const selected = activeHref === item.href || (item.href === "/dashboard/lessons" && pathname.startsWith("/dashboard/lessons/"));
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`workspace-nav-link${selected ? " active" : ""}`}
                    aria-current={selected ? "page" : undefined}
                  >
                    <span className="workspace-nav-icon" aria-hidden="true">{item.short}</span>
                    <span>{item.label}</span>
                    {selected && <span className="workspace-nav-indicator" aria-hidden="true" />}
                  </Link>
                );
              })}
            </nav>
          </div>
        ))}

        <div className="workspace-sidebar-note">
          <span className="workspace-note-mark" aria-hidden="true">✦</span>
          <strong>Make teaching easier.</strong>
          <p>Plan, prepare and keep your classroom work organised.</p>
          <Link href="/">Visit website <span aria-hidden="true">↗</span></Link>
        </div>
      </aside>

      <div className="workspace-main">
        <header className="workspace-topbar">
          <div className="workspace-topbar-heading">
            <span>MYTOOLBOX <i>/</i> WORKSPACE</span>
            <strong>{activeItem?.label || "Teaching workspace"}</strong>
          </div>
          <div className="workspace-topbar-actions">
            <span className="workspace-status"><i /> Ready to plan</span>
            <span className="workspace-topbar-divider" />
            <span className="workspace-avatar">MT</span>
            <button type="button" className="workspace-signout" onClick={signOut}>Sign out</button>
          </div>
        </header>

        <nav className="workspace-mobile-nav" aria-label="Quick navigation">
          {navigation.slice(0, 8).map((item) => {
            const selected = activeHref === item.href || (item.href === "/dashboard/lessons" && pathname.startsWith("/dashboard/lessons/"));
            return (
              <Link key={item.href} href={item.href} className={selected ? "active" : ""}>
                <span>{item.short}</span>{item.label}
              </Link>
            );
          })}
        </nav>

        <div className="workspace-content">{children}</div>
      </div>
    </div>
  );
}
