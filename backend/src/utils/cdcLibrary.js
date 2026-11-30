const fs = require('fs');
const path = require('path');

const CDC_BASE = 'https://library.cdcrepository.info';
const MINISTRY_BASE = 'https://www.edu.gov.zm';
const MINISTRY_CDC_PAGE = `${MINISTRY_BASE}/?page_id=8082`;
const MINISTRY_DCD_INDEX = `${MINISTRY_BASE}/?page_id=1142`;
const CACHE_DIR = path.join(__dirname, '..', 'data', 'curriculum', '.cdc-cache');
const CACHE_TTL_MS = 1000 * 60 * 60 * 24;
let pdfParse = null;
// Some CDC resource pages are catalog entries without a downloadable file.
// Remember those IDs for this server process so repeated curriculum lookups
// do not emit the same warning over and over.
const noDownloadableResourceIds = new Set();
try { pdfParse = require('pdf-parse'); } catch { pdfParse = null; }

function normalise(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}
function cleanHtml(value) {
  return String(value || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/\s+/g, ' ')
    .trim();
}
function safeName(value) {
  return normalise(value).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'all';
}
function cachePath(name) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  return path.join(CACHE_DIR, `${safeName(name)}.json`);
}
function readCache(name) {
  try {
    const file = cachePath(name);
    if (!fs.existsSync(file)) return null;
    const stat = fs.statSync(file);
    if (Date.now() - stat.mtimeMs > CACHE_TTL_MS) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { return null; }
}
function writeCache(name, value) {
  try { fs.writeFileSync(cachePath(name), JSON.stringify(value)); } catch {}
  return value;
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'MyToolbox-CBC-Curriculum/1.0' },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`CDC HTTP ${response.status}`);
  return response.text();
}

function gradeQuery(grade) {
  const v = normalise(grade);
  const gm = v.match(/^grade\s*(\d+)$/);
  const fm = v.match(/^form\s*(\d+)$/);
  if (gm) return { level: 'primary', grade: `g${gm[1]}` };
  if (fm) return { level: 'secondary', grade: `f${fm[1]}` };
  return null;
}

function subjectAliases(subject) {
  const s = normalise(subject);
  const aliases = {
    'english': ['english language'],
    'ict': ['information and communication technology'],
    'information technology': ['information and communication technology'],
    'physical education and sport': ['physical education'],
    'physical education and sports': ['physical education'],
    'design and technology studies': ['design and technology'],
    'mathematics i': ['mathematics'],
    'mathematics ii': ['mathematics'],
    'musical arts education': ['music'],
    'agriculture science': ['agricultural science']
  };
  return [s, ...(aliases[s] || [])];
}

function extractLinks(html) {
  const links = [];
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) links.push({ href: m[1], text: cleanHtml(m[2]) });
  return links;
}

async function getSubjectCatalog({ grade } = {}) {
  const g = gradeQuery(grade);
  if (!g) return [];
  const key = `subject-catalog-${g.level}-${g.grade}`;
  const cached = readCache(key);
  if (cached) return cached;
  const html = await fetchText(`${CDC_BASE}/browse.php?grade=${encodeURIComponent(g.grade)}&level=${encodeURIComponent(g.level)}`);
  const links = extractLinks(html);
  const subjects = [];
  for (const link of links) {
    if (/(?:\?|&)subject=\d+/i.test(link.href) && link.text) subjects.push(link.text);
  }
  return writeCache(key, [...new Set(subjects)].sort((a,b)=>a.localeCompare(b)));
}

async function getSubjectIds({ grade, subject }) {
  const g = gradeQuery(grade);
  if (!g) return [];
  const key = `subject-map-${g.level}-${g.grade}`;
  const cached = readCache(key);
  if (cached) return cached[normalise(subject)] || [];
  const url = `${CDC_BASE}/browse.php?grade=${encodeURIComponent(g.grade)}&level=${encodeURIComponent(g.level)}`;
  const html = await fetchText(url);
  const links = extractLinks(html);
  const map = {};
  for (const link of links) {
    const match = link.href.match(/(?:\?|&)subject=(\d+)/i);
    if (!match || !link.text) continue;
    map[normalise(link.text)] = map[normalise(link.text)] || [];
    if (!map[normalise(link.text)].includes(match[1])) map[normalise(link.text)].push(match[1]);
  }
  writeCache(key, map);
  const wanted = subjectAliases(subject);
  return wanted.flatMap((name) => map[name] || []).filter((v, i, a) => a.indexOf(v) === i);
}

function parseResourceCards(html, requestedSubject = '') {
  const links = extractLinks(html);
  const out = [];
  for (const link of links) {
    const m = link.href.match(/resource\.php\?id=(\d+)/i);
    if (!m || !link.text) continue;
    const title = link.text;
    const low = normalise(title);
    if (requestedSubject) {
      const aliases = subjectAliases(requestedSubject);
      if (!aliases.some((a) => low.includes(a))) continue;
    }
    out.push({ id: m[1], title, url: `${CDC_BASE}/resource.php?id=${m[1]}` });
  }
  return out.filter((r, i, a) => a.findIndex(x => x.id === r.id) === i);
}

async function listCDCResources({ grade, subject, term = '' } = {}) {
  const g = gradeQuery(grade);
  if (!g || !subject) return [];
  const cacheKey = `resources-${g.level}-${g.grade}-${safeName(subject)}-${safeName(term || 'all')}`;
  const cached = readCache(cacheKey);
  if (cached) return cached;

  let subjectIds = [];
  try { subjectIds = await getSubjectIds({ grade, subject }); } catch (error) {
    console.warn(`⚠️ CDC subject map failed: ${error.message}`);
  }

  const pages = [];
  if (subjectIds.length) {
    for (const subjectId of subjectIds.slice(0, 3)) {
      let url = `${CDC_BASE}/browse.php?grade=${encodeURIComponent(g.grade)}&level=${encodeURIComponent(g.level)}&subject=${encodeURIComponent(subjectId)}`;
      if (term) url += `&term=${encodeURIComponent(String(term).replace(/^term\s*/i, ''))}`;
      pages.push(url);
    }
  } else {
    let url = `${CDC_BASE}/browse.php?grade=${encodeURIComponent(g.grade)}&level=${encodeURIComponent(g.level)}`;
    if (term) url += `&term=${encodeURIComponent(String(term).replace(/^term\s*/i, ''))}`;
    pages.push(url);
  }

  const resources = [];
  for (const url of pages) {
    try {
      const html = await fetchText(url);
      resources.push(...parseResourceCards(html, subject));
    } catch (error) {
      console.warn(`⚠️ CDC resource listing failed: ${error.message}`);
    }
  }

  const result = resources.filter((r, i, a) => a.findIndex(x => x.id === r.id) === i);
  return writeCache(cacheKey, result);
}

async function getCDCResource(id) {
  const cacheKey = `resource-${id}`;
  const cached = readCache(cacheKey);
  if (cached) return cached;
  const html = await fetchText(`${CDC_BASE}/resource.php?id=${encodeURIComponent(id)}`);
  const links = extractLinks(html);
  const download = links.find((l) => /resource\.php\?download=1&id=/i.test(l.href) || /view-file\.php\?id=/i.test(l.href));
  const body = cleanHtml(html);
  const result = { id: String(id), pageUrl: `${CDC_BASE}/resource.php?id=${id}`, downloadUrl: download ? new URL(download.href, CDC_BASE).toString() : '', body };
  return writeCache(cacheKey, result);
}

async function downloadPdfText(url) {
  if (!url || !pdfParse) return null;
  const key = `pdf-v2-${safeName(url)}`;
  const cached = readCache(key);
  if (cached) return cached.text || '';

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'MyToolbox-CBC-Curriculum/1.0',
      'Accept': 'application/pdf,application/octet-stream;q=0.9,*/*;q=0.1'
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error(`Official PDF HTTP ${response.status}`);

  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  const buffer = Buffer.from(await response.arrayBuffer());

  // CDC occasionally returns an HTML error/resource page with a 200 status.
  // pdf-parse then emits misleading "invalid character" / "invalid PDF"
  // warnings. Validate both the MIME type and the PDF magic header first.
  const isPdfSignature = buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  const looksHtml = /^text\/html|application\/(xhtml\+xml)/i.test(contentType) ||
    /^\s*<(?:!doctype\s+html|html|head|body)\b/i.test(buffer.toString('utf8', 0, Math.min(buffer.length, 512)));

  if (!isPdfSignature || looksHtml) {
    const detail = contentType ? `content-type ${contentType}` : 'unknown content-type';
    throw new Error(`CDC file is not a valid PDF (${detail})`);
  }

  let parsed;
  try {
    parsed = await pdfParse(buffer);
  } catch (error) {
    throw new Error(`CDC PDF parse failed: ${error.message}`);
  }

  // Preserve line boundaries: the CDC teaching modules use headings such as
  // 'CONCEPT 5.0', 'Sub-topic 5.1' and '5.1.1'. Flattening whitespace here
  // made those headings impossible to index and caused false no-match errors.
  const text = String(parsed.text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\f\v]+/g, ' ')
    .replace(/[ ]{2,}/g, ' ')
    .replace(/\n[ ]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 900000);
  writeCache(key, { text, pages: parsed.numpages || 0 });
  return text;
}

function curriculumKey(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractRowsFromText(text, resource = {}) {
  if (!text) return [];
  const normal = String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\f\v]+/g, ' ')
    .replace(/[ ]{2,}/g, ' ')
    .replace(/\n[ ]+/g, '\n');
  const lines = normal.split('\n');
  const concepts = [];
  const subtopics = [];
  let offset = 0;

  for (const rawLine of lines) {
    const rawTrimmed = String(rawLine || '').trim();
    const line = cleanTopic(rawLine).replace(/\s+/g, ' ');
    // Ignore table-of-contents entries (dotted leaders ending in a page
    // number). Without this, the index can be mistaken for the real syllabus
    // topic and outrank the actual teaching section later in the PDF.
    if (!line || /(?:\.{3,}|…+\.{0,}|·{3,}|_{3,})\s*\d+\s*$/.test(rawTrimmed)) {
      offset += rawLine.length + 1;
      continue;
    }

    // Current CDC teaching modules use CONCEPT headings, followed by
    // 'Sub-topic 5.1 ...' and detailed numbered learning points such as 5.1.1.
    // Older documents may use Topic/Sub-topic headings instead.
    let m = line.match(/^(?:CONCEPT|TOPIC|T0PIC)\s*([0-9]+(?:\.[0-9]+)*)?\s*[:.\-–—]?\s*(.{3,180})$/i);
    if (!m) {
      // Some adapted CDC modules put the number before the word CONCEPT/TOPIC.
      m = line.match(/^([0-9]+(?:\.[0-9]+)*)\s+(?:CONCEPT|TOPIC|TOPIC TITLE)\s*[:.\-–—]?\s*(.{3,180})$/i);
    }
    if (m) {
      const code = (m[1] || '').trim();
      concepts.push({ index: offset, code, topic: `${code ? code + ' ' : ''}${cleanTopic(m[2])}`.trim() });
      offset += rawLine.length + 1;
      continue;
    }

    m = line.match(/^(?:SUB\s*[- ]?TOPIC)\s*([0-9]+(?:\.[0-9]+)*)?\s*[:.\-–—]?\s*(.{3,180})$/i);
    if (m) {
      subtopics.push({ index: offset, code: (m[1] || '').trim(), subTopic: `${m[1] ? m[1].trim() + ' ' : ''}${cleanTopic(m[2])}`.trim(), kind: 'subtopic' });
      offset += rawLine.length + 1;
      continue;
    }

    // More granular official syllabus/module headings, e.g. 5.1.1 Describing
    // tropisms in plants. Keep these searchable as topic-level rows too.
    m = line.match(/^((?:\d+\.){1,4}\d+)\s+([A-Z][^\n]{2,170})$/);
    if (m) {
      const code = m[1].replace(/\.$/, '');
      const heading = `${code} ${cleanTopic(m[2])}`;
      // A plain 1.0 / 2.0 numbered heading is a top-level concept even in
      // adapted official modules that omit the literal word "CONCEPT".
      if (/^\d+\.0$/.test(code)) {
        concepts.push({ index: offset, code, topic: heading });
      } else {
        subtopics.push({ index: offset, code, subTopic: heading, kind: 'numbered' });
      }
    }
    offset += rawLine.length + 1;
  }

  if (!concepts.length && !subtopics.length) return [];
  const sourceType = resource.sourceType || 'cdc_digital_library';
  const sourceBasis = resource.sourceBasis || (sourceType.includes('ministry')
    ? 'Ministry of Education, Directorate of Curriculum Development — official syllabus'
    : 'CDC Digital Library — Curriculum Development Centre, Ministry of Education, Zambia');
  const officialSource = resource.downloadUrl || resource.url || resource.pageUrl || '';
  const resourceTitle = resource.title || 'Official curriculum document';
  const rows = [];

  for (let i = 0; i < subtopics.length; i++) {
    const sub = subtopics[i];
    const next = subtopics[i + 1]?.index || normal.length;
    const parent = [...concepts].reverse().find(c => c.index < sub.index);
    const sectionStart = Math.max(0, sub.index - 120);
    const section = normal.slice(sectionStart, Math.min(next, sub.index + 16000));
    const parentName = parent?.topic || resourceTitle;
    const specific = firstAfter(section, /Specific Competence\s*[:\-]?\s*([^\n]{10,700})/i);
    const standard = firstAfter(section, /Expected Standard\s*[:\-]?\s*([^\n]{10,700})/i);
    const materials = firstAfter(section, /(?:Suggested\s+)?Teaching and Learning Materials?\s*[:\-]?\s*([^\n]{10,700})/i) || firstAfter(section, /Learning materials?\s*[:\-]?\s*([^\n]{10,700})/i);
    const methods = firstAfter(section, /(?:Teaching strategies|Teaching methods|Strategies)\s*[:\-]?\s*([^\n]{10,500})/i);
    rows.push({
      topic: parentName,
      subTopic: sub.subTopic,
      specificCompetence: specific,
      expectedStandard: standard,
      resources: materials,
      methods,
      knowledge: firstParagraph(section, 1800),
      reference: `${resourceTitle} — ${sourceType.includes('ministry') ? 'Ministry of Education, Zambia' : 'CDC Digital Library'}`,
      cdcResourceTitle: resourceTitle,
      cdcResourceDescription: resource.resourceDescription || '',
      cdcResourceUrl: officialSource,
      sourceType,
      sourceBasis,
      officialSource
    });
  }

  // Preserve top-level concept/topic rows. This allows teachers to select a
  // complete concept when the module does not expose a smaller sub-topic.
  for (let i = 0; i < concepts.length; i++) {
    const concept = concepts[i];
    const next = concepts[i + 1]?.index || normal.length;
    const section = normal.slice(concept.index, Math.min(next, concept.index + 16000));
    rows.push({
      topic: concept.topic,
      subTopic: '',
      specificCompetence: firstAfter(section, /Specific Competence\s*[:\-]?\s*([^\n]{10,700})/i),
      expectedStandard: firstAfter(section, /Expected Standard\s*[:\-]?\s*([^\n]{10,700})/i),
      knowledge: firstParagraph(section, 1800),
      reference: `${resourceTitle} — ${sourceType.includes('ministry') ? 'Ministry of Education, Zambia' : 'CDC Digital Library'}`,
      cdcResourceTitle: resourceTitle,
      cdcResourceDescription: resource.resourceDescription || '',
      cdcResourceUrl: officialSource,
      sourceType,
      sourceBasis,
      officialSource
    });
  }
  return rows;
}

function findDocumentEvidence(text, topic, subtopic = '') {
  const haystack = curriculumKey(String(text || ''));
  const candidates = [subtopic || topic].map(v => String(v || '').trim()).filter(v => v.length >= 3);
  const evidenceMarkers = [
    ['specific competence', 5], ['specific competences', 5],
    ['expected standard', 5], ['learning outcomes', 4],
    ['general competence', 3], ['learning activities', 2],
    ['learning activity', 2], ['assessment criteria', 2],
    ['teaching and learning materials', 2], ['lesson objectives', 2]
  ];

  for (const candidate of candidates) {
    const needle = curriculumKey(candidate).replace(/^(?:topic\s*)?(?:\d+\s+)+/, '');
    if (needle.length < 3) continue;

    // A topic often appears first in a table of contents and later in the
    // actual teaching sequence. Prefer the occurrence with curriculum detail
    // (competence, expected standard, activities, assessment) instead of
    // returning a weak table-of-contents excerpt to the AI.
    let from = 0;
    let best = null;
    while (from < haystack.length) {
      const index = haystack.indexOf(needle, from);
      if (index < 0) break;
      const start = Math.max(0, index - 160);
      const end = Math.min(haystack.length, index + needle.length + 3800);
      const excerpt = haystack.slice(start, end);
      const evidenceWindow = haystack.slice(Math.max(0, index - 80), Math.min(haystack.length, index + needle.length + 2600));
      const score = evidenceMarkers.reduce((total, [marker, weight]) => total + (evidenceWindow.includes(marker) ? weight : 0), 0);
      if (!best || score > best.score) best = { matchedText: candidate, sourceExcerpt: excerpt, matchIndex: index, score };
      from = index + needle.length;
    }
    if (best && best.score > 0) return best;
  }
  return null;
}

function cleanTopic(value) {
  return String(value || '').replace(/\s+/g, ' ').replace(/[|]+/g, '').trim().replace(/[.]+$/, '');
}
function firstAfter(text, regex) {
  const m = String(text || '').match(regex);
  return m ? String(m[1]).replace(/\s+/g, ' ').trim() : '';
}
function firstParagraph(text, max) {
  return String(text || '').split(/(?:Specific Competence|Learning Activity|Assessment|Expected Standard)/i)[0].replace(/\s+/g, ' ').trim().slice(0, max);
}



// Ministry of Education fallback. The Ministry DCD page publishes the finalized
// CBC syllabi; use it only when the CDC Digital Library cannot supply rows.
async function getMinistrySyllabusResources({ subject = '', grade = '' } = {}) {
  const key = `ministry-resources-v2-${safeName(subject)}-${safeName(grade)}`;
  const cached = readCache(key);
  if (cached) return cached;
  const pages = [MINISTRY_CDC_PAGE, MINISTRY_DCD_INDEX];
  const aliases = subjectAliases(subject).map(normalise).filter(Boolean);
  const g = gradeQuery(grade);
  const wantsForm = g?.level === 'secondary';
  const pageResults = await Promise.all(pages.map(async (pageUrl) => {
    try {
      const html = await fetchText(pageUrl);
      const links = extractLinks(html);
      return links.filter((link) => {
        if (!link.href || !/^https?:|^\//i.test(link.href)) return false;
        const text = normalise(link.text);
        const target = normalise(link.href);
        const subjectMatches = aliases.some(a => text.includes(a) || a.includes(text) || target.includes(a.replace(/\s+/g, '-')));
        if (!subjectMatches) return false;
        if (wantsForm && !/form\s*[1-6]|secondary|ordinary|o[- ]level|syllabus/i.test(text + ' ' + target)) return false;
        return /syllabus|curriculum|\.pdf(?:$|\?)/i.test(text + ' ' + target);
      }).map((link) => ({
        title: link.text || `${subject} official syllabus`,
        url: new URL(link.href, MINISTRY_BASE).toString(),
        sourceType: 'ministry_dcd_syllabus',
        sourceBasis: 'Ministry of Education, Directorate of Curriculum Development — finalized syllabus',
        indexUrl: pageUrl
      }));
    } catch (error) {
      console.warn(`⚠️ Ministry DCD index ${pageUrl} unavailable: ${error.message}`);
      return [];
    }
  }));
  const all = pageResults.flat();
  const result = all.filter((r, i, a) => a.findIndex(x => x.url === r.url) === i).slice(0, 8);
  return writeCache(key, result);
}

function extractRowsFromMinistryText(text, resource) {
  if (!text) return [];
  const normal = String(text).replace(/\r/g, '').replace(/[ \t]+/g, ' ');
  const topicMatches = [];
  const topicRe = /(?:^|\n)\s*((?:\d+\.){2}\d+\.?\s+[^\n]{3,180})/g;
  let m;
  while ((m = topicRe.exec(normal))) {
    const line = cleanTopic(m[1]);
    if (/^(?:vision|preface|acknowledgement|introduction|assessment|form\s+\d|competences?\b)/i.test(line)) continue;
    topicMatches.push({ index: m.index, topic: line });
  }
  if (!topicMatches.length) return [];

  const rows = [];
  for (let i = 0; i < topicMatches.length; i++) {
    const parent = topicMatches[i];
    const next = topicMatches[i + 1]?.index || normal.length;
    const section = normal.slice(parent.index, Math.min(next, parent.index + 30000));
    const topicCode = (parent.topic.match(/^((?:\d+\.){2}\d+)/) || [,''])[1];
    const subRe = new RegExp(`(?:^|\\n)\\s*(${topicCode.replace(/\\./g,'\\.')}\\.\\d+\\s+[^\\n]{3,180})`, 'g');
    const subs = [];
    let sm;
    while ((sm = subRe.exec(section))) subs.push(cleanTopic(sm[1]));
    if (!subs.length) {
      const genericSub = section.match(/(?:Sub-?topic|Sub Topic)\s*[:\-]?\s*([^\n]{3,180})/i)?.[1];
      if (genericSub) subs.push(cleanTopic(genericSub));
    }
    if (!subs.length) {
      rows.push({
        topic: parent.topic, subTopic: '',
        specificCompetence: firstAfter(section, /Specific Competence\s*[:\-]?\s*([^\n]{10,500})/i),
        expectedStandard: firstAfter(section, /Expected Standard\s*[:\-]?\s*([^\n]{10,500})/i),
        knowledge: firstParagraph(section, 1400),
        reference: `${resource.title} — Ministry of Education, Zambia`,
        cdcResourceTitle: resource.title, cdcResourceUrl: resource.url,
        sourceType: 'ministry_dcd_syllabus',
        sourceBasis: 'Ministry of Education, Directorate of Curriculum Development — finalized syllabus',
        officialSource: resource.url
      });
    } else {
      for (const sub of subs) {
        const specific = firstAfter(section, /Specific Competence\s*[:\-]?\s*([^\n]{10,500})/i);
        const standard = firstAfter(section, /Expected Standard\s*[:\-]?\s*([^\n]{10,500})/i);
        rows.push({
          topic: parent.topic, subTopic: sub,
          specificCompetence: specific, expectedStandard: standard,
          knowledge: firstParagraph(section, 1400),
          reference: `${resource.title} — Ministry of Education, Zambia`,
          cdcResourceTitle: resource.title, cdcResourceUrl: resource.url,
          sourceType: 'ministry_dcd_syllabus',
          sourceBasis: 'Ministry of Education, Directorate of Curriculum Development — finalized syllabus',
          officialSource: resource.url
        });
      }
    }
  }
  return rows;
}

async function loadCDCRows({ grade, subject, term = '' } = {}) {
  const resources = await listCDCResources({ grade, subject, term });
  // Prefer term teaching modules, but inspect other official resource cards if
  // the preferred item is not downloadable or has no extractable text. Download
  // in parallel so five official PDFs do not multiply the request timeout.
  const ordered = [...resources].sort((a, b) => {
    const at = /teaching module/i.test(a.title) ? 0 : 1;
    const bt = /teaching module/i.test(b.title) ? 0 : 1;
    return at - bt;
  }).slice(0, 5);
  const rowGroups = await Promise.all(ordered.map(async (item) => {
    try {
      if (noDownloadableResourceIds.has(String(item.id))) return [];
      const detail = await getCDCResource(item.id);
      if (!detail.downloadUrl) {
        noDownloadableResourceIds.add(String(item.id));
        return [];
      }
      const text = await downloadPdfText(detail.downloadUrl);
      const resource = {
        ...item, pageUrl: detail.pageUrl, downloadUrl: detail.downloadUrl,
        resourceDescription: detail.body || '',
        sourceType: 'cdc_digital_library',
        sourceBasis: 'CDC Digital Library — Curriculum Development Centre, Ministry of Education, Zambia'
      };
      return extractRowsFromText(text, resource);
    } catch (error) {
      console.warn(`⚠️ CDC resource ${item.id} could not be indexed: ${error.message}`);
      return [];
    }
  }));
  return dedupeCurriculumRows(rowGroups.flat());
}

async function loadMinistryRows({ grade, subject, term = '' } = {}) {
  const resources = await getMinistrySyllabusResources({ subject, grade });
  const rowGroups = await Promise.all(resources.slice(0, 4).map(async (resource) => {
    try {
      // Ministry downloads are not always named with a .pdf suffix. Try the
      // PDF reader first (it validates the %PDF header), then fall back to an
      // HTML resource page when the link is an index rather than a file.
      let text = '';
      try { text = await downloadPdfText(resource.url) || ''; } catch {}
      if (!text) text = cleanHtml(await fetchText(resource.url));
      const parsedRows = extractRowsFromText(text, resource);
      return [...parsedRows, ...extractRowsFromMinistryText(text, resource)];
    } catch (error) {
      console.warn(`⚠️ Ministry syllabus ${resource.title} could not be indexed: ${error.message}`);
      return [];
    }
  }));
  return dedupeCurriculumRows(rowGroups.flat());
}

function dedupeCurriculumRows(rows) {
  const seen = new Set();
  return (rows || []).filter(row => {
    const key = `${curriculumKey(row.topic)}|${curriculumKey(row.subTopic || row.subtopic)}|${row.sourceType || ''}|${row.officialSource || ''}`;
    if (!row.topic || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function findRowMatch(rows, topic, subtopic) {
  const topicKey = curriculumKey(topic);
  const subKey = curriculumKey(subtopic);
  if (!topicKey && !subKey) return null;
  const scored = (rows || []).map(row => {
    const t = curriculumKey(row.topic);
    const s = curriculumKey(row.subTopic || row.subtopic);
    const competence = curriculumKey(row.specificCompetence || row.specificCompetences);
    let score = 0;
    if (subKey) {
      // When a teacher chooses a sub-topic, the official document must support
      // that sub-topic too. A match on the broad parent topic is insufficient.
      if (s === subKey) score += 120;
      else if (s && (s.includes(subKey) || subKey.includes(s)) && s.length > 3) score += 90;
      else if (competence.includes(subKey)) score += 70;
      if (topicKey && (t === topicKey || t.includes(topicKey) || topicKey.includes(t))) score += 10;
      return { row, score };
    }
    if (topicKey && t === topicKey) score += 100;
    else if (topicKey && (t.includes(topicKey) || topicKey.includes(t)) && t.length > 3) score += 75;
    if (topicKey && s.includes(topicKey)) score += 70;
    if (topicKey && competence.includes(topicKey)) score += 45;
    return { row, score };
  }).filter(x => x.score >= (subKey ? 70 : 65)).sort((a, b) => b.score - a.score);
  return scored[0]?.row || null;
}

async function findResourceEvidence(resources, { grade, subject, term, topic, subtopic } = {}, sourceType = 'cdc_digital_library') {
  for (const item of (resources || []).slice(0, 5)) {
    try {
      const detail = await getCDCResource(item.id);
      if (!detail.downloadUrl) continue;
      const text = await downloadPdfText(detail.downloadUrl);
      const evidence = findDocumentEvidence(text, topic, subtopic);
      if (!evidence) continue;
      const resourceTitle = item.title || detail.body?.slice(0, 100) || `${subject} ${grade} curriculum`;
      const termNumber = String(term || '').replace(/[^0-9]/g, '');
      const termInTitle = !termNumber || new RegExp(`\\bterm\\s*${termNumber}\\b`, 'i').test(`${resourceTitle} ${detail.body || ''}`);
      return {
        matched: true,
        sourceStatus: 'VERIFIED_CDC_LIBRARY_MATCH',
        source: {
          sourceType,
          sourceBasis: 'Official CDC Digital Library resource, published by the Curriculum Development Centre, Ministry of Education, Zambia',
          officialSource: detail.downloadUrl,
          resourceTitle,
          resourceUrl: detail.pageUrl,
          subject, grade, term,
          termVerified: Boolean(termInTitle),
          documentLevel: gradeQuery(grade)?.level || ''
        },
        match: {
          topic: topic || evidence.matchedText,
          subTopic: subtopic || '',
          sourceExcerpt: evidence.sourceExcerpt,
          reference: `${resourceTitle} — CDC Digital Library`,
          cdcResourceTitle: resourceTitle,
          cdcResourceUrl: detail.downloadUrl,
          sourceType,
          sourceBasis: 'Official CDC Digital Library resource, published by the Curriculum Development Centre, Ministry of Education, Zambia',
          officialSource: detail.downloadUrl,
          termVerified: Boolean(termInTitle)
        }
      };
    } catch (error) {
      console.warn(`⚠️ CDC topic evidence check failed for ${item.title}: ${error.message}`);
    }
  }
  return null;
}

async function getCDCContext({ grade, subject, term = '', topic = '', subtopic = '' } = {}) {
  const resources = await listCDCResources({ grade, subject, term });
  let rows = await loadCDCRows({ grade, subject, term });
  let match = findRowMatch(rows, topic, subtopic);

  if (match) {
    const sourceType = match.sourceType || 'cdc_digital_library';
    const resourceTitle = match.cdcResourceTitle || '';
    const termNumber = String(term || '').replace(/[^0-9]/g, '');
    const termSourceText = `${resourceTitle} ${match.resourceDescription || ''}`;
    const termVerified = !termNumber ? null : new RegExp(`\\bterm\\s*${termNumber}\\b`, 'i').test(termSourceText);
    const verifiedMatch = { ...match, termVerified };
    return {
      matched: true,
      sourceStatus: sourceType.includes('ministry') ? 'VERIFIED_MINISTRY_SYLLABUS_MATCH' : 'VERIFIED_CDC_LIBRARY_MATCH',
      source: {
        sourceType,
        sourceBasis: match.sourceBasis || 'Official CDC Digital Library curriculum document',
        officialSource: match.officialSource || match.cdcResourceUrl || '',
        resourceTitle,
        resourceUrl: match.cdcResourceUrl || '',
        subject, grade, term,
        termVerified
      },
      resources, rows, match: verifiedMatch
    };
  }

  // Some CDC teaching modules use concept/sub-topic headings rather than
  // literal TOPIC labels. Search the official PDF text itself before concluding
  // that a topic is missing. The catalog item already establishes its grade,
  // subject and selected term metadata.
  const directEvidence = await findResourceEvidence(resources, { grade, subject, term, topic, subtopic });
  if (directEvidence) return { ...directEvidence, resources, rows };

  // The finalized Ministry syllabus is checked automatically as the second
  // official source. It is not necessary for teachers to upload or approve it.
  let ministryRows = [];
  let ministryResources = [];
  try {
    ministryResources = await getMinistrySyllabusResources({ subject, grade });
    ministryRows = await loadMinistryRows({ grade, subject, term });
    rows = dedupeCurriculumRows([...rows, ...ministryRows]);
    match = findRowMatch(ministryRows, topic, subtopic);
  } catch (error) {
    console.warn(`⚠️ Ministry official syllabus check failed: ${error.message}`);
  }
  if (match) {
    const sourceType = match.sourceType || 'ministry_dcd_syllabus';
    return {
      matched: true,
      sourceStatus: 'VERIFIED_MINISTRY_SYLLABUS_MATCH',
      source: {
        sourceType,
        sourceBasis: match.sourceBasis || 'Official Ministry of Education / Directorate of Curriculum Development syllabus',
        officialSource: match.officialSource || '',
        resourceTitle: match.cdcResourceTitle || '',
        resourceUrl: match.officialSource || '',
        subject, grade, term,
        termVerified: false,
        note: 'The official syllabus confirms the topic for this grade/form and subject; its document does not establish the selected school term.'
      },
      resources: [...resources, ...ministryResources], rows, match
    };
  }

  // Even where the structured parser cannot identify topic rows, scan each
  // official Ministry PDF for the exact selected topic and retain the proof.
  for (const resource of ministryResources.slice(0, 4)) {
    try {
      let text = '';
      try { text = await downloadPdfText(resource.url) || ''; } catch {}
      if (!text) text = cleanHtml(await fetchText(resource.url));
      const evidence = findDocumentEvidence(text, topic, subtopic);
      if (!evidence) continue;
      const ministryMatch = {
        topic: topic || evidence.matchedText,
        subTopic: subtopic || '',
        sourceExcerpt: evidence.sourceExcerpt,
        reference: `${resource.title} — Ministry of Education, Zambia`,
        cdcResourceTitle: resource.title,
        cdcResourceUrl: resource.url,
        sourceType: 'ministry_dcd_syllabus',
        sourceBasis: resource.sourceBasis,
        officialSource: resource.url,
        termVerified: false
      };
      return {
        matched: true,
        sourceStatus: 'VERIFIED_MINISTRY_SYLLABUS_MATCH',
        source: {
          sourceType: 'ministry_dcd_syllabus', sourceBasis: resource.sourceBasis,
          officialSource: resource.url, resourceTitle: resource.title,
          resourceUrl: resource.url, subject, grade, term, termVerified: false,
          note: 'The official syllabus confirms the topic for this grade/form and subject; its document does not establish the selected school term.'
        },
        resources: [...resources, ...ministryResources], rows, match: ministryMatch
      };
    } catch (error) {
      console.warn(`⚠️ Ministry full-text topic check failed: ${error.message}`);
    }
  }

  return {
    matched: false,
    sourceStatus: resources.length ? 'CDC_LIBRARY_RESOURCE_AVAILABLE_NO_TOPIC_MATCH' : (ministryResources.length ? 'MINISTRY_SYLLABUS_AVAILABLE_NO_TOPIC_MATCH' : 'OFFICIAL_CURRICULUM_SOURCE_NOT_FOUND'),
    source: resources[0] ? {
      sourceType: 'cdc_digital_library',
      sourceBasis: 'CDC Digital Library — Curriculum Development Centre, Ministry of Education, Zambia',
      officialSource: resources[0].url,
      resourceTitle: resources[0].title,
      resourceUrl: resources[0].url,
      subject, grade, term
    } : (ministryResources[0] ? {
      sourceType: 'ministry_dcd_syllabus', sourceBasis: ministryResources[0].sourceBasis,
      officialSource: ministryResources[0].url, resourceTitle: ministryResources[0].title,
      resourceUrl: ministryResources[0].url, subject, grade, term, termVerified: false
    } : null),
    resources: [...resources, ...ministryResources],
    rows,
    match: null
  };
}

module.exports = { CDC_BASE, MINISTRY_BASE, MINISTRY_CDC_PAGE, listCDCResources, loadCDCRows, loadMinistryRows, getCDCContext, getCDCResource, getSubjectCatalog, extractRowsFromText, findDocumentEvidence };
