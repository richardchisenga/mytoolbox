import Link from 'next/link'
import ScrollReveal from './components/ScrollReveal'
import {
  AcademicCapIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  BookOpenIcon,
  CalendarDaysIcon,
  ClipboardDocumentCheckIcon,
  DocumentTextIcon,
  LightBulbIcon,
  PencilSquareIcon,
  PresentationChartLineIcon,
  SparklesIcon,
} from '@heroicons/react/24/outline'

const tools = [
  {
    number: '01',
    title: 'Lesson plans',
    description: 'Build structured, curriculum-aware lesson plans from the topic you are teaching.',
    href: '/generate',
    icon: BookOpenIcon,
    note: 'CBC & OBC',
  },
  {
    number: '02',
    title: 'Schemes of work',
    description: 'Organise a term of teaching into a clear scheme that is easy to review and print.',
    href: '/schemes',
    icon: CalendarDaysIcon,
    note: 'Term planning',
  },
  {
    number: '03',
    title: 'Weekly forecasts',
    description: 'Prepare the week ahead with a structured forecast for your classroom.',
    href: '/weekly-forecast',
    icon: PresentationChartLineIcon,
    note: 'Weekly view',
  },
  {
    number: '04',
    title: 'Records of work',
    description: 'Keep a clear record of the work covered as your lessons progress.',
    href: '/record-of-work',
    icon: DocumentTextIcon,
    note: 'Class records',
  },
  {
    number: '05',
    title: 'Assessments',
    description: 'Prepare classroom tests and assessments around the topics your learners study.',
    href: '/assessments',
    icon: ClipboardDocumentCheckIcon,
    note: 'Test creation',
  },
  {
    number: '06',
    title: 'Lesson notes',
    description: 'Keep your teaching notes and reference materials together in one place.',
    href: '/notes',
    icon: PencilSquareIcon,
    note: 'Your resources',
  },
]

function BrandMark({ light = false }: { light?: boolean }) {
  return (
    <span className={`brand-mark ${light ? 'brand-mark-light' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 40 40" fill="none">
        <path d="M6.5 10.5c5.1-2.1 9.7-1.4 13.5 2v20c-3.8-3.4-8.4-4.1-13.5-2v-20Z" fill="currentColor" opacity=".96" />
        <path d="M33.5 10.5c-5.1-2.1-9.7-1.4-13.5 2v20c3.8-3.4 8.4-4.1 13.5-2v-20Z" fill="currentColor" opacity=".62" />
        <path d="M20 12.5v20" stroke="#FFF8E1" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M12 17.5c2 .1 3.7.7 5.1 1.7M28 17.5c-2 .1-3.7.7-5.1 1.7" stroke="#FFF8E1" strokeWidth="1.25" strokeLinecap="round" opacity=".8" />
      </svg>
    </span>
  )
}

export default function Home() {
  return (
    <div className="site-page">
      <ScrollReveal />
      <header className="site-header">
        <div className="site-container site-header-inner">
          <Link href="/" className="site-brand" aria-label="MyToolbox home">
            <BrandMark />
            <span className="site-brand-name">mytoolbox</span>
            <span className="site-brand-caption">FOR TEACHERS</span>
          </Link>
          <nav className="site-nav" aria-label="Main navigation">
            <a href="#how-it-works">How it works</a>
            <a href="#tools">Tools</a>
            <Link href="/pricing">Pricing</Link>
          </nav>
          <div className="site-header-actions">
            <Link href="/login" className="site-login">Log in</Link>
            <Link href="/register" className="site-button site-button-dark">Start for free <ArrowUpRightIcon className="site-button-icon" /></Link>
          </div>
        </div>
      </header>

      <main>
        <section className="site-hero">
          <div className="site-container site-hero-grid">
            <div className="site-hero-copy">
              <div className="site-eyebrow"><span className="site-eyebrow-dot" /> MADE FOR THE WORK TEACHERS DO</div>
              <h1>Less time planning.<br /><em>More time teaching.</em></h1>
              <p className="site-hero-lede">
                Your teaching documents, organised in one place. Create lesson plans, schemes of work, weekly forecasts and assessments for the Zambian classroom.
              </p>
              <div className="site-hero-actions">
                <Link href="/register" className="site-button site-button-accent">Create your free account <ArrowRightIcon className="site-button-icon" /></Link>
                <Link href="/login" className="site-text-link">I already have an account</Link>
              </div>
              <div className="site-hero-assurances">
                <span><span className="assurance-check">✓</span> CBC and OBC support</span>
                <span><span className="assurance-check">✓</span> Edit and review your work</span>
                <span><span className="assurance-check">✓</span> Export and print</span>
              </div>
            </div>

            <div className="site-hero-visual" aria-label="Preview of a MyToolbox lesson plan">
              <div className="preview-orbit preview-orbit-one" />
              <div className="preview-orbit preview-orbit-two" />
              <div className="preview-note preview-note-top">
                <span className="preview-note-icon"><SparklesIcon /></span>
                <span><strong>A clearer way to plan</strong><small>One workspace for your term</small></span>
              </div>
              <div className="lesson-preview">
                <div className="lesson-preview-topline">
                  <span className="lesson-preview-brand"><BrandMark /> mytoolbox</span>
                  <span className="lesson-preview-status"><span /> DRAFT PREVIEW</span>
                </div>
                <div className="lesson-preview-rule" />
                <div className="lesson-preview-heading">
                  <span>TEACHING &amp; LEARNING</span>
                  <h2>Lesson plan</h2>
                  <p>A practical starting point for your next class.</p>
                </div>
                <div className="lesson-preview-meta">
                  <div><small>GRADE / FORM</small><strong>Grade 6</strong></div>
                  <div><small>SUBJECT</small><strong>Mathematics</strong></div>
                  <div><small>CURRICULUM</small><strong>CBC</strong></div>
                  <div><small>TERM</small><strong>Term 3</strong></div>
                </div>
                <div className="lesson-preview-topic">
                  <small>TOPIC</small>
                  <strong>Fractions</strong>
                  <span>Adding fractions with different denominators</span>
                </div>
                <div className="lesson-preview-section-title"><span>LESSON DEVELOPMENT</span><i /></div>
                <div className="lesson-preview-table">
                  <div className="lesson-preview-table-head"><span>STAGE</span><span>TEACHING FOCUS</span></div>
                  <div><b>01</b><span>Connect prior knowledge</span></div>
                  <div><b>02</b><span>Explore the new concept</span></div>
                  <div><b>03</b><span>Practise and check understanding</span></div>
                </div>
                <div className="lesson-preview-bottom"><span><span className="preview-bottom-dot" /> Ready for your review</span><span>PDF / PRINT</span></div>
              </div>
              <div className="preview-note preview-note-bottom">
                <span className="preview-note-check">✓</span>
                <span><strong>Your work stays yours</strong><small>Review, adjust and make it your own</small></span>
              </div>
            </div>
          </div>
          <div className="site-container site-hero-footnote">
            <span>BUILT FOR ZAMBIAN TEACHERS</span>
            <span className="site-footnote-line" />
            <span>Plan with purpose. Teach with confidence.</span>
          </div>
        </section>

        <section className="site-proof-strip">
          <div className="site-container site-proof-grid">
            <div className="site-proof-intro" data-scroll-reveal>The everyday work of teaching,<br /><strong>brought together.</strong></div>
            <div className="site-proof-item" data-scroll-reveal data-reveal-delay="1"><BookOpenIcon /><span><strong>Curriculum-aware</strong><small>CBC &amp; OBC workflows</small></span></div>
            <div className="site-proof-item" data-scroll-reveal data-reveal-delay="2"><DocumentTextIcon /><span><strong>Practical documents</strong><small>Designed for real classrooms</small></span></div>
            <div className="site-proof-item" data-scroll-reveal data-reveal-delay="3"><ArrowUpRightIcon /><span><strong>Ready to take with you</strong><small>Review, export and print</small></span></div>
          </div>
        </section>

        <section className="site-section site-how" id="how-it-works">
          <div className="site-container">
            <div className="site-section-heading" data-scroll-reveal>
              <div>
                <div className="site-eyebrow">A SIMPLE WORKFLOW</div>
                <h2>From a teaching topic<br /><em>to a plan you can use.</em></h2>
              </div>
              <p>Start with what you are teaching. Build the documents you need, then review them and make them fit your learners and your school.</p>
            </div>
            <div className="site-steps">
              <div className="site-step" data-scroll-reveal data-reveal-delay="1">
                <div className="site-step-number">01</div>
                <div className="site-step-icon"><AcademicCapIcon /></div>
                <h3>Choose your content</h3>
                <p>Select your curriculum, grade or form, subject and topic.</p>
                <span className="site-step-foot">START WITH YOUR CLASS</span>
              </div>
              <div className="site-step-connector"><ArrowRightIcon /></div>
              <div className="site-step" data-scroll-reveal data-reveal-delay="2">
                <div className="site-step-number">02</div>
                <div className="site-step-icon"><SparklesIcon /></div>
                <h3>Create a first draft</h3>
                <p>Use MyToolbox to help prepare a structured teaching document.</p>
                <span className="site-step-foot">MAKE A WORKING DRAFT</span>
              </div>
              <div className="site-step-connector"><ArrowRightIcon /></div>
              <div className="site-step" data-scroll-reveal data-reveal-delay="3">
                <div className="site-step-number">03</div>
                <div className="site-step-icon"><LightBulbIcon /></div>
                <h3>Review and use it</h3>
                <p>Check the details, make changes and export your document.</p>
                <span className="site-step-foot">YOUR CLASS, YOUR JUDGEMENT</span>
              </div>
            </div>
          </div>
        </section>

        <section className="site-section site-tools-section" id="tools">
          <div className="site-container">
            <div className="site-section-heading site-tools-heading" data-scroll-reveal>
              <div>
                <div className="site-eyebrow">YOUR TEACHING TOOLKIT</div>
                <h2>Everything for the term.<br /><em>All in one workspace.</em></h2>
              </div>
              <p>Move between the documents that support your teaching. Start with one tool and add the others as your planning takes shape.</p>
            </div>
            <div className="site-tools-grid">
              {tools.map((tool, index) => {
                const Icon = tool.icon
                return (
                  <Link href={tool.href} key={tool.number} className="site-tool-card" data-scroll-reveal data-reveal-delay={String((index % 3) + 1)}>
                    <div className="site-tool-card-top"><span>{tool.number}</span><span className="site-tool-arrow"><ArrowUpRightIcon /></span></div>
                    <div className="site-tool-icon"><Icon /></div>
                    <h3>{tool.title}</h3>
                    <p>{tool.description}</p>
                    <div className="site-tool-card-bottom"><span>{tool.note}</span><span>Explore tool <ArrowRightIcon /></span></div>
                  </Link>
                )
              })}
            </div>
          </div>
        </section>

        <section className="site-workflow-band">
          <div className="site-container site-workflow-inner" data-scroll-reveal>
            <div>
              <div className="site-eyebrow site-eyebrow-light">A LITTLE MORE ORDER IN YOUR DAY</div>
              <h2>Keep your planning moving.<br /><em>Keep your focus on learners.</em></h2>
              <p>Whether you are preparing tomorrow’s lesson or mapping out a term, your teaching workspace is ready when you are.</p>
            </div>
            <div className="site-workflow-actions">
              <Link href="/register" className="site-button site-button-accent">Get started <ArrowRightIcon className="site-button-icon" /></Link>
              <Link href="/pricing" className="site-workflow-link">View plans and pricing</Link>
            </div>
            <div className="site-workflow-decoration" aria-hidden="true"><span /><span /><span /></div>
          </div>
        </section>

        <section className="site-faq site-section">
          <div className="site-container site-faq-grid">
            <div data-scroll-reveal>
              <div className="site-eyebrow">GOOD TO KNOW</div>
              <h2>Made for the<br /><em>Zambian classroom.</em></h2>
              <p className="site-faq-intro">A practical teaching workspace that supports the way you plan, prepare and keep records.</p>
            </div>
            <div className="site-faq-list">
              <div data-scroll-reveal><strong>Can I use CBC and OBC?</strong><p>Yes. The lesson planning workflow includes both the Competence-Based Curriculum and the Outcome-Based Curriculum.</p></div>
              <div data-scroll-reveal data-reveal-delay="1"><strong>Can I edit what I create?</strong><p>Yes. Treat each generated document as a draft, review the content and adjust it for your class.</p></div>
              <div data-scroll-reveal data-reveal-delay="2"><strong>Can I keep my documents?</strong><p>Your account brings your saved teaching work together so you can return to it from your workspace.</p></div>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="site-container">
          <div className="site-footer-main" data-scroll-reveal>
            <Link href="/" className="site-brand site-brand-footer"><BrandMark light /><span className="site-brand-name">mytoolbox</span></Link>
            <p>A thoughtful workspace for the people shaping tomorrow.</p>
            <div className="site-footer-links"><Link href="/pricing">Pricing</Link><Link href="/login">Log in</Link><Link href="/register">Create account</Link><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link></div>
          </div>
          <div className="site-footer-bottom"><span>© {new Date().getFullYear()} MyToolbox</span><span>Made for teachers in Zambia.</span></div>
        </div>
      </footer>
    </div>
  )
}
