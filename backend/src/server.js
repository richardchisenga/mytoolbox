// src/server.js - Complete application with DeepSeek AI integration, manual payments, Notes, Assessments, Admin routes, and Export routes
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const OpenAI = require('openai');
const { Document, Packer, Paragraph, Table, TableRow, TableCell, HeadingLevel, AlignmentType, WidthType, TextRun } = require('docx');
const PDFDocument = require('pdfkit');
const multer = require('multer');
const pdfParse = require('pdf-parse');
const { getCurriculumContext, getCurriculumContextAsync, formatContext, listCurriculumSources, listCurriculumRows, catalogSubjects, getReferenceTitles, getRegisteredOfficialSource } = require('./utils/curriculumContext');
const { getCBCSubjectProfile } = require('./utils/cbcSubjectProfiles');
const { listCDCResources, loadCDCRows } = require('./utils/cdcLibrary');

const app = express();
const PORT = process.env.PORT || 3000;

// Safe term label used by Word/PDF exporters.
function termWord(term) {
  const raw = String(term ?? '').trim();
  const n = raw.match(/\d+/)?.[0];
  if (n === '1') return 'ONE';
  if (n === '2') return 'TWO';
  if (n === '3') return 'THREE';
  if (/^first$/i.test(raw)) return 'ONE';
  if (/^second$/i.test(raw)) return 'TWO';
  if (/^third$/i.test(raw)) return 'THREE';
  return raw || '';
}



// ============ ONLINE RESEARCH ENRICHMENT ============
// Online sources enrich examples, explanations and activities only. They never
// override the selected official CBC/OBC curriculum source or its terminology.
async function getOnlineResearchContext({ curriculum, grade, subject, term = '', topic = '', subtopic = '' } = {}) {
  // External web research is intentionally disabled. Curriculum generation must
  // rely only on the application's official/local curriculum sources.
  return '';
}

const prisma = new PrismaClient();

const JWT_SECRET = process.env.JWT_SECRET;

function curriculumKey(value) { return String(value || '').trim().toLowerCase().replace(/\s+/g, ' '); }
async function getCurriculumContextWithApprovedPacks(args) {
  const base = await getCurriculumContextAsync(args);
  if (base?.matched) return base;
  try {
    const curriculum = String(args.curriculum || 'cbc').toLowerCase();
    const packs = await prisma.curriculumPack.findMany({
      where: { active: true, curriculum, grade: args.grade, subject: args.subject, term: args.term || '' },
      orderBy: [{ version: 'desc' }, { approvedAt: 'desc' }], take: 10
    });
    const topic = curriculumKey(args.topic), subtopic = curriculumKey(args.subtopic);
    for (const pack of packs) {
      const rows = Array.isArray(pack.rows) ? pack.rows : [];
      const match = rows.find(row => {
        const t = curriculumKey(row.topic), st = curriculumKey(row.subTopic || row.subtopic);
        return (topic && (t === topic || st === topic || (t && (t.includes(topic) || topic.includes(t))) || (st && (st.includes(topic) || topic.includes(st))))) ||
          (subtopic && st && (st === subtopic || st.includes(subtopic) || subtopic.includes(st)));
      });
      if (match) return {
        matched: true, sourceStatus: 'VERIFIED_APPROVED_IMPORTED_PACK_MATCH',
        source: { sourceType: 'admin_approved_curriculum_pack', sourceBasis: pack.sourceBasis, officialSource: pack.sourceUrl, resourceTitle: pack.sourceTitle, subject: pack.subject, grade: pack.grade, term: pack.term, version: pack.version, packId: pack.id },
        match, availableTopics: [...new Set(rows.map(r => r.topic).filter(Boolean))]
      };
    }
  } catch (error) { console.warn('Approved curriculum pack lookup failed:', error.message); }
  return base;
}


// ============ DEEPSEEK AI CLIENT ============
const deepseek = new OpenAI({
  apiKey: process.env.DEEPSEEK_API_KEY,
  baseURL: "https://api.deepseek.com",
  timeout: 60000,
  maxRetries: 0
});

// ============ CORS CONFIGURATION ============
const corsOptions = {
  origin: [
    'https://mytoolbox-1.onrender.com',
    'https://mytoolbox.onrender.com',
    /\.onrender\.com$/,
    'https://mytoolbox-nine.vercel.app',
    'https://mytoolbox-0e80w147vy-ryichietechn.vercel.app',
    /\.vercel\.app$/,
    'https://mytoolbox-production.up.railway.app',
    'http://localhost:3000',
    'http://localhost:5173',
    'http://localhost:8080',
    'http://localhost:5000'
  ],
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  credentials: true,
  optionsSuccessStatus: 200
};
// ============ MIDDLEWARE ============
// Disable helmet completely to avoid CSP issues
// app.use(helmet());

// Use helmet with CSP disabled
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
    dnsPrefetchControl: false,
    frameguard: false,
    hsts: false,
    ieNoOpen: false,
    noSniff: false,
    referrerPolicy: false,
    xssFilter: false,
  })
);

app.use(cors(corsOptions));
app.use(express.json({ limit: '10mb' }));

// Notes uploads: keep files in memory so no permanent server disk is required.
const notesUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = new Set([
      'application/pdf', 'text/plain', 'text/markdown', 'text/csv',
      'application/json', 'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ]);
    const ext = (file.originalname.split('.').pop() || '').toLowerCase();
    const allowedExt = ['pdf','txt','md','csv','json','doc','docx'];
    if (allowed.has(file.mimetype) || allowedExt.includes(ext)) return cb(null, true);
    cb(new Error('Unsupported file type. Upload PDF, DOC, DOCX, TXT, MD, CSV or JSON.'));
  }
});
// Official syllabus uploads are processed in memory; no ephemeral Render disk is required.
const syllabusUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = (file.originalname.split('.').pop() || '').toLowerCase();
    if (['pdf', 'docx', 'txt'].includes(ext)) return cb(null, true);
    cb(new Error('Upload an official syllabus as PDF, DOCX or TXT (maximum 20 MB).'));
  }
});

// ============ AUTHENTICATION MIDDLEWARE ============
const authenticate = (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const decoded = jwt.verify(token, JWT_SECRET);
    req.userId = decoded.id;
    next();
  } catch (error) {
    res.status(401).json({ error: 'Invalid token' });
  }
};

// ============ HEALTH CHECK ============
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'OK',
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

// ============ ROOT ENDPOINT ============
app.get('/', (req, res) => {
  res.json({ message: 'MyToolbox API is running' });
});

// ============ ROBUST DEEPSEEK JSON PARSER ============

function safeParseJSON(content) {
  if (!content || typeof content !== 'string') {
    console.error('❌ DeepSeek returned empty or invalid content');
    return null;
  }

  try {
    return JSON.parse(content.trim());
  } catch (firstError) {
    console.warn('⚠️ Direct JSON.parse failed:', firstError.message);
  }

  try {
    let cleaned = content
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');

    if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
      console.error('❌ No JSON object found in DeepSeek response');
      console.error('Response:', content.substring(0, 1000));
      return null;
    }

    cleaned = cleaned.substring(firstBrace, lastBrace + 1);

    try {
      return JSON.parse(cleaned);
    } catch (secondError) {
      console.warn('⚠️ Cleaned JSON.parse failed:', secondError.message);
      console.error('Cleaned response:', cleaned.substring(0, 1500));
      return null;
    }

  } catch (error) {
    console.error('❌ JSON cleanup failed:', error.message);
    return null;
  }
}

// ============ IMPROVED DEEPSEEK GENERATE FUNCTION ============

async function generateDeepSeekJSON(messages, options = {}) {
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      console.log(`🤖 DeepSeek attempt ${attempt}/${maxAttempts}`);

      const maxTokens = options.max_tokens || 4000;
      
      const response = await deepseek.chat.completions.create({
        model: options.model || 'deepseek-chat',
        messages,
        temperature: options.temperature ?? 0.3,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
      });

      const choices = Array.isArray(response?.choices) ? response.choices : [];
      const choice = choices[0];

      if (!choice) {
        const responseKeys = response && typeof response === 'object' ? Object.keys(response).join(', ') : typeof response;
        const status = response?.status || response?.status_code || 'unknown';
        const finish = response?.finish_reason || response?.output?.finish_reason || 'unknown';
        console.error(`❌ DeepSeek response contained no choices (status=${status}, finish=${finish}, keys=${responseKeys})`);
        throw new Error('DeepSeek returned no choices; API response was incomplete');
      }

      console.log(`🤖 Finish reason: ${choice.finish_reason || 'unknown'}`);

      if (choice.finish_reason === 'length') {
        console.warn('⚠️ DeepSeek response was truncated, trying to parse partial response...');
      }

      const content = choice?.message?.content;

      if (!content) {
        throw new Error('DeepSeek returned empty content');
      }

      let parsed = null;
      try {
        parsed = JSON.parse(content.trim());
      } catch (parseError) {
        console.warn('⚠️ Direct JSON.parse failed, trying to clean...');
        
        let cleaned = content
          .trim()
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();
        
        const firstBrace = cleaned.indexOf('{');
        const lastBrace = cleaned.lastIndexOf('}');
        
        if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
          cleaned = cleaned.substring(firstBrace, lastBrace + 1);
          try {
            parsed = JSON.parse(cleaned);
          } catch (e) {
            console.error('❌ Cleaned JSON.parse also failed:', e.message);
          }
        }
      }

      if (!parsed) {
        throw new Error('DeepSeek returned invalid JSON');
      }

      return parsed;

    } catch (error) {
      console.error(`⚠️ DeepSeek attempt ${attempt} failed:`, error.message);

      if (attempt === maxAttempts) {
        throw error;
      }

      await new Promise(resolve => setTimeout(resolve, 1500 * attempt));
    }
  }
}

// ============ GENERATE CBC LESSON PROGRESSION ============
function generateLessonProgression(topic, subject, grade) {
  const topicLower = topic.toLowerCase();
  
  // Sets topic
  if (topicLower.includes('sets') || topicLower.includes('set')) {
    return [
      {
        stage: "INTRODUCTION",
        time: "5 min",
        teacherRole: "Ask: 'What is a set?' Explain that a set is a collection of well-defined objects. Give examples: set of books, set of students in class. Introduce set notation: { }.",
        learnerRole: "Listen, participate, give examples of sets they see around them.",
        assessmentCriteria: "Observation of participation"
      },
      {
        stage: "LESSON DEVELOPMENT",
        time: "10 min",
        teacherRole: "Put learners into groups of 4-5. Give each group different objects. Ask them to group the objects and define the set. Introduce terminology: elements/members, universal set, empty set.",
        learnerRole: "In groups, sort objects and define the set. Discuss what elements belong to the set.",
        assessmentCriteria: "Group collaboration and correct classification"
      },
      {
        stage: "ACTIVITY 1",
        time: "11 min",
        teacherRole: "Display different sets on the board. Introduce set notation: A = {1, 2, 3, 4, 5}. Explain that elements are written inside curly brackets. Introduce ∈ (belongs to) and ∉ (does not belong to).",
        learnerRole: "Observe, discuss, practice writing sets using proper notation. Identify whether an element belongs to a set or not.",
        assessmentCriteria: "Correct use of set notation"
      },
      {
        stage: "ACTIVITY 2",
        time: "16 min",
        teacherRole: "Introduce types of sets: Finite set, Infinite set, Empty set, Equal sets, Equivalent sets. Provide examples for each.",
        learnerRole: "Present findings; correct own work. Practice identifying different types of sets.",
        assessmentCriteria: "Accurate identification and classification of set types"
      },
      {
        stage: "EXERCISE",
        time: "20 min",
        teacherRole: "Give a worksheet with exercises on set notation and types of sets.",
        learnerRole: "Complete worksheet individually.",
        assessmentCriteria: "Correct answers on worksheet"
      },
      {
        stage: "CONCLUSION",
        time: "10 min",
        teacherRole: "Summarise key points: A set is a collection of well-defined objects. Sets are written using curly brackets { }. Types of sets: Finite, Infinite, Empty, Equal, Equivalent.",
        learnerRole: "Share one thing they learned about sets.",
        assessmentCriteria: "Verbal explanation of at least one set concept"
      }
    ];
  }
  
  // Calculus - Differentiation
  if (topicLower.includes('calculus') || topicLower.includes('differentiation')) {
    return [
      {
        stage: "INTRODUCTION",
        time: "5 min",
        teacherRole: "Ask: 'What is the meaning of differentiation?' Explain that differentiation is the process of finding the rate at which a quantity changes. Define calculus and differentiation.",
        learnerRole: "Listen, participate, give examples of rates of change in daily life (speed of a car, growth of plants).",
        assessmentCriteria: "Observation of participation"
      },
      {
        stage: "LESSON DEVELOPMENT",
        time: "10 min",
        teacherRole: "Put learners into groups of 4-5. Ask them to identify the concept of gradient/slope of a curve. Explain that differentiation is finding the gradient of a curve at any point.",
        learnerRole: "In groups, discuss what they know about gradient. Identify that straight lines have constant gradient while curves have varying gradient.",
        assessmentCriteria: "Group collaboration"
      },
      {
        stage: "ACTIVITY 1",
        time: "11 min",
        teacherRole: "Display different graphs (linear, quadratic, cubic). Ask groups to find the gradient at different points using the formula: gradient = (y₂-y₁)/(x₂-x₁). Introduce the idea of a tangent to a curve.",
        learnerRole: "Observe graphs, discuss, use rulers to draw tangents and calculate gradients. Fill chart with gradient values.",
        assessmentCriteria: "Correct recording of gradient values"
      },
      {
        stage: "ACTIVITY 2",
        time: "16 min",
        teacherRole: "Introduce the differentiation notation: dy/dx = lim(Δx→0) [f(x+Δx)-f(x)]/Δx. Show the power rule: d/dx(xⁿ) = nxⁿ⁻¹. Work through examples: d/dx(x²) = 2x, d/dx(3x⁴) = 12x³.",
        learnerRole: "Present findings; correct own work. Practice differentiating simple functions: x³, 5x², 4x⁵.",
        assessmentCriteria: "Accurate presentation and correct differentiation"
      },
      {
        stage: "EXERCISE",
        time: "20 min",
        teacherRole: "Give a quiz: Differentiate the following: a) y = x⁴ b) y = 3x³ c) y = 2x⁵ d) y = x² + 3x",
        learnerRole: "Complete quiz individually.",
        assessmentCriteria: "Correct differentiation of each function"
      },
      {
        stage: "CONCLUSION",
        time: "10 min",
        teacherRole: "Summarise key points: Differentiation is the process of finding the gradient of a curve. The power rule: d/dx(xⁿ) = nxⁿ⁻¹. Differentiation has many applications in physics, economics, and engineering.",
        learnerRole: "Share one thing they learned about differentiation.",
        assessmentCriteria: "Verbal explanation of at least one differentiation concept"
      }
    ];
  }
  
  // Mensuration - Areas
  if (topicLower.includes('mensuration') || topicLower.includes('area')) {
    return [
      {
        stage: "INTRODUCTION",
        time: "5 min",
        teacherRole: "Ask: 'What is mensuration?' Explain that mensuration is the branch of mathematics dealing with measurement of geometric figures. Define area and its importance.",
        learnerRole: "Listen, participate, give examples of where area is used in daily life.",
        assessmentCriteria: "Observation of participation"
      },
      {
        stage: "LESSON DEVELOPMENT",
        time: "10 min",
        teacherRole: "Put learners into groups of 4-5. Display different shapes (rectangle, triangle, circle, parallelogram, trapezium). Ask them to identify the formula for each shape's area.",
        learnerRole: "In groups, discuss and write down the area formulas for each shape.",
        assessmentCriteria: "Group collaboration"
      },
      {
        stage: "ACTIVITY 1",
        time: "11 min",
        teacherRole: "Display different objects and ask groups to measure and calculate their areas using the correct formula.",
        learnerRole: "Measure objects, record dimensions, and calculate areas. Fill chart with measurements and calculations.",
        assessmentCriteria: "Correct recording of measurements and calculations"
      },
      {
        stage: "ACTIVITY 2",
        time: "16 min",
        teacherRole: "Ask each group to present their findings. Consolidate by listing all area formulas on the board. Work through examples: Rectangle, Triangle, Circle, Trapezium.",
        learnerRole: "Present findings to class; correct own work. Write down consolidated formulas.",
        assessmentCriteria: "Accurate presentation and correct formula identification"
      },
      {
        stage: "EXERCISE",
        time: "20 min",
        teacherRole: "Give a quiz: Find the area of: a) Rectangle L=12cm, W=8cm b) Triangle base=10cm, height=6cm c) Circle radius=7cm",
        learnerRole: "Complete quiz individually.",
        assessmentCriteria: "Correct area calculations"
      },
      {
        stage: "CONCLUSION",
        time: "10 min",
        teacherRole: "Summarise key points: Area formulas for different shapes. Emphasize the importance of using correct units.",
        learnerRole: "Share one thing they learned about mensuration.",
        assessmentCriteria: "Verbal explanation"
      }
    ];
  }
  
  // Quadratic Equations
  if (topicLower.includes('quadratic')) {
    return [
      {
        stage: "INTRODUCTION",
        time: "5 min",
        teacherRole: "Ask: 'What is a quadratic equation?' Explain that a quadratic equation is of the form ax² + bx + c = 0.",
        learnerRole: "Listen, participate, give examples of quadratic equations.",
        assessmentCriteria: "Observation of participation"
      },
      {
        stage: "LESSON DEVELOPMENT",
        time: "10 min",
        teacherRole: "Put learners into groups. Explain the three methods of solving quadratic equations: Factorization, Completing the Square, Quadratic Formula.",
        learnerRole: "In groups, discuss the methods and their applications.",
        assessmentCriteria: "Group collaboration"
      },
      {
        stage: "ACTIVITY 1",
        time: "11 min",
        teacherRole: "Demonstrate solving quadratic equations using the quadratic formula: x = [-b ± √(b²-4ac)] / 2a",
        learnerRole: "Practice using the formula with different equations.",
        assessmentCriteria: "Correct application of formula"
      },
      {
        stage: "ACTIVITY 2",
        time: "16 min",
        teacherRole: "Show how to solve using factorization and completing the square. Work through examples.",
        learnerRole: "Practice solving equations using different methods.",
        assessmentCriteria: "Accurate solutions"
      },
      {
        stage: "EXERCISE",
        time: "20 min",
        teacherRole: "Give exercises: Solve x²+5x+6=0, x²-5x+6=0",
        learnerRole: "Complete exercises individually.",
        assessmentCriteria: "Correct solutions"
      },
      {
        stage: "CONCLUSION",
        time: "10 min",
        teacherRole: "Summarise methods of solving quadratic equations.",
        learnerRole: "Share one thing they learned.",
        assessmentCriteria: "Verbal explanation"
      }
    ];
  }
  
  // Default - Generic
  return [
    {
      stage: "INTRODUCTION",
      time: "5 min",
      teacherRole: `Ask engaging questions to introduce ${topic}. Explain the importance of ${topic} in ${subject}.`,
      learnerRole: "Listen, participate, give examples of ${topic} in daily life.",
      assessmentCriteria: "Observation of participation"
    },
    {
      stage: "LESSON DEVELOPMENT",
      time: "10 min",
      teacherRole: `Put learners into groups of 4-5. Ask them to identify key concepts of ${topic} using displayed materials.`,
      learnerRole: "In groups, handle materials and identify key concepts.",
      assessmentCriteria: "Group collaboration"
    },
    {
      stage: "ACTIVITY 1",
      time: "11 min",
      teacherRole: `Display different materials. Ask groups to record key information about ${topic}.`,
      learnerRole: "Observe, discuss, fill chart with information.",
      assessmentCriteria: "Correct recording of content"
    },
    {
      stage: "ACTIVITY 2",
      time: "16 min",
      teacherRole: `Ask each group to present findings. Consolidate by listing key points on the board.`,
      learnerRole: "Present chart to class; correct own work.",
      assessmentCriteria: "Accurate presentation and participation"
    },
    {
      stage: "EXERCISE",
      time: "20 min",
      teacherRole: `Give a quiz on ${topic}.`,
      learnerRole: "Complete quiz individually.",
      assessmentCriteria: "Correct answers"
    },
    {
      stage: "CONCLUSION",
      time: "10 min",
      teacherRole: `Summarise key points of ${topic}.`,
      learnerRole: "Share what they learned.",
      assessmentCriteria: "Verbal explanation"
    }
  ];
}

// ============ GENERATE LESSON CONTENT (OBC) ============
function generateLessonContent(topic, subject, grade) {
  const topicLower = topic.toLowerCase();
  
  // Sets topic
  if (topicLower.includes('sets') || topicLower.includes('set')) {
    return [
      {
        content: `INTRODUCTION TO SETS\n\nA set is a collection of well-defined objects. Sets are fundamental in mathematics and are used in statistics, probability, and computer science.\n\nKEY CONCEPTS:\n- A set is a collection of well-defined objects\n- Elements are the objects in a set\n- Sets are written using curly brackets { }\n- ∈ means 'belongs to'\n- ∉ means 'does not belong to'\n\nTYPES OF SETS:\n1. Finite set - countable number of elements\n2. Infinite set - uncountable number of elements\n3. Empty set - no elements (∅ or { })\n4. Equal sets - exactly the same elements\n5. Equivalent sets - same number of elements`,
        teacherActivity: "Teacher writes the definition and types of sets on the board. Teacher gives examples of each type. Teacher demonstrates set notation with examples.",
        pupilActivity: "Learners to write the notes in their exercise books. Learners to listen attentively and give examples of sets.",
        methods: "Teacher Exposition, Demonstration, Question and Answer"
      },
      {
        content: `WORKED EXAMPLES\n\nEXAMPLE 1: Set Notation\nWrite the set of even numbers less than 10.\nSolution: A = {2, 4, 6, 8}\n\nEXAMPLE 2: Belongs to\nDetermine if 5 belongs to A = {1, 2, 3, 4, 5}\nSolution: 5 ∈ A (5 belongs to set A)\n\nEXAMPLE 3: Types of Sets\nIdentify the type of set: A = {1, 2, 3, 4, 5}\nSolution: Finite set (has 5 elements)\n\nEXAMPLE 4: Empty Set\nIdentify: C = { }\nSolution: Empty set (∅)`,
        teacherActivity: "Teacher solves the examples on the board step by step. Teacher explains set notation clearly. Teacher asks learners to identify elements in sets.",
        pupilActivity: "Learners to write the examples in their exercise books. Volunteer learners to go and solve on the board.",
        methods: "Question and Answer, Demonstration, Group Discussion"
      },
      {
        content: `PRACTICE EXERCISES\n\nEXERCISE:\n1. Write the set of vowels in the alphabet.\n2. Write the set of factors of 12.\n3. Identify whether the following are finite, infinite, or empty sets:\n   a) A = {2, 4, 6, 8}\n   b) B = {all prime numbers}\n   c) C = { }\n\nEXPECTED ANSWERS:\n1. {a, e, i, o, u}\n2. {1, 2, 3, 4, 6, 12}\n3. a) Finite set, b) Infinite set, c) Empty set`,
        teacherActivity: "Teacher writes the exercise on the board. Teacher monitors progress and assists learners.",
        pupilActivity: "Learners to write the exercise in their exercise books. Learners to work individually.",
        methods: "Group Work, Individual Practice, Question and Answer"
      },
      {
        content: `REAL-WORLD APPLICATIONS\n\nAPPLICATIONS OF SETS:\n1. Organizing data in statistics\n2. Probability calculations\n3. Database queries in computer science\n4. Classifying objects in daily life\n\nSUMMARY:\n- A set is a collection of well-defined objects\n- Sets are written using curly brackets { }\n- Types: Finite, Infinite, Empty, Equal, Equivalent\n- Set notation: ∈ and ∉\n- Sets are used in many areas of mathematics`,
        teacherActivity: "Teacher consolidates learners' responses and writes the summary on the board. Teacher discusses applications and gives remedial work.",
        pupilActivity: "Learners to listen attentively and write the summary. Learners to share examples of where sets are used.",
        methods: "Review, Consolidation, Discussion"
      }
    ];
  }
  
  // Calculus - Differentiation
  if (topicLower.includes('calculus') || topicLower.includes('differentiation')) {
    return [
      {
        content: `INTRODUCTION TO DIFFERENTIATION\n\nDifferentiation is the process of finding the rate at which a quantity changes. It is a fundamental concept in calculus.\n\nKEY CONCEPTS:\n- Differentiation finds the gradient of a curve at any point\n- The derivative represents the rate of change\n- Notation: dy/dx = f'(x)\n\nRULES OF DIFFERENTIATION:\n- Power Rule: d/dx(xⁿ) = nxⁿ⁻¹\n- Constant Rule: d/dx(c) = 0\n- Sum Rule: d/dx(f+g) = f' + g'`,
        teacherActivity: "Teacher writes the definition and rules on the board. Teacher explains the concept of rate of change with real-life examples.",
        pupilActivity: "Learners to write the notes in their exercise books. Learners to listen attentively and ask questions.",
        methods: "Teacher Exposition, Demonstration, Question and Answer"
      },
      {
        content: `WORKED EXAMPLES\n\nEXAMPLE 1: Power Rule\nDifferentiate y = x³\nSolution: dy/dx = 3x²\n\nEXAMPLE 2: Power Rule with Coefficient\nDifferentiate y = 5x⁴\nSolution: dy/dx = 20x³\n\nEXAMPLE 3: Sum Rule\nDifferentiate y = x² + 3x\nSolution: dy/dx = 2x + 3\n\nEXAMPLE 4: Finding Gradient\nFind the gradient of y = x² at x = 3\nSolution: dy/dx = 2x, at x = 3, gradient = 6`,
        teacherActivity: "Teacher solves the examples on the board step by step. Teacher explains the reasoning behind each step.",
        pupilActivity: "Learners to write the examples in their exercise books. Volunteer learners to go and solve on the board.",
        methods: "Question and Answer, Demonstration, Group Discussion"
      },
      {
        content: `PRACTICE EXERCISES\n\nEXERCISE:\n1. Differentiate y = x⁵\n2. Differentiate y = 3x³\n3. Differentiate y = 2x⁴ + 5x²\n4. Differentiate y = x³ - 4x + 7\n5. Find the gradient of y = x³ at x = 2\n\nEXPECTED ANSWERS:\n1. dy/dx = 5x⁴\n2. dy/dx = 9x²\n3. dy/dx = 8x³ + 10x\n4. dy/dx = 3x² - 4\n5. dy/dx = 3x², at x = 2, gradient = 12`,
        teacherActivity: "Teacher writes the exercise on the board. Teacher monitors progress and assists learners.",
        pupilActivity: "Learners to write the exercise in their exercise books. Learners to work individually.",
        methods: "Group Work, Individual Practice, Question and Answer"
      },
      {
        content: `REAL-WORLD APPLICATIONS\n\nAPPLICATIONS OF DIFFERENTIATION:\n1. Physics: Velocity and acceleration\n2. Economics: Marginal cost and revenue\n3. Engineering: Optimization problems\n4. Biology: Growth rates\n\nSUMMARY:\n- Differentiation finds the rate of change\n- Power rule: d/dx(xⁿ) = nxⁿ⁻¹\n- Gradient of a curve at a point = derivative at that point`,
        teacherActivity: "Teacher consolidates learners' responses and writes the summary on the board. Teacher discusses applications.",
        pupilActivity: "Learners to listen attentively and write the summary.",
        methods: "Review, Consolidation, Discussion"
      }
    ];
  }
  
  // Mensuration - Areas
  if (topicLower.includes('mensuration') || topicLower.includes('area') || topicLower.includes('perimeter') || topicLower.includes('volume')) {
    return [
      {
        content: `INTRODUCTION TO MENSURATION AREAS\n\nMensuration is the branch of mathematics that deals with the measurement of geometric figures such as length, area, and volume. Area is the measure of the surface enclosed by a plane figure.\n\nFORMULAE FOR AREAS:\n- Rectangle: A = L × W\n- Square: A = L²\n- Triangle: A = ½ × base × height\n- Circle: A = πr²\n- Parallelogram: A = base × height\n- Trapezium: A = ½(a+b)h`,
        teacherActivity: "Teacher writes the formulae on the board and explains each formula with clear examples.",
        pupilActivity: "Learners to write the formulae in their exercise books. Learners to listen attentively and identify shapes around them.",
        methods: "Teacher Exposition, Demonstration, Question and Answer"
      },
      {
        content: `WORKED EXAMPLES\n\nEXAMPLE 1: Rectangle\nFind the area of a rectangle with length 12cm and width 8cm.\nSolution: A = 12 × 8 = 96cm²\n\nEXAMPLE 2: Triangle\nFind the area of a triangle with base 10cm and height 6cm.\nSolution: A = ½ × 10 × 6 = 30cm²\n\nEXAMPLE 3: Circle\nFind the area of a circle with radius 7cm. (Take π = 22/7)\nSolution: A = 154cm²\n\nEXAMPLE 4: Trapezium\nFind the area of a trapezium with parallel sides 8cm and 12cm, and height 6cm.\nSolution: A = ½(8+12) × 6 = 60cm²`,
        teacherActivity: "Teacher solves the examples on the board step by step. Teacher emphasizes the importance of using correct formulae and units.",
        pupilActivity: "Learners to write the examples in their exercise books. Volunteer learners to go and solve similar problems on the board.",
        methods: "Question and Answer, Demonstration, Group Discussion"
      },
      {
        content: `PRACTICE EXERCISES\n\nEXERCISE:\n1. Find the area of a rectangle with length 15cm and width 10cm.\n2. Find the area of a triangle with base 14cm and height 8cm.\n3. Find the area of a circle with radius 10cm. (Take π = 3.142)\n4. Find the area of a parallelogram with base 12cm and height 7cm.\n5. Find the area of a trapezium with parallel sides 8cm and 12cm, and height 6cm.\n\nEXPECTED ANSWERS:\n1. A = 150cm²\n2. A = 56cm²\n3. A = 314.2cm²\n4. A = 84cm²\n5. A = 60cm²`,
        teacherActivity: "Teacher writes the exercise on the board. Teacher moves around the class to monitor progress and assist learners.",
        pupilActivity: "Learners to write the exercise in their exercise books. Learners to work individually or in pairs.",
        methods: "Group Work, Individual Practice, Question and Answer"
      },
      {
        content: `REAL-WORLD APPLICATIONS\n\nAPPLICATIONS:\n1. Calculating floor area for tiles/paint\n2. Calculating farm area for seed/fertilizer\n3. Calculating plot area for construction\n4. Calculating circular garden area\n\nSUMMARY:\n- Area is measured in square units (cm², m², km²)\n- Different shapes have different formulae\n- Always include the correct units`,
        teacherActivity: "Teacher consolidates learners' responses and writes the summary on the board. Teacher discusses applications.",
        pupilActivity: "Learners to listen attentively and write the summary.",
        methods: "Review, Consolidation, Discussion"
      }
    ];
  }
  
  // Quadratic Equations
  if (topicLower.includes('quadratic')) {
    return [
      {
        content: `INTRODUCTION TO QUADRATIC EQUATIONS\n\nA quadratic equation is an equation of the form ax² + bx + c = 0, where a, b, and c are constants and a ≠ 0.\n\nMETHODS OF SOLVING QUADRATIC EQUATIONS:\n1. Factorization Method\n2. Completing the Square Method\n3. Quadratic Formula Method\n\nQUADRATIC FORMULA:\nx = [-b ± √(b² - 4ac)] / 2a\n\nThe discriminant (b² - 4ac) determines the nature of roots.`,
        teacherActivity: "Teacher writes the general form of quadratic equation on the board. Teacher explains each method and demonstrates the quadratic formula.",
        pupilActivity: "Learners to write the notes in their exercise books. Learners to listen attentively and ask questions.",
        methods: "Teacher Exposition, Demonstration, Question and Answer"
      },
      {
        content: `WORKED EXAMPLES\n\nEXAMPLE 1: Using Quadratic Formula\nSolve: x² + 5x + 6 = 0\nSolution: x = -2 or x = -3\n\nEXAMPLE 2: Using Factorization\nSolve: x² - 5x + 6 = 0\nSolution: x = 2 or x = 3\n\nEXAMPLE 3: Using Completing the Square\nSolve: x² + 6x - 7 = 0\nSolution: x = 1 or x = -7`,
        teacherActivity: "Teacher solves the examples on the board step by step. Teacher explains each method clearly.",
        pupilActivity: "Learners to write the examples in their exercise books. Volunteer learners to go and solve on the board.",
        methods: "Question and Answer, Demonstration, Group Discussion"
      },
      {
        content: `PRACTICE EXERCISES\n\nSolve the following quadratic equations:\n1. x² + 7x + 12 = 0\n2. x² - 4x - 12 = 0\n3. 2x² + 5x - 3 = 0\n4. x² - 6x + 9 = 0\n5. 2x² - 7x + 3 = 0\n\nEXPECTED ANSWERS:\n1. x = -3 or x = -4\n2. x = 6 or x = -2\n3. x = ½ or x = -3\n4. x = 3 (repeated root)\n5. x = 3 or x = ½`,
        teacherActivity: "Teacher writes the exercise on the board. Teacher monitors progress and assists learners.",
        pupilActivity: "Learners to write the exercise in their exercise books. Learners to work individually.",
        methods: "Group Work, Individual Practice, Question and Answer"
      },
      {
        content: `SUMMARY AND APPLICATIONS\n\nSUMMARY:\n- Quadratic equations are of the form ax² + bx + c = 0\n- Three methods: Factorization, Completing Square, Quadratic Formula\n- Discriminant determines the nature of roots\n\nAPPLICATIONS:\n- Projectile motion in Physics\n- Profit and loss calculations in Business\n- Area problems in Geometry`,
        teacherActivity: "Teacher consolidates learners' responses and writes the summary on the board.",
        pupilActivity: "Learners to listen attentively and write the summary.",
        methods: "Review and Consolidation"
      }
    ];
  }

  if (topicLower.includes('trig') || topicLower.includes('sine') || topicLower.includes('cosine') || topicLower.includes('tangent')) {
    return [
      {
        content: `INTRODUCTION TO TRIGONOMETRY\n\nTrigonometry is the study of relationships between the sides and angles of triangles.\n\nTRIGONOMETRIC RATIOS:\n- sin θ = opposite / hypotenuse\n- cos θ = adjacent / hypotenuse\n- tan θ = opposite / adjacent\n\nSPECIAL ANGLES:\n- sin 30° = ½, cos 30° = √3/2, tan 30° = 1/√3\n- sin 45° = √2/2, cos 45° = √2/2, tan 45° = 1\n- sin 60° = √3/2, cos 60° = ½, tan 60° = √3`,
        teacherActivity: "Teacher writes the trigonometric ratios on the board. Teacher explains using right-angled triangles.",
        pupilActivity: "Learners to write the notes in their exercise books. Learners to listen attentively and identify opposite, adjacent, and hypotenuse.",
        methods: "Teacher Exposition, Demonstration, Question and Answer"
      },
      {
        content: `WORKED EXAMPLES\n\nEXAMPLE 1: Find sin θ, cos θ, and tan θ for a right triangle where opposite = 3, adjacent = 4, hypotenuse = 5.\nSolution: sin θ = 3/5 = 0.6, cos θ = 4/5 = 0.8, tan θ = 3/4 = 0.75\n\nEXAMPLE 2: In a right triangle, sin θ = ½. Find θ.\nSolution: θ = sin⁻¹(½) = 30°`,
        teacherActivity: "Teacher solves the examples on the board step by step. Teacher emphasizes the importance of identifying sides correctly.",
        pupilActivity: "Learners to write the examples in their exercise books. Volunteer learners to go and solve on the board.",
        methods: "Question and Answer, Demonstration, Group Discussion"
      },
      {
        content: `PRACTICE EXERCISES\n\n1. In a right triangle, opposite = 5, adjacent = 12. Find sin θ, cos θ, and tan θ.\n2. If cos θ = ¾, find sin θ and tan θ.\n3. If tan θ = 1, find the value of θ.\n\nEXPECTED ANSWERS:\n1. sin θ = 5/13, cos θ = 12/13, tan θ = 5/12\n2. sin θ = √7/4, tan θ = √7/3\n3. θ = 45°`,
        teacherActivity: "Teacher writes the exercise on the board. Teacher monitors progress and assists learners.",
        pupilActivity: "Learners to write the exercise in their exercise books. Learners to work individually.",
        methods: "Individual Practice, Question and Answer"
      },
      {
        content: `SUMMARY AND APPLICATIONS\n\nSUMMARY:\n- Trigonometry deals with triangle relationships\n- Three main ratios: sine, cosine, tangent\n- Use SOH CAH TOA to remember\n\nAPPLICATIONS:\n- Architecture and construction\n- Navigation and surveying\n- Engineering and physics`,
        teacherActivity: "Teacher consolidates learners' responses and writes the summary on the board.",
        pupilActivity: "Learners to listen attentively and write the summary.",
        methods: "Review and Consolidation"
      }
    ];
  }
  
  // Default - Generic content
  return [
    {
      content: `INTRODUCTION TO ${topic.toUpperCase()}\n\n${topic} is an important concept in ${subject}. It involves understanding the fundamental principles and applications in real-life situations.\n\nKEY CONCEPTS:\n- Understanding the basic principles\n- Identifying different types and categories\n- Applying concepts to solve problems`,
      teacherActivity: `Teacher writes the introduction on the board and explains the concept of ${topic}. Teacher asks learners to give examples of ${topic} in daily life.`,
      pupilActivity: "Learners to write the notes in their exercise books. Learners to listen attentively and participate in class discussions.",
      methods: "Teacher Exposition, Demonstration, Question and Answer"
    },
    {
      content: `MAIN CONTENT AND EXAMPLES\n\nWork through detailed examples showing how to apply the concepts.\n\nStep 1: Identify the key information\nStep 2: Apply the appropriate formula/method\nStep 3: Solve step by step\nStep 4: Check your answer`,
      teacherActivity: `Teacher solves ${topic} problems on the board step by step. Teacher allows learners to ask questions.`,
      pupilActivity: "Learners to listen attentively and take notes. Volunteer learners to go and solve on the board.",
      methods: "Question and Answer, Group Discussion, Demonstration"
    },
    {
      content: `PRACTICE EXERCISES\n\nEXERCISE:\n1. Solve the following problems related to ${topic}\n2. Apply the concepts to solve real-world problems\n3. Identify and correct common mistakes\n\nEXPECTED ANSWERS:\nDetailed solutions showing all steps.`,
      teacherActivity: `Teacher writes the exercise on the board. Teacher provides guidance and support to learners.`,
      pupilActivity: "Learners to write the exercise in their exercise books. Learners to work individually or in groups.",
      methods: "Group Work, Individual Practice, Question and Answer"
    },
    {
      content: `SUMMARY AND CONCLUSION\n\nSUMMARY:\n- Key points covered in the lesson\n- Important formulae or concepts to remember\n- Common applications in daily life\n\nCONCLUSION:\n${topic} is an essential topic in ${subject} that helps develop critical thinking and problem-solving skills.`,
      teacherActivity: "Teacher consolidates learners' responses and writes the summary on the board.",
      pupilActivity: "Learners to listen attentively and write the summary. Learners to ask final questions.",
      methods: "Review and Consolidation"
    }
  ];
}


// ============ CBC VERIFIED LESSON PROGRESSION ============
// Builds the classroom sequence from the selected CDC topic/sub-topic instead
// of the old subject-agnostic templates. Total time is always exactly 80 min.
function generateVerifiedCBCProgression(topic, subtopic, subject, grade, cm = {}) {
  const exactTopic = String(topic || cm.topic || '').trim();
  const exactSubtopic = String(subtopic || cm.subTopic || cm.subtopic || '').trim();
  const focus = exactSubtopic || exactTopic;
  const key = `${exactTopic} ${exactSubtopic}`.toLowerCase();
  const knowledge = String(cm.knowledge || '').trim();
  const standard = String(cm.expectedStandard || cm.expectedStandards || '').trim();
  const competence = String(cm.specificCompetence || cm.specificCompetences || '').trim();

  // CBC sample supplied by the user uses this progression structure:
  // INTRODUCTION, LESSON DEVELOPMENT, ACTIVITY 1, ACTIVITY 2,
  // EXERCISE and CONCLUSION, with teacher role, learner role and assessment criteria.
  // Use topic-specific activities rather than generic AI placeholders.
  if (String(subject).toLowerCase() === 'biology' && /ecosystem|ecological|biotic|abiotic|food chain|food web/i.test(key)) {
    return [
      { stage: 'INTRODUCTION', time: '5 min', teacherRole: 'Ask learners what living and non-living things they can identify in the school environment. Introduce the lesson on ecosystems and connect responses to the topic.', learnerRole: 'Observe the surroundings, answer questions and mention examples of living and non-living components.', assessmentCriteria: 'Learners correctly identify at least one living and one non-living component.' },
      { stage: 'LESSON DEVELOPMENT', time: '10 min', teacherRole: 'Explain the meaning of an ecosystem and distinguish biotic components from abiotic components using familiar local examples.', learnerRole: 'Listen, ask questions, give examples and record the meanings of ecosystem, biotic and abiotic components.', assessmentCriteria: 'Learners distinguish biotic from abiotic components using correct examples.' },
      { stage: 'ACTIVITY 1', time: '15 min', teacherRole: 'Organise groups to observe the school garden or a local environment. Guide learners to list and classify organisms and physical factors observed.', learnerRole: 'Work in groups to observe, list and classify organisms and physical factors as biotic or abiotic.', assessmentCriteria: 'Learners correctly classify the majority of observed components.' },
      { stage: 'ACTIVITY 2', time: '15 min', teacherRole: 'Guide learners to construct simple food chains and discuss producers, consumers and decomposers and their interdependence.', learnerRole: 'Construct food chains from local examples and identify producers, consumers and decomposers.', assessmentCriteria: 'Learners construct a logical food chain and correctly identify the roles of organisms.' },
      { stage: 'EXERCISE', time: '25 min', teacherRole: 'Give individual questions and a short application task on ecosystem components, interactions and the effect of removing one component. Mark and discuss responses.', learnerRole: 'Complete the questions independently, explain relationships in the ecosystem and correct errors after feedback.', assessmentCriteria: 'Learners accurately answer the questions and explain at least one interaction in an ecosystem.' },
      { stage: 'CONCLUSION', time: '10 min', teacherRole: 'Summarise the meaning of an ecosystem, biotic and abiotic components, food chains and interdependence. Ask brief review questions.', learnerRole: 'State key points, answer review questions and give one example of how organisms depend on their environment.', assessmentCriteria: 'Learners accurately state the key concepts and give a relevant example.' }
    ];
  }

  const contentEvidence = knowledge ? `Use the verified curriculum content as the starting point: ${knowledge.slice(0, 900)}` : `Develop the lesson around ${focus} without introducing unrelated content.`;
  const competenceText = competence || `demonstrate the stated competence in ${focus}`;
  return [
    { stage: 'INTRODUCTION', time: '5 min', teacherRole: `Ask focused questions to activate prior knowledge directly related to ${focus}. Introduce the lesson and link learners' responses to the new learning.`, learnerRole: `Answer questions and share relevant prior knowledge about ${focus}.`, assessmentCriteria: `Learners give relevant responses related to ${focus}.` },
    { stage: 'LESSON DEVELOPMENT', time: '10 min', teacherRole: `Explain the key ideas of ${focus} using appropriate subject-specific examples, diagrams or demonstrations. ${contentEvidence}`, learnerRole: `Listen, observe, ask questions and record the important points about ${focus}.`, assessmentCriteria: `Learners identify the main ideas of ${focus}.` },
    { stage: 'ACTIVITY 1', time: '15 min', teacherRole: `Organise a learner-centred activity in which learners investigate or classify information related to ${focus}. Guide groups and check understanding.`, learnerRole: `Work individually or in groups to investigate, classify, discuss and record findings about ${focus}.`, assessmentCriteria: `Learners complete the activity accurately and participate appropriately.` },
    { stage: 'ACTIVITY 2', time: '15 min', teacherRole: `Provide a second practical, discussion or application activity directly related to ${focus}. Correct misconceptions and encourage learners to justify their answers.`, learnerRole: `Apply the new knowledge to the activity, discuss findings and justify responses.`, assessmentCriteria: `Learners apply the concept correctly and justify their responses.` },
    { stage: 'EXERCISE', time: '25 min', teacherRole: `Set individual questions/tasks aligned to ${competenceText}. Supervise, mark selected responses and provide feedback.`, learnerRole: `Complete the exercise independently and correct errors after feedback.`, assessmentCriteria: standard ? `Learner responses provide evidence towards the expected standard: ${standard.slice(0, 500)}` : `Learners demonstrate the stated competence through accurate responses.` },
    { stage: 'CONCLUSION', time: '10 min', teacherRole: `Summarise the essential learning from ${focus}, ask review questions and identify learners needing remedial support.`, learnerRole: `State the key learning points and answer the review/exit questions.`, assessmentCriteria: `Learners accurately state the key learning and its application.` }
  ];
}

function sanitizeCBCReferenceList(refs, subject, grade, term, curriculumContext) {
  const arr = Array.isArray(refs) ? refs : (refs ? [refs] : []);
  const cleaned = arr.map(v => String(v ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .filter(v => !/not for syllabi|-->\s*term\s*\d|\b\d{1,2}\/\d{1,2}\/\d{4}\b|\b\d{3,4}\s+open\b|\b\d+\s+open\b/i.test(v));
  const official = (() => { try { return getReferenceTitles({ subject, grade, term, context: curriculumContext }); } catch (_) { return []; } })();
  const officialClean = (Array.isArray(official) ? official : []).map(v => String(v ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .filter(v => !/not for syllabi|-->\s*term\s*\d|\b\d{1,2}\/\d{1,2}\/\d{4}\b|\b\d{3,4}\s+open\b|\b\d+\s+open\b/i.test(v));
  return [...new Set([...officialClean, ...cleaned])].slice(0, 5);
}

function repairCBCLessonContent(aiContent, topic, subtopic, subject, grade, term, curriculumContext, profile) {
  const cm = curriculumContext?.matched ? (curriculumContext.match || {}) : {};
  const focus = subtopic || cm.subTopic || cm.subtopic || topic;
  const biologyEcology = String(subject).toLowerCase() === 'biology' && /ecology|ecosystem|ecological|biotic|abiotic|food chain|food web/i.test(`${topic} ${subtopic}`);
  if (biologyEcology && !cm.specificCompetence && !cm.specificCompetences) {
    aiContent.specificCompetence = 'Demonstrate understanding of ecological relationships by identifying biotic and abiotic components of an ecosystem and explaining how organisms interact with one another and with their physical environment.';
    aiContent.expectedStandard = 'Learners identify and classify biotic and abiotic components and explain simple ecological relationships using relevant local examples.';
    aiContent.lessonGoal = 'By the end of the lesson, learners will be able to define ecology, identify and classify biotic and abiotic components, and explain simple relationships among organisms and their environment.';
    aiContent.priorKnowledge = 'Learners should be able to identify common living organisms and non-living things in their surroundings and describe simple relationships between organisms and their environment.';
  }

  aiContent.subtopic = subtopic || cm.subTopic || cm.subtopic || aiContent.subtopic || '';
  aiContent.specificCompetence = cm.specificCompetence || cm.specificCompetences || aiContent.specificCompetence ||
    `Demonstrate understanding of ${focus} through appropriate ${subject} activities.`;
  aiContent.expectedStandard = cm.expectedStandard || cm.expectedStandards || aiContent.expectedStandard ||
    `Learners demonstrate the stated competence in ${focus}.`;

  if (Array.isArray(cm.competences) && cm.competences.length) {
    aiContent.generalCompetences = cm.competences;
  } else if (!Array.isArray(aiContent.generalCompetences) || !aiContent.generalCompetences.length) {
    aiContent.generalCompetences = profile.competences;
  }

  // Keep the specific competence curriculum-grounded when CDC matching succeeds.
  // When no verified competence is available, use a measurable, topic-specific
  // fallback rather than the vague phrase "demonstrate understanding".
  if (!cm.specificCompetence && !cm.specificCompetences && !biologyEcology) {
    aiContent.specificCompetence = `Demonstrate understanding of ${focus} by identifying key concepts, explaining relevant biological or subject-specific relationships, and applying the knowledge in an appropriate classroom task.`;
  }

  // Never allow the generic maths/problem-solving fallback language to leak
  // into non-mathematics CBC lessons.
  if (!/math|account|commerce|physics|chemistry/i.test(subject)) {
    const bad = /accuracy in computing|solve (a|the) .*problem|formulae|quadratic|trigonometry|calculus/i;
    if (bad.test(String(aiContent.rationale || ''))) {
      aiContent.rationale = `This lesson develops learners' understanding of ${focus} within ${subject}, with emphasis on accurate subject-specific reasoning and real-life relevance.`;
    }
    if (biologyEcology) {
      aiContent.rationale = 'Ecology helps learners understand relationships between living organisms and their environment. The lesson uses familiar local examples to develop awareness of biodiversity, environmental conservation and responsible use of natural resources.';
      aiContent.learningOutcomes = [
        'Define ecology and explain the meaning of an ecosystem',
        'Identify and classify biotic and abiotic components in a local environment',
        'Explain simple interactions among organisms and between organisms and their physical environment',
        'Construct or interpret a simple food chain using local examples'
      ];
      aiContent.learnersEvaluation = [
        'Define ecology and an ecosystem',
        'Classify given examples as biotic or abiotic',
        'Explain one relationship between organisms and their environment',
        'Construct a simple food chain and identify the producer and consumers'
      ];
    } else {
      aiContent.learningOutcomes = [
        `Define and identify the key concepts related to ${focus}`,
        `Explain the main relationships, processes or features involved in ${focus}`,
        `Apply knowledge of ${focus} to complete an appropriate ${subject} task`,
        `Demonstrate the stated competence through accurate responses and participation in the lesson`
      ];
      aiContent.learnersEvaluation = [
        `Define or identify the key concept(s) of ${focus}`,
        `Explain the main idea, relationship or process involved in ${focus}`,
        `Complete an application task based on ${focus}`,
        `Give evidence that demonstrates the stated competence`
      ];
    }
  } else {
    aiContent.learningOutcomes = [
      `Define and identify the key concepts related to ${focus}`,
      `Explain the relevant ${subject} method, rule, process or relationship in ${focus}`,
      `Apply the relevant ${subject} method or concept to ${focus} in a structured task`,
      `Demonstrate the stated competence through accurate working or responses`
    ];
  }

  if (!biologyEcology) {
    aiContent.lessonGoal = cm.specificCompetence || cm.specificCompetences
      ? `By the end of the lesson, learners will be able to ${String(cm.specificCompetence || cm.specificCompetences).replace(/[.]$/, '')}.`
      : `By the end of the lesson, learners will be able to identify the key concepts of ${focus}, explain the main ideas or relationships, and apply the knowledge in an appropriate ${subject} task.`;
    aiContent.priorKnowledge = `Learners should have prerequisite knowledge directly related to ${focus}.`;
  }
  aiContent.teacherEvaluation = `Teacher reflection: record evidence of learner achievement of the specific competence and expected standard; identify learners needing remediation and learners requiring extension; record what should be improved in the next lesson.`;
  aiContent.lessonEvaluation = `Evaluate learner evidence against the specific competence and expected standard for ${focus}. Record strengths, misconceptions and follow-up action.`;

  const officialRefs = sanitizeCBCReferenceList([], subject, grade, term, curriculumContext);
  if (officialRefs.length) aiContent.references = officialRefs;
  else if (cm.reference) aiContent.references = [cm.reference];
  else if (cm.cdcResourceTitle) aiContent.references = [`${cm.cdcResourceTitle} — CDC Digital Library`];
  else {
    const refs = Array.isArray(aiContent.references) ? aiContent.references : [];
    aiContent.references = refs.filter(r => !/not for syllabi|teacher-provided curriculum materials/i.test(String(r)));
    if (!aiContent.references.length) {
      aiContent.references = [`Ministry of Education — ${subject} Curriculum`, "Biology Learner's Book / Teacher's Guide"];
    }
  }

  // Preserve a valid, detailed DeepSeek progression. Do NOT replace it merely
  // because one phrase is generic; doing that can destroy otherwise excellent
  // topic-specific content. Rebuild only when the progression is missing, too
  // short, or structurally malformed. The final specificity gate below handles
  // genuinely generic content and requests a targeted regeneration.
  const lp = Array.isArray(aiContent.lessonProgression) ? aiContent.lessonProgression : [];
  const validLP = lp.length >= 6 && lp.every(x => x && x.stage && x.time && x.teacherRole && x.learnerRole && x.assessmentCriteria);
  if (!validLP) {
    aiContent.lessonProgression = generateVerifiedCBCProgression(topic, subtopic, subject, grade, cm);
  }
  return aiContent;
}

// ============ CBC LESSON PROMPT ============
function generateCBCPrompt(topic, grade, subject, classSize, user, subtopic, term = '', curriculumContext = null) {
  const size = parseInt(classSize) || 40;
  const boys = Math.floor(size / 2) || 18;
  const girls = Math.ceil(size / 2) || 22;
  const profile = getCBCSubjectProfile(subject);
  const cm = curriculumContext?.matched ? (curriculumContext.match || {}) : {};
  const verifiedCompetences = Array.isArray(cm.competences) ? cm.competences : [];
  const verifiedResources = Array.isArray(cm.resources) ? cm.resources : (Array.isArray(cm.aids) ? cm.aids : []);
  const verifiedMethods = Array.isArray(cm.methods) ? cm.methods : (cm.methods ? [cm.methods] : []);
  const verifiedOutcomes = cm.specificCompetence || cm.specificCompetences || '';
  const verifiedStandard = cm.expectedStandard || cm.expectedStandards || '';
  const verifiedKnowledge = cm.knowledge || '';
  const verifiedSkills = cm.skills || '';
  const lessonProgression = [];

  return `
You are an expert Zambian teacher creating a CBC (Competence-Based Curriculum) lesson plan for ${grade} ${subject} on the topic: "${topic}"${subtopic ? ` and sub-topic "${subtopic}"` : ''}.
Term: ${term || 'not supplied'}.

SUBJECT-SPECIFIC CBC PROFILE:
Subject family: ${profile.family}
Recommended learning environment: ${profile.environment}
Recommended methods: ${profile.methods.join(', ')}
Subject-specific activity guidance: ${profile.activityGuidance}

CURRICULUM SOURCE CONTROL:
${formatContext(curriculumContext)}

CURRICULUM PRIORITY RULES:
1. A verified curriculum match is authoritative. Preserve its exact topic, sub-topic, specific competence, expected standard, competences, knowledge, skills, methods and resources whenever those fields are supplied.
2. Do not replace an official specific competence or expected standard with generic wording.
3. Do not invent official curriculum codes, page numbers, module titles, textbook titles, quotations or references.
4. Build activities directly from the selected topic/sub-topic and verified curriculum content. The activities must be recognisably appropriate for ${subject}; never copy activities from another subject.
5. Materials must be appropriate to ${subject} and this exact topic. Never automatically include food, specimens, laboratory apparatus, computers, maps or other objects unless they fit the topic.
6. If a curriculum field is unavailable, create a pedagogically appropriate value using the subject profile, but do not present it as an official curriculum statement.
7. Use learner-centred CBC pedagogy: participation, investigation, collaboration, communication, application and assessment of the stated competence.
8. The lesson progression MUST total exactly 80 minutes.
9. DETAIL STANDARD: Write a fully teachable lesson, not a summary. Every stage must contain concrete, topic-specific teaching content, teacher actions, learner actions and observable assessment evidence.
10. The LESSON DEVELOPMENT must state the actual concepts, definitions, rules, principles, processes, examples, calculations, cases, texts, procedures or practical steps appropriate to the exact topic.
11. ACTIVITY 1 and ACTIVITY 2 must contain real learner tasks/questions/investigations appropriate to the subject, with what learners are expected to produce or demonstrate.
12. The EXERCISE must contain actual topic-specific questions/tasks, not phrases such as 'give appropriate questions' or 'apply the concept'.
13. Avoid generic filler such as 'explain the key ideas', 'use appropriate examples', 'complete an appropriate task' unless followed by the actual content/examples/task.
14. Do not copy Biology-style activities into Mathematics, Chemistry, Civic Education, Languages, Home Management or other subjects. Use the subject's genuine methods and content.
15. Make the lesson detailed enough that another teacher could teach the 80-minute lesson directly from the generated plan.

VERIFIED CURRICULUM FIELDS TO PRESERVE WHEN PRESENT:
Specific competence: ${verifiedOutcomes || '[not supplied]'}
Expected standard: ${verifiedStandard || '[not supplied]'}
General competences: ${verifiedCompetences.length ? JSON.stringify(verifiedCompetences) : '[not supplied]'}
Knowledge: ${verifiedKnowledge || '[not supplied]'}
Skills: ${verifiedSkills || '[not supplied]'}
Resources: ${verifiedResources.length ? JSON.stringify(verifiedResources) : '[not supplied]'}
Methods: ${verifiedMethods.length ? JSON.stringify(verifiedMethods) : '[not supplied]'}

TARGET OUTPUT:
Return ONLY valid JSON matching this structure. Do not add markdown or commentary.

{
  "title": "${topic}",
  "grade": "${grade}",
  "subject": "${subject}",
  "subtopic": "${subtopic || ''}",
  "teacherName": "${user.fullName || 'MR/MRS'}",
  "school": "${user.school || ''}",
  "date": "${new Date().toISOString().split('T')[0]}",
  "time": "10:20-11:40",
  "duration": "80 MINUTES",
  "classSize": ${size},
  "boys": ${boys},
  "girls": ${girls},
  "generalCompetences": ${JSON.stringify(verifiedCompetences.length ? verifiedCompetences : profile.competences)},
  "specificCompetence": ${JSON.stringify(verifiedOutcomes || `Demonstrate understanding of ${subtopic || topic} through subject-appropriate learning activities`)},
  "lessonGoal": "Write a concise measurable goal derived from the specific competence and exact topic/sub-topic.",
  "rationale": "Explain why this exact topic/sub-topic matters in ${subject}, using subject-appropriate learning and real-life relevance.",
  "priorKnowledge": "State realistic prerequisite knowledge directly related to this topic/sub-topic.",
  "references": ["Use only verified curriculum references available in the source context."],
  "learningEnvironment": ${JSON.stringify(profile.environment)},
  "materials": ${JSON.stringify(verifiedResources.length ? verifiedResources : profile.materials)},
  "expectedStandard": ${JSON.stringify(verifiedStandard || `Learners demonstrate the stated competence for ${subtopic || topic}.`)},
  "lessonProgression": "RETURN EXACTLY SIX COMPLETED CBC STAGE OBJECTS; DO NOT RETURN AN EMPTY ARRAY. Follow the six stages and times specified above.",
  "homework": "Give a short subject-specific task that reinforces the exact topic/sub-topic without introducing unrelated content.",
  "lessonEvaluation": "Evaluate whether learners achieved the stated specific competence and expected standard using evidence from the lesson.",
  "teacherEvaluation": "Leave a teacher reflection template: record evidence of learner achievement, learners needing remediation, learners needing extension, and improvements for the next lesson. Do not claim the lesson has already happened.",
  "learningOutcomes": ["Use the verified specific competence as the main outcome", "Add 2-3 measurable outcomes directly derived from the exact topic/sub-topic"],
  "learnersEvaluation": ["Give concise learner-check questions/tasks directly assessing the specific competence"],
  "teachingAids": ${JSON.stringify(verifiedResources.length ? verifiedResources : profile.materials)},
  "curriculum": "cbc"
}
`;
}
// ============ OBC LESSON PROMPT ============

// ============ LESSON QUALITY GATE ============
// Prevents generic/template text from reaching the saved lesson. A lesson is
// considered specific only when its learning points, activities and assessment
// repeatedly refer to the actual topic/subtopic and contain concrete content.
function lessonSpecificityTerms(topic, subtopic) {
  const raw = `${subtopic || ''} ${topic || ''}`.toLowerCase();
  const words = raw.split(/[^a-z0-9]+/).filter(w => w.length >= 4);
  const variants = [];
  for (const w of words) {
    variants.push(w);
    if (w.endsWith('ies') && w.length > 4) variants.push(w.slice(0, -3) + 'y');
    if (w.endsWith('s') && !w.endsWith('ss') && w.length > 4) variants.push(w.slice(0, -1));
  }
  return [...new Set(variants)];
}

function hasGenericLessonFiller(text) {
  return /using appropriate examples|subject-appropriate examples|relevant subject questions or activities|appropriate classroom task|appropriate task|key points of .* and identify|main concepts, terms, processes or structures related to|apply knowledge of .* to relevant|learners have ideas about the topic|teacher revises through the previous lesson|teacher explains the main content of/i.test(String(text || ''));
}


function normalizeCBCProgressionRows(rows) {
  if (!Array.isArray(rows) || rows.length !== 6) return rows || [];
  const requiredStages = [
    'INTRODUCTION',
    'LESSON DEVELOPMENT',
    'ACTIVITY 1',
    'ACTIVITY 2',
    'EXERCISE',
    'CONCLUSION'
  ];
  const requiredTimes = ['5 min', '10 min', '15 min', '15 min', '25 min', '10 min'];

  return rows.map((r, i) => {
    const row = r && typeof r === 'object' ? { ...r } : {};
    row.stage = requiredStages[i];
    row.time = requiredTimes[i];
    row.teacherRole = String(
      row.teacherRole || row.teacherActivities || row.teacherActivity || ''
    ).trim();
    row.learnerRole = String(
      row.learnerRole || row.learnerActivities || row.learnerActivity ||
      row.pupilActivities || row.pupilActivity || ''
    ).trim();
    row.assessmentCriteria = String(
      row.assessmentCriteria || row.assessment || row.assessmentTask || ''
    ).trim();
    return row;
  });
}


function normalizeOBCDevelopmentRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => ({
    ...r,
    time: r?.time || r?.duration || '',
    learningPoints: r?.learningPoints || r?.content || r?.learningPoint || r?.learningContent || '',
    teacherActivities: r?.teacherActivities || r?.teacherActivity || r?.teacherRole || '',
    pupilActivities: r?.pupilActivities || r?.pupilActivity || r?.learnerActivities || r?.learnerRole || '',
    methods: r?.methods || r?.method || r?.teachingMethods || 'Question and Answer, Discussion'
  }));
}

function isTopicSpecificLesson(content, topic, subtopic, curriculumType) {
  if (!content || typeof content !== 'object') return false;
  const rows = curriculumType === 'cbc' ? content.lessonProgression : content.lessonDevelopment;
  if (!Array.isArray(rows) || rows.length < (curriculumType === 'cbc' ? 6 : 5)) return false;

  const combined = rows.map(r => JSON.stringify(r)).join(' ').toLowerCase();
  const focus = String(subtopic || topic || '').trim();
  const topicText = String(topic || '').trim();
  const focusWords = lessonSpecificityTerms(focus, '');
  const topicWords = lessonSpecificityTerms(topicText, '');

  const genericFiller = hasGenericLessonFiller(combined);

  const countHits = (words) => words.reduce((n, term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return n + ((combined.match(new RegExp(`\\b${escaped}\\b`, 'gi')) || []).length);
  }, 0);
  const focusHits = countHits(focusWords);
  const topicHits = countHits(topicWords);

  // A valid lesson may naturally use synonyms rather than repeating the exact
  // topic title. For short/single-word topics, 2 occurrences are sufficient;
  // for longer subtopics, require evidence from the selected focus OR the
  // parent topic, plus concrete subject content.
  const concreteEvidence = /\b(defin|explain|identify|state|describe|compare|predict|observe|measure|draw|label|calculate|classif|investigat|experiment|demonstrat|analyse|analyz|apply|solve|differentiat|discuss|construct|plot|name)\w*/i.test(combined);
  const focusPass = focusWords.length ? focusHits >= Math.min(3, Math.max(2, focusWords.length)) : false;
  const topicPass = topicWords.length ? topicHits >= 3 : false;
  // Generic wording is acceptable only when the lesson also contains strong
  // concrete evidence and repeated selected-topic terminology. This prevents
  // a harmless phrase from rejecting an otherwise valid lesson.
  if (!concreteEvidence || (!focusPass && !topicPass)) return false;
  if (genericFiller && !concreteEvidence) return false;

  if (curriculumType === 'cbc') {
    const normalizedRows = normalizeCBCProgressionRows(rows);
    if (normalizedRows.length !== 6) return false;
    return normalizedRows.every(r => {
      const teacher = r.teacherRole || r.teacherActivities || r.teacherActivity || '';
      const learner = r.learnerRole || r.learnerActivities || r.learnerActivity || r.pupilActivities || r.pupilActivity || '';
      const assessment = r.assessmentCriteria || r.assessment || r.assessmentTask || '';
      const time = r.time || r.duration || '';
      return [r.stage, time, teacher, learner, assessment].every(v => String(v).trim().length >= 10);
    });
  }

  const normalizedRows = normalizeOBCDevelopmentRows(rows);
  if (normalizedRows.length < 5) return false;
  return normalizedRows.every(r => {
    const values = [r.time, r.learningPoints, r.teacherActivities, r.pupilActivities, r.methods];
    return values.every(v => String(v || '').trim().length >= 2);
  });
}
function buildSpecificityRepairPrompt(topic, subtopic, subject, grade, curriculumType, curriculumContext) {
  const isCBC = curriculumType === 'cbc';
  return `
REPAIR THIS LESSON PLAN. The previous response was rejected because it contained generic/template teaching language.

Selected curriculum: ${curriculumType.toUpperCase()}
Subject: ${subject}
Grade/Class: ${grade}
Topic: ${topic}
Subtopic: ${subtopic || '[none supplied]'}

SOURCE CONTEXT:
${formatContext(curriculumContext)}

NON-NEGOTIABLE RULES:
1. Write ONLY about the exact selected topic/subtopic. Do not teach the broader subject instead.
2. Every learning point must contain concrete facts, definitions, principles, processes, formulas, examples, cases, procedures, diagrams to draw, calculations, experiments or other actual content appropriate to ${subject}.
3. Every teacher activity must state exactly what the teacher explains, writes, demonstrates, displays, asks or corrects.
4. Every learner activity must state exactly what learners answer, calculate, classify, draw, discuss, practise, investigate or produce.
5. Assessment must contain actual questions/tasks about ${subtopic || topic}.
6. NEVER write phrases such as "appropriate examples", "relevant subject questions", "apply the concept", "key points", "subject-appropriate activity", or "main concepts" without immediately specifying the actual content.
7. Do not invent official curriculum wording. Use source context when supplied; otherwise label generated pedagogical content as ordinary lesson content, not as an official syllabus statement.
8. Do not copy content from another subject.
9. Return ONLY valid JSON.

REQUIRED DEVELOPMENT FORMAT:
${isCBC ? `lessonProgression: return exactly 6 fully written objects in this exact order: INTRODUCTION (5 min), LESSON DEVELOPMENT (10 min), ACTIVITY 1 (15 min), ACTIVITY 2 (15 min), EXERCISE (25 min), CONCLUSION (10 min). Each object MUST contain stage, time, teacherRole, learnerRole and assessmentCriteria. Do not return an empty array. For the selected topic, write the actual facts, examples, questions, procedures and learner products in every row.` : `lessonDevelopment: exactly 5 stages with these times: 10 min, 25 min, 20 min, 15 min, 10 min. Each object requires time, learningPoints, teacherActivities, pupilActivities and methods.`}
`;
}

function generateOBCPrompt(topic, grade, subject, classSize, user, subtopic, term = '', curriculumContext = null) {
  const size = parseInt(classSize) || 40;
  const boys = Math.floor(size / 2) || 18;
  const girls = Math.ceil(size / 2) || 22;
  
  // Generate lesson development content based on topic
  const lessonDevelopment = generateVerifiedOBCDevelopment(topic, subtopic, subject, grade);
  
  return `
You are an expert Zambian teacher creating an OBC (legacy Outcome-Based Education / Objective-Based Curriculum) lesson plan for ${grade} ${subject} on the topic: "${topic}".
Term: ${term || 'not supplied'}.

LEGACY OBC SOURCE CONTROL:
${formatContext(curriculumContext)}

CURRICULUM PRIORITY RULES:
1. If a verified legacy OBC source match is supplied above, it is authoritative for the topic, subtopic, objectives/outcomes, methods, aids, knowledge, skills and values.
2. Do NOT use 2024 CBC topic names, competences, expected standards or CBC terminology when OBC is selected.
3. Preserve the verified OBC wording where supplied.
4. Do not invent official OBC codes, page numbers, textbook titles or source claims.
5. If no verified OBC source match exists, generate pedagogically useful legacy OBC content but clearly avoid claiming it is an official syllabus statement.
6. DETAIL STANDARD: The plan must be fully teachable and content-rich for the exact topic and subtopic.
7. TOPIC LOCK: The subtopic controls the lesson content. If topic='Sense Organs' and subtopic='Eye Disorders', teach eye disorders—not sense organs generally.
8. CONTENT DENSITY: Each learningPoints entry must contain at least 2-4 concrete topic facts, relationships, examples, procedures or questions.
9. Learning Points must contain actual subject content: definitions, facts, principles, procedures, worked examples, calculations, cases, texts, practical steps or other concrete material relevant to the topic.
10. Teacher Activities must describe exactly what the teacher explains, demonstrates, asks, writes, displays, checks or corrects.
11. Pupil Activities must describe exactly what learners do, answer, calculate, discuss, draw, classify, practise, demonstrate or produce.
12. Include real topic-specific questions/tasks in guided practice and individual assessment. Do not use generic filler or empty placeholders.
13. Use genuine methods for the selected subject; do not force Biology, laboratory or generic group activities into unrelated subjects.
14. Make the lesson detailed enough that another teacher could teach the 80-minute lesson directly from the generated plan.

⚠️ CRITICAL: You MUST return ONLY valid JSON that EXACTLY matches this OBC lesson structure. The lessonDevelopment array MUST have content with all required fields including content, teacherActivity, pupilActivity, and methods. The content field MUST contain actual lesson content with examples, not empty placeholders.

{
  "title": "${topic}",
  "grade": "${grade}",
  "subject": "${subject}",
  "subtopic": "${subtopic || ''}",
  "teacherName": "${user.fullName || 'MR/MRS'}",
  "school": "${user.school || ''}",
  "date": "${new Date().toISOString().split('T')[0]}",
  "duration": "80 MINUTES",
  "classSize": ${size},
  "boys": ${boys},
  "girls": ${girls},
  "references": [
    "Progress in ${subject} Grade ${grade}",
    "Teacher's Guide"
  ],
  "teachingAids": [
    "Learners book",
    "Chalk board",
    "Chart",
    "Diagrams"
  ],
  "prerequisiteKnowledge": "Learners have basic knowledge of ${topic} from previous lessons.",
  "lessonIntroduction": "Teacher revises through the previous lesson and introduces the topic.",
  "rationale": "Develop learners knowledge and understanding of ${topic} using appropriate OBC teaching methods and subject-specific skills and values.",
  "learningOutcomes": [
    "By the end of this lesson, learners should be able to:",
    "Define ${topic}",
    "Explain the concept of ${topic}",
    "Apply knowledge of ${topic} to relevant subject questions or activities",
    "Explain the importance or application of ${topic}"
  ],
  "lessonDevelopment": [
    {"time":"10 min","learningPoints":"Write concrete content for the selected subtopic, including definitions, facts, relationships or procedures.","teacherActivities":"State exactly what the teacher explains, demonstrates, writes or asks about the selected subtopic.","pupilActivities":"State exactly what learners answer, calculate, classify, draw, discuss or practise.","methods":"Name the actual teaching method used."}
  ],
  "learnersEvaluation": [
    "Define ${topic} in your own words",
    "Give two examples of ${topic}",
    "Apply your knowledge of ${topic} to a relevant subject question or activity",
    "Explain the importance or application of ${topic}"
  ],
  "expectedAnswers": [
    "Correct definition of ${topic}",
    "Two valid examples of ${topic}",
    "Correct solution to the ${topic} problem",
    "Clear explanation of the importance of ${topic}"
  ],
  "lessonConclusion": "Teacher concludes lesson by revising through the lesson with learners to help remedial learners.",
  "learnersEvaluationText": "Space for teacher's assessment of learner performance",
  "teacherEvaluation": "Lesson reflection: record learner achievement, difficulties observed, participation and remedial or follow-up action required.",
  "curriculum": "obc"
}
`;
}


function generateVerifiedOBCDevelopment(topic, subtopic, subject, grade) {
  const t = String(topic || '').trim();
  const st = String(subtopic || '').trim();
  const key = `${t} ${st}`.toLowerCase();

  if (subject.toLowerCase() === 'biology' && (key.includes('eye disorders') || (key.includes('eye') && key.includes('disorder')))) {
    return [
      {
        time: '10 min',
        learningPoints: `INTRODUCTION: EYE DISORDERS\n\nAn eye disorder is a condition that affects the normal structure or functioning of the eye and may reduce the quality of vision. The lesson focuses on common eye disorders, their causes, symptoms and correction.\n\nKey disorders introduced: myopia (short-sightedness), hypermetropia/hyperopia (long-sightedness), presbyopia, astigmatism and cataract.`,
        teacherActivities: 'Teacher displays a diagram of the eye and introduces eye disorders. Teacher asks: What happens when a person cannot see distant objects clearly? What is meant by short-sightedness and long-sightedness? Teacher states that the lesson will distinguish disorders by their effects on vision and methods of correction.',
        pupilActivities: 'Learners observe the eye diagram, answer the introductory questions, distinguish clear vision from impaired vision and record the definition of an eye disorder.',
        methods: 'Question and Answer, Teacher Exposition, Demonstration'
      },
      {
        time: '25 min',
        learningPoints: `COMMON REFRACTIVE EYE DISORDERS\n\n1. Myopia (short-sightedness): near objects are seen clearly but distant objects appear blurred. The image tends to form in front of the retina, and it is corrected using a concave (diverging) lens.\n2. Hypermetropia/hyperopia (long-sightedness): distant objects may be seen more clearly than near objects. The image tends to form behind the retina, and it is corrected using a convex (converging) lens.\n3. Presbyopia: an age-related reduction in the ability of the eye to focus on near objects because the lens becomes less flexible and accommodation becomes weaker. It is commonly corrected with suitable converging reading lenses, or bifocal/progressive lenses where required.\n4. Astigmatism: uneven curvature of the cornea or lens causes blurred or distorted vision. It is corrected with cylindrical lenses.`,
        teacherActivities: 'Teacher explains each refractive disorder using ray diagrams. Teacher draws the retina, normal focal point, myopic focal point and hypermetropic focal point on the board. Teacher shows how concave lenses diverge light rays and convex lenses converge light rays, then explains cylindrical correction for astigmatism.',
        pupilActivities: 'Learners copy and label the ray diagrams, complete a table showing disorder, characteristic symptom, cause/effect on focusing and corrective lens, and answer oral questions comparing myopia with hypermetropia.',
        methods: 'Teacher Exposition, Board Illustration, Demonstration, Question and Answer'
      },
      {
        time: '20 min',
        learningPoints: `OTHER COMMON EYE CONDITIONS AND GUIDED APPLICATION\n\nCataract occurs when the normally transparent lens becomes cloudy, causing blurred or hazy vision and, in advanced cases, serious visual impairment. Treatment may involve surgical removal of the cloudy lens and replacement with an artificial intraocular lens.\n\nGuided classification task: learners match each condition to its main feature/correction: myopia → blurred distant vision → concave lens; hypermetropia → difficulty with near vision → convex lens; astigmatism → distorted/blurred vision → cylindrical lens; presbyopia → age-related difficulty focusing near → reading/bifocal/progressive correction; cataract → cloudy lens → medical/surgical management.`,
        teacherActivities: 'Teacher gives learners disorder-and-correction cards or a board table. Teacher asks groups to match each disorder with its main visual effect and correction, then checks why a concave lens is used for myopia and a convex lens for hypermetropia. Teacher corrects misconceptions.',
        pupilActivities: 'Learners work in groups to match disorders, symptoms and corrections, complete the classification table, explain two matches to the class and correct their notes after feedback.',
        methods: 'Group Work, Matching Activity, Discussion, Question and Answer'
      },
      {
        time: '15 min',
        learningPoints: `INDIVIDUAL ASSESSMENT: EYE DISORDERS\n\n1. Define an eye disorder.\n2. Distinguish between myopia and hypermetropia.\n3. State the corrective lens used for myopia and explain its action.\n4. State the corrective lens used for hypermetropia and explain its action.\n5. State one cause/effect and one correction for astigmatism.\n6. Explain why presbyopia commonly affects near vision in older people.\n7. State what happens to the lens in a cataract.`,
        teacherActivities: 'Teacher sets the seven questions, supervises individual work, marks responses and gives immediate correction. Teacher checks that learners identify both the disorder and the correct form of treatment/correction rather than merely memorising names.',
        pupilActivities: 'Learners answer all questions individually, draw a simple correction ray diagram where required, submit or exchange work for checking, and correct inaccurate responses.',
        methods: 'Individual Work, Written Exercise, Assessment, Question and Answer'
      },
      {
        time: '10 min',
        learningPoints: `SUMMARY AND CONCLUSION\n\nEye disorders can affect focusing, image formation or the transparency of eye structures. Myopia is associated with blurred distant vision and is corrected with a concave lens; hypermetropia affects near vision and is corrected with a convex lens; astigmatism is corrected with cylindrical lenses; presbyopia is associated with reduced accommodation with age; cataract involves clouding of the lens and may require surgery.`,
        teacherActivities: 'Teacher conducts a rapid oral review: Which disorder is corrected with a concave lens? Which with a convex lens? Which is associated with an irregular curvature? What happens in cataract? Teacher gives the exit question: A learner sees nearby objects clearly but distant objects are blurred. Name the disorder and the corrective lens.',
        pupilActivities: 'Learners answer the rapid-review questions, state the main disorder-correction relationships and answer the exit question: myopia, corrected using a concave lens.',
        methods: 'Review, Question and Answer, Consolidation'
      }
    ];
  }

  if (subject.toLowerCase() === 'biology' && (key.includes('excretion') || key.includes('excretory'))) {
    return [
      {
        time: '10 min',
        learningPoints: `INTRODUCTION: EXCRETION\n\nExcretion is the removal of metabolic waste products and excess substances from the body. It is different from egestion, which is the removal of undigested food from the alimentary canal.\n\nFocus: ${st || 'The Excretory Organs and Products'}.`,
        teacherActivities: 'Teacher revises the previous lesson using questions and introduces excretion. Teacher defines excretion and distinguishes it from egestion. Teacher displays a chart of the human excretory organs.',
        pupilActivities: 'Learners answer revision questions, listen to the explanation, write the definition and identify excretory organs shown on the chart.',
        methods: 'Question and Answer, Teacher Exposition, Demonstration'
      },
      {
        time: '25 min',
        learningPoints: `THE EXCRETORY ORGANS AND THEIR PRODUCTS\n\n1. Kidneys — remove urea, excess mineral salts and excess water in urine.\n2. Lungs — remove carbon dioxide and water vapour during exhalation.\n3. Skin — sweat glands remove water, mineral salts and small amounts of urea.\n4. Liver — deaminates excess amino acids, producing urea, and forms bile pigments from the breakdown of haemoglobin.\n\nThe kidneys contain nephrons, which are the functional units involved in urine formation.`,
        teacherActivities: 'Teacher explains each excretory organ and its products using labelled diagrams. Teacher relates the liver to deamination and the kidneys to removal of urea. Teacher asks targeted questions to check understanding.',
        pupilActivities: 'Learners observe and draw labelled diagrams, match organs with excretory products, take notes and answer oral questions.',
        methods: 'Teacher Exposition, Demonstration, Question and Answer'
      },
      {
        time: '20 min',
        learningPoints: `GUIDED APPLICATION\n\nLearners complete a table with three columns: Excretory organ, excretory product, and how the product leaves the body.\n\nExample:\nKidneys → urea, excess salts and water → urine\nLungs → carbon dioxide and water vapour → exhaled air\nSkin → water, salts and small amount of urea → sweat\nLiver → bile pigments; produces urea from excess amino acids → bile/urine after transport to the kidneys`,
        teacherActivities: 'Teacher gives groups an organ-product matching task and guides learners to justify each answer. Teacher corrects misconceptions, especially the difference between excretion and egestion.',
        pupilActivities: 'Learners work in groups to complete the table, discuss their answers and present one organ-product relationship to the class.',
        methods: 'Group Work, Discussion, Question and Answer'
      },
      {
        time: '15 min',
        learningPoints: `INDIVIDUAL PRACTICE AND ASSESSMENT\n\n1. Define excretion.\n2. State four excretory organs in humans and one product removed by each.\n3. Explain the role of the kidneys in removing urea from the blood.\n4. Explain the role of the liver in excretion.\n5. Distinguish between excretion and egestion.`,
        teacherActivities: 'Teacher sets the questions, supervises individual work and marks selected responses. Teacher gives immediate feedback and provides correction where necessary.',
        pupilActivities: 'Learners answer the questions individually, exchange answers for guided checking where appropriate and correct errors.',
        methods: 'Individual Work, Question and Answer, Assessment'
      },
      {
        time: '10 min',
        learningPoints: `SUMMARY AND CONCLUSION\n\nExcretion removes metabolic wastes from the body. The major human excretory organs are the kidneys, lungs, skin and liver, and each is associated with particular waste products. Excretion helps maintain a stable internal environment.`,
        teacherActivities: 'Teacher asks learners to state the main organs and products, reinforces the key points and gives a short exit question. Teacher identifies learners who need remedial support.',
        pupilActivities: 'Learners state key points, answer the exit question and record the homework/remedial task where applicable.',
        methods: 'Review, Question and Answer, Consolidation'
      }
    ];
  }

  return [
    {
      time: '10 min',
      learningPoints: `INTRODUCTION TO ${t.toUpperCase()}${st ? `\n\nSubtopic: ${st}` : ''}\n\nKey terms and the meaning of ${t} are introduced using examples appropriate to ${subject}.`,
      teacherActivities: `Teacher revises prerequisite knowledge and introduces ${t} using subject-appropriate examples.`,
      pupilActivities: `Learners answer revision questions, listen to the explanation and record key points about ${t}.`,
      methods: 'Question and Answer, Teacher Exposition'
    },
    {
      time: '25 min',
      learningPoints: `MAIN CONTENT: ${t.toUpperCase()}\n\nTeacher explains the main concepts, terms, processes or structures related to ${t}, using appropriate examples for ${subject}.`,
      teacherActivities: `Teacher explains the main content of ${t}, demonstrates relevant examples and checks understanding through questions.`,
      pupilActivities: `Learners observe, take notes, answer questions and contribute examples related to ${t}.`,
      methods: 'Teacher Exposition, Demonstration, Question and Answer'
    },
    {
      time: '20 min',
      learningPoints: `GUIDED PRACTICE\n\nLearners apply the concepts of ${t} to structured questions, examples or a subject-appropriate activity.`,
      teacherActivities: `Teacher organises guided practice on ${t}, monitors learners and corrects misconceptions.`,
      pupilActivities: `Learners work in pairs or groups, apply the concepts and present their responses.`,
      methods: 'Group Work, Discussion, Guided Practice'
    },
    {
      time: '15 min',
      learningPoints: `INDIVIDUAL ASSESSMENT\n\nLearners answer short questions that test knowledge, understanding and application of ${t}.`,
      teacherActivities: `Teacher gives an individual assessment, supervises the work and provides feedback.`,
      pupilActivities: `Learners complete the assessment individually and correct errors after feedback.`,
      methods: 'Individual Work, Question and Answer, Assessment'
    },
    {
      time: '10 min',
      learningPoints: `SUMMARY AND CONCLUSION\n\nTeacher and learners review the key points of ${t} and identify areas requiring further practice.`,
      teacherActivities: `Teacher summarises ${t}, asks an exit question and identifies learners requiring remedial support.`,
      pupilActivities: `Learners state the main points learned and answer the exit question.`,
      methods: 'Review, Question and Answer, Consolidation'
    }
  ];
}

function repairOBCLessonContent(aiContent, topic, subtopic, subject, grade, term, profile = null) {
  const content = aiContent && typeof aiContent === 'object' ? aiContent : {};
  const size = Number(content.classSize) || 40;
  const boys = Number(content.boys) || Math.floor(size / 2);
  const girls = Number(content.girls) || (size - boys);
  const focus = String(subtopic || content.subtopic || '').trim();
  const development = generateVerifiedOBCDevelopment(topic, focus, subject, grade);
  const biologyExcretion = subject.toLowerCase() === 'biology' && `${topic} ${focus}`.toLowerCase().includes('excret');

  content.title = topic;
  content.subtopic = focus;
  content.duration = '80 MINUTES';
  content.classSize = size;
  content.boys = boys;
  content.girls = girls;
  content.curriculum = 'obc';

  content.rationale = biologyExcretion
    ? `This lesson develops learners' understanding of excretion, with emphasis on the human excretory organs and the products they remove. Teacher exposition, demonstration, question and answer, group work and individual practice will be used. The lesson develops the skills of identification, classification, explanation and application, as well as accuracy, cooperation and responsibility.`
    : `This lesson develops learners' knowledge and understanding of ${topic}${focus ? `, specifically ${focus}` : ''}. Teacher exposition, demonstration, question and answer, guided practice and individual work will be used to develop relevant subject skills, values and understanding.`;

  content.learningOutcomes = biologyExcretion ? [
    'By the end of this lesson, learners should be able to:',
    'Define excretion and distinguish it from egestion.',
    'Identify the major human excretory organs and state the main products removed by each.',
    'Explain the roles of the kidneys, lungs, skin and liver in excretion.',
    'Relate each excretory product to the organ and process through which it leaves the body.'
  ] : [
    'By the end of this lesson, learners should be able to:',
    `Define and explain ${topic}.`,
    `Identify the main concepts, structures or processes related to ${topic}.`,
    `Apply knowledge of ${topic} to relevant subject questions or activities.`,
    `Explain the importance or application of ${topic}.`
  ];

  const existingDevelopment = normalizeOBCDevelopmentRows(Array.isArray(content.lessonDevelopment) ? content.lessonDevelopment : []);
  content.lessonDevelopment = existingDevelopment;
  const existingText = existingDevelopment.map(x => `${x?.learningPoints || ''} ${x?.teacherActivities || ''} ${x?.pupilActivities || ''}`).join(' ');
  const genericOBC = /main content of .* using appropriate examples|key points of .* and identify|subject-appropriate activity|relevant subject questions or activities|appropriate OBC teaching methods/i.test(existingText);
  // Preserve detailed AI-generated development whenever it is already topic-specific.
  // The verified builders are only emergency fallbacks; they must never overwrite
  // good DeepSeek content for an arbitrary subject/topic.
  const existingSpecific = existingDevelopment.length >= 5 && !genericOBC &&
    isTopicSpecificLesson(content, topic, focus, 'obc');
  // Never replace a DeepSeek repair with the generic emergency builder.
  // The emergency builder is usable only when it independently passes the
  // same topic-specificity gate. Otherwise preserve the existing detailed
  // content and let the final strict DeepSeek repair decide whether it is
  // acceptable.
  const builderContent = { lessonDevelopment: development };
  const builderSpecific = development.length >= 5 &&
    isTopicSpecificLesson(builderContent, topic, focus, 'obc');
  if (existingDevelopment.length >= 5) {
    content.lessonDevelopment = existingDevelopment;
  } else if (builderSpecific) {
    content.lessonDevelopment = development;
  } else {
    content.lessonDevelopment = [];
  }
  content.learnersEvaluation = biologyExcretion ? [
    'Define excretion.',
    'State four human excretory organs and one product removed by each.',
    'Explain how the kidneys contribute to the removal of urea.',
    'Explain the role of the liver in excretion.',
    'Distinguish between excretion and egestion.'
  ] : [
    `Define ${topic} in your own words.`,
    `State or identify two important points about ${topic}.`,
    `Apply your knowledge of ${topic} to a relevant subject question or activity.`,
    `Explain the importance or application of ${topic}.`
  ];

  content.expectedAnswers = biologyExcretion ? [
    'Excretion is the removal of metabolic waste products and excess substances from the body.',
    'Kidneys—urea/excess salts/water; lungs—carbon dioxide/water vapour; skin—water/salts/small amount of urea; liver—bile pigments and production of urea from excess amino acids.',
    'Urea is carried in the blood to the kidneys, filtered into the nephron and eventually removed from the body in urine.',
    'The liver deaminates excess amino acids to form urea and forms bile pigments from the breakdown of haemoglobin.',
    'Excretion removes metabolic wastes; egestion removes undigested food from the alimentary canal.'
  ] : (content.expectedAnswers || []);

  content.prerequisiteKnowledge = biologyExcretion
    ? 'Learners have prior knowledge of cellular respiration, metabolism and the need to remove waste products from the body.'
    : `Learners have prerequisite knowledge related to ${topic}.`;
  content.lessonIntroduction = biologyExcretion
    ? 'Teacher revises the previous lesson and uses questions to lead learners to the need for removal of metabolic waste products.'
    : `Teacher revises prerequisite knowledge and introduces ${topic}.`;
  content.lessonConclusion = biologyExcretion
    ? 'Teacher summarises the major excretory organs and their products, checks understanding with an exit question and identifies learners requiring remedial support.'
    : `Teacher summarises the key points of ${topic}, checks understanding and identifies learners requiring remedial support.`;
  content.teacherEvaluation = 'Lesson reflection: record the number of learners who achieved the intended outcomes, the concepts that caused difficulty, evidence of learner participation, and the remedial or follow-up action required.';
  content.learnersEvaluationText = 'Record learner performance from the assessment activities and identify learners requiring further support.';
  content.lessonEvaluation = 'Evaluate learner responses against the stated outcomes and record evidence for remediation or enrichment.';
  return content;
}

// ============ ENHANCED FALLBACK LESSON GENERATOR ============

function generateFallbackCBC(topic, grade, subject, classSize, user, curriculumContext = null) {
  const profile = getCBCSubjectProfile(subject);
  const cm = curriculumContext?.matched ? (curriculumContext.match || {}) : {};
  const size = parseInt(classSize) || 40;
  const boys = Math.floor(size / 2) || 18;
  const girls = Math.ceil(size / 2) || 22;
  
  return {
    title: topic,
    grade: grade,
    subject: subject,
    teacherName: user?.fullName || 'MR/MRS',
    school: user?.school || '',
    province: user?.province || '',
    district: user?.district || '',
    date: new Date().toISOString().split('T')[0],
    time: "08:00-08:40",
    duration: "80 MINUTES",
    classSize: size,
    boys: boys,
    girls: girls,
    subtopic: '',
    generalCompetences: Array.isArray(cm.competences) && cm.competences.length ? cm.competences : profile.competences,
    specificCompetence: cm.specificCompetence || cm.specificCompetences || `Demonstrate understanding of ${topic} through subject-appropriate learning activities`,
    lessonGoal: `By the end of this lesson, learners will be able to demonstrate the stated competence for ${topic}.`,
    rationale: `The lesson develops subject-specific understanding and competence in ${topic}.`,
    priorKnowledge: `Learners demonstrate prerequisite knowledge related to ${topic}.`,
    references: curriculumContext?.matched && curriculumContext.match?.reference ? [curriculumContext.match.reference] : ["No verified official reference is loaded for this selection"],
    learningEnvironment: profile.environment,
    materials: Array.isArray(cm.resources) && cm.resources.length ? cm.resources : profile.materials,
    expectedStandard: cm.expectedStandard || cm.expectedStandards || `Learners demonstrate the stated competence for ${topic}.`,
    lessonProgression: generateVerifiedCBCProgression(topic, cm.subTopic || cm.subtopic || '', subject, grade, cm),
    homework: `Research and list examples of ${topic}`,
    lessonEvaluation: "Lesson was successful, key competences were acquired",
    teacherEvaluation: "Space for teacher's reflections",
    learningOutcomes: [`Understand ${topic}`, `Apply ${topic}`, `Analyze ${topic}`],
    learnersEvaluation: [`Define ${topic}`, `Give examples of ${topic}`, `Explain the importance of ${topic}`],
    teachingAids: ["Whiteboard", "Charts", "Diagrams"],
    curriculum: 'cbc'
  };
}

function generateFallbackOBC(topic, grade, subject, classSize, user) {
  const size = parseInt(classSize) || 40;
  const boys = Math.floor(size / 2) || 18;
  const girls = Math.ceil(size / 2) || 22;
  
  return {
    title: topic,
    grade: grade,
    subject: subject,
    teacherName: user?.fullName || 'MR/MRS',
    school: user?.school || '',
    date: new Date().toISOString().split('T')[0],
    duration: '80 MINUTES',
    classSize: size,
    boys: boys,
    girls: girls,
    subtopic: '',
    references: [
      `Progress in ${subject} Grade ${grade}`,
      "Teacher's Guide"
    ],
    teachingAids: ["Learners book", "Chalk board", "Chart", "Diagrams"],
    rationale: `This lesson develops learners' knowledge and understanding of ${topic} using teacher exposition, demonstration, question and answer, guided practice and individual work. The lesson develops subject-specific skills, values and understanding.`,
    learningOutcomes: [
      "By the end of this lesson, learners should be able to:",
      `Define ${topic}`,
      `Explain the concept of ${topic}`,
      `Apply ${topic} to solve problems`,
      `Analyze real-world applications of ${topic}`
    ],
    prerequisiteKnowledge: "Learners have ideas about the topic being taught.",
    lessonIntroduction: "Teacher revises through the previous lesson",
    lessonDevelopment: generateLessonContent(topic, subject, grade),
    learnersEvaluation: [
      `Define ${topic} in your own words`,
      `Give two examples of ${topic}`,
      `Apply your knowledge of ${topic} to a relevant subject question or activity`,
      `Explain the importance of ${topic}`
    ],
    expectedAnswers: [
      `Correct definition of ${topic}`,
      `Two valid examples of ${topic}`,
      `Correct solution to the ${topic} problem`,
      `Clear explanation of the importance of ${topic}`
    ],
    lessonConclusion: "Teacher concludes lesson by revising through the lesson with learners to help remedial learners",
    learnersEvaluationText: "Space for teacher's assessment of learner performance",
    teacherEvaluation: 'Lesson reflection: record learner achievement, difficulties observed, participation and remedial or follow-up action required.',
    curriculum: 'obc'
  };
}

// ============ CBC SCHEME GENERATOR ============


function normaliseSchemeText(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function schemeTokens(value) {
  const stop = new Set(['the','and','of','in','to','for','on','a','an','with','by','from','use','using','understanding','demonstrate','explain','apply','learners','learner']);
  return new Set(normaliseSchemeText(value).split(/\s+/).filter(t => t.length > 2 && !stop.has(t)));
}

function schemeTextScore(a, b) {
  const aa = schemeTokens(a), bb = schemeTokens(b);
  if (!aa.size || !bb.size) return 0;
  let common = 0;
  for (const t of aa) if (bb.has(t)) common++;
  return common / Math.max(1, Math.min(aa.size, bb.size));
}

function biologySchemeFamily(text) {
  const t = normaliseSchemeText(text);
  if (/cell|microscop|organelle|diffusion|osmosis|mitosis|meiosis|cellular/.test(t)) return 'cellular';
  if (/reproduc|sexual|asexual|fertilis|gamete|embryo|development/.test(t)) return 'continuity';
  if (/response|tropic|taxic|stimulus|coordination|nervous|hormone|excretion|homeostasis|photosynthesis|nutrition|digest|transport/.test(t)) return 'maintenance';
  if (/science|inquiry|branch|organisation|organization|characteristics of living|nature of science/.test(t)) return 'concepts';
  return '';
}

function biologyTopicForFamily(family) {
  return {
    concepts: '1.1.0 Concepts and Methods in Biology',
    cellular: '1.2.0 Principles of Cellular Life',
    maintenance: '1.3.0 Maintenance of the Organism',
    continuity: '1.4.0 Continuity of Life'
  }[family] || '';
}

function repairCBCSchemeAlignment(weeks, options = {}) {
  const {
    sourceRowsDetailed = [], customTopics = {}, customSubtopics = {},
    assessmentWeeksList = [3, 6, 9, 12], subject = ''
  } = options;
  if (!Array.isArray(weeks)) return [];

  const sourceRows = Array.isArray(sourceRowsDetailed) ? sourceRowsDetailed.filter(r => r && (r.topic || r.subTopic || r.subtopic)) : [];
  const subjectIsBiology = /biology/i.test(String(subject));
  const usableSource = sourceRows.filter(r => !/assessment/i.test(String(r.topic || '')));

  return weeks.map((week, index) => {
    const weekNumber = Number(week.week || index + 1);
    if (assessmentWeeksList.includes(weekNumber) || week.isAssessment || week.isRevision) return week;

    const topicObj = Array.isArray(week.topics) && week.topics.length ? week.topics[0] : week;
    const currentTopic = topicObj.topic || week.topic || '';
    const currentSub = topicObj.subtopic || week.subTopic || week.subtopic || '';
    const requestedTopic = customTopics[weekNumber] || customTopics[String(weekNumber)] || '';
    const requestedSub = customSubtopics[weekNumber] || customSubtopics[String(weekNumber)] || '';

    // Prefer an exact verified source row for this week/topic/subtopic.
    let match = usableSource.find(r => Number(r.week) === weekNumber);
    if (!match && requestedTopic) {
      match = usableSource.find(r => schemeTextScore(r.topic, requestedTopic) >= 0.65);
    }
    if (!match && requestedSub) {
      match = usableSource.find(r => schemeTextScore(r.subTopic || r.subtopic, requestedSub) >= 0.65);
    }
    if (!match && currentTopic) {
      match = usableSource.find(r => schemeTextScore(r.topic, currentTopic) >= 0.75);
    }

    let finalTopic = match?.topic || requestedTopic || currentTopic;
    let finalSubtopic = match?.subTopic || match?.subtopic || requestedSub || currentSub;
    let finalCompetence = match?.specificCompetence || match?.specificCompetences || topicObj.specificCompetence || topicObj.specificCompetences || '';
    let finalActivities = match?.learningActivities || match?.activities || topicObj.learningActivities || topicObj.activities || '';
    let finalStandards = match?.expectedStandard || match?.expectedStandards || topicObj.expectedStandard || topicObj.expectedStandards || '';
    let finalResources = match?.resources || match?.aids || topicObj.resources || topicObj.aids || '';
    let finalStrategies = match?.strategies || match?.methods || topicObj.strategies || topicObj.methods || '';
    let finalReference = match?.reference || match?.references || topicObj.reference || topicObj.references || '';

    // Biology has a small deterministic guard against the exact failure seen
    // in generated schemes: plant/animal responses, photosynthesis, transport,
    // digestion and related maintenance topics must not be placed under the
    // cellular-life topic merely because the language model did so.
    if (subjectIsBiology) {
      const family = biologySchemeFamily(`${finalSubtopic} ${finalCompetence} ${finalActivities}`);
      const familyTopic = biologyTopicForFamily(family);
      if (familyTopic) {
        const topicNorm = normaliseSchemeText(finalTopic);
        const familyNorm = normaliseSchemeText(familyTopic);
        const clearlyWrong = (family === 'maintenance' && /cellular life|principles of cellular life/.test(topicNorm)) ||
          (family === 'cellular' && /maintenance of the organism|continuity of life/.test(topicNorm)) ||
          (family === 'continuity' && /cellular life|maintenance of the organism/.test(topicNorm)) ||
          (family === 'concepts' && /cellular life|maintenance of the organism|continuity of life/.test(topicNorm));
        if (clearlyWrong) {
          finalTopic = familyTopic;
          // If the verified source has a matching family, use its complete row.
          const familyMatch = usableSource.find(r => normaliseSchemeText(r.topic).includes(familyNorm) &&
            schemeTextScore(r.subTopic || r.subtopic, finalSubtopic) >= 0.45);
          if (familyMatch) {
            finalTopic = familyMatch.topic || finalTopic;
            finalSubtopic = familyMatch.subTopic || familyMatch.subtopic || finalSubtopic;
            finalCompetence = familyMatch.specificCompetence || familyMatch.specificCompetences || finalCompetence;
            finalActivities = familyMatch.learningActivities || familyMatch.activities || finalActivities;
            finalStandards = familyMatch.expectedStandard || familyMatch.expectedStandards || finalStandards;
            finalResources = familyMatch.resources || familyMatch.aids || finalResources;
            finalStrategies = familyMatch.strategies || familyMatch.methods || finalStrategies;
            finalReference = familyMatch.reference || familyMatch.references || finalReference;
          }
        }
      }
    }

    // Never allow a user subtopic to overwrite a verified source subtopic.
    // If there is no source match, only accept the requested subtopic when it
    // is reasonably coherent with the selected topic; otherwise retain the AI
    // subtopic instead of creating an obviously contradictory row.
    if (requestedSub && !match) {
      const coherent = schemeTextScore(finalTopic, requestedSub) >= 0.25 ||
        (subjectIsBiology && biologySchemeFamily(requestedSub) === biologySchemeFamily(finalTopic));
      if (coherent) finalSubtopic = requestedSub;
    }

    const topicRow = {
      topic: finalTopic,
      subtopic: finalSubtopic,
      specificCompetence: finalCompetence,
      learningActivities: finalActivities || (finalTopic ? `Introduction and discussion of ${finalTopic}; Group/individual activities on ${finalSubtopic || finalTopic}` : ''),
      expectedStandards: finalStandards || (finalCompetence ? `Learners demonstrate the competence: ${finalCompetence}.` : ''),
      resources: finalResources,
      strategies: finalStrategies,
      reference: finalReference,
      knowledge: match?.knowledge || topicObj.knowledge || '',
      skills: match?.skills || topicObj.skills || '',
      values: match?.values || topicObj.values || ''
    };

    return {
      ...week,
      week: weekNumber,
      topic: topicRow.topic,
      subTopic: topicRow.subtopic,
      specificCompetences: topicRow.specificCompetence,
      learningActivities: topicRow.learningActivities,
      expectedStandards: topicRow.expectedStandards,
      resources: topicRow.resources,
      strategies: topicRow.strategies,
      reference: topicRow.reference,
      topics: [topicRow]
    };
  });
}

function generateCBCScheme(grade, subject, term, user, customTopics = {}) {
  const weeks = [];
  const totalWeeks = 13;
  
  const subjectTopics = {
    'Biology': {
      topics: [
        { topic: '1.1.0 Concepts and Methods in Biology', subtopic: '1.1.1 Nature of Science inquiry in Biology', specificCompetence: 'Apply scientific inquiry in carrying out scientific investigations' },
        { topic: '1.1.0 Concepts and Methods in Biology', subtopic: '1.1.2 Branches of Biology', specificCompetence: 'Explore the branches of Biology and their applications' },
        { topic: '1.1.0 Concepts and Methods in Biology', subtopic: '1.1.3 Levels of Biological Organisation', specificCompetence: 'Classify the levels of biological organization from simple to complex' },
        { topic: '1.1.0 Concepts and Methods in Biology', subtopic: '1.1.4 Characteristics of living things', specificCompetence: 'Analyse the characteristics of living things' },
        { topic: '1.2.0 Principles of Cellular Life', subtopic: '1.2.1 Microscopes', specificCompetence: 'Use different types microscopes to examine specimens' },
        { topic: '1.2.0 Principles of Cellular Life', subtopic: '1.2.2 Basic Cell Structure', specificCompetence: 'Explore the basic cell structure' },
        { topic: '1.2.0 Principles of Cellular Life', subtopic: '1.2.3 Types of cell Specialisation', specificCompetence: 'Explore types of cell specialisation' },
        { topic: '1.2.0 Principles of Cellular Life', subtopic: '1.2.4 Cell Classification', specificCompetence: 'Classify cells according to their structure and function' },
        { topic: '1.3.0 Maintenance of the Organism', subtopic: '1.3.1 Nutrition in Man', specificCompetence: 'Classify types of food nutrients' },
        { topic: '1.3.0 Maintenance of the Organism', subtopic: '1.3.2 Sources of Food Nutrients', specificCompetence: 'Identify sources of food nutrients using food packaging labels' },
        { topic: '1.3.0 Maintenance of the Organism', subtopic: '1.3.3 Plant Nutrients', specificCompetence: 'Categorise plant nutrients into macro and micro nutrients' },
        { topic: '1.3.0 Maintenance of the Organism', subtopic: '1.3.4 Nutritional Deficiency Diseases', specificCompetence: 'Recommend appropriate nutrients to address deficiency diseases' },
        { topic: '1.4.0 Continuity of Life', subtopic: '1.4.1 Asexual and Sexual Reproduction', specificCompetence: 'Demonstrate understanding of how living organisms reproduce' },
        { topic: '1.4.0 Continuity of Life', subtopic: '1.4.2 Reproduction and Development in Human Beings', specificCompetence: 'Discuss understanding of reproduction and development in human beings' },
        { topic: '1.4.0 Continuity of Life', subtopic: '1.4.3 Reproduction in Microorganisms', specificCompetence: 'Evaluate the importance of reproduction in viruses, protozoa, bacteria and fungi' }
      ],
      methodOptions: [
        "Group work, Experiments, Field work, Research, Individual work",
        "Experimentation, group work, question and answer, demonstration",
        "Group work, Experiments, Field work, Research, Project work",
        "Demonstration, group work, think, pair and share, question and answer",
        "Role play, group work, question and answer, field work"
      ],
      aidsOptions: [
        "Apparatus, Books, Cell plants, Beakers, Clap stand",
        "Laboratory equipment, models, charts, specimens, microscopes",
        "Charts, diagrams, models, specimens, magnifying glasses",
        "Multi-media, charts, textbooks, real objects, packaging labels",
        "Field trip equipment, specimens, cameras, recording materials"
      ],
      valuesOptions: [
        "Responsibility, teamwork, curiosity, scientific inquiry",
        "Scientific inquiry, honesty, creativity, critical thinking",
        "Respect, cooperation, critical thinking, environmental awareness",
        "Integrity, diligence, innovation, appreciation of nature",
        "Accountability, empathy, resilience, collaboration"
      ],
      skillsOptions: [
        "Critical thinking, analysis, collaboration, observation",
        "Problem solving, research, presentation, scientific writing",
        "Communication, creativity, teamwork, data collection",
        "Leadership, innovation, adaptability, experimentation",
        "Self-study, collaboration, evaluation, reporting"
      ]
    },
    'Chemistry': {
      topics: [
        { topic: '1.1.0 Introduction to Chemistry', subtopic: '1.1.1 Nature of Chemistry', specificCompetence: 'Apply scientific inquiry in chemical investigations' },
        { topic: '1.1.0 Introduction to Chemistry', subtopic: '1.1.2 Laboratory Safety', specificCompetence: 'Demonstrate understanding of laboratory safety rules' },
        { topic: '1.1.0 Introduction to Chemistry', subtopic: '1.1.3 Laboratory Apparatus', specificCompetence: 'Identify and use laboratory apparatus correctly' },
        { topic: '1.2.0 Matter and its Properties', subtopic: '1.2.1 States of Matter', specificCompetence: 'Classify matter according to its states' },
        { topic: '1.2.0 Matter and its Properties', subtopic: '1.2.2 Separating Mixtures', specificCompetence: 'Apply methods of separating mixtures' },
        { topic: '1.3.0 Atomic Structure', subtopic: '1.3.1 Atomic Theory', specificCompetence: 'Explain the structure of an atom' }
      ],
      methodOptions: [
        "Group work, Experiments, Research, Individual work, Demonstration",
        "Experimentation, group work, question and answer, practical work",
        "Group work, Experiments, Research, Project work, Discussion",
        "Demonstration, group work, think, pair and share, problem solving"
      ],
      aidsOptions: [
        "Apparatus, Books, Beakers, Test tubes, Bunsen burner",
        "Laboratory equipment, models, charts, chemicals, safety equipment",
        "Charts, diagrams, models, specimens, periodic table",
        "Multi-media, charts, textbooks, real objects, lab equipment"
      ],
      valuesOptions: [
        "Responsibility, teamwork, curiosity, scientific inquiry",
        "Scientific inquiry, honesty, creativity, critical thinking",
        "Respect, cooperation, critical thinking, safety awareness",
        "Integrity, diligence, innovation, appreciation of chemistry"
      ],
      skillsOptions: [
        "Critical thinking, analysis, collaboration, observation",
        "Problem solving, research, presentation, scientific writing",
        "Communication, creativity, teamwork, data collection",
        "Leadership, innovation, adaptability, experimentation"
      ]
    },
    'Physics': {
      topics: [
        { topic: '1.1.0 Introduction to Physics', subtopic: '1.1.1 Nature of Physics', specificCompetence: 'Apply scientific inquiry in physical investigations' },
        { topic: '1.1.0 Introduction to Physics', subtopic: '1.1.2 Measurement', specificCompetence: 'Demonstrate understanding of measurement and units' },
        { topic: '1.2.0 Mechanics', subtopic: '1.2.1 Motion', specificCompetence: 'Analyse different types of motion' },
        { topic: '1.2.0 Mechanics', subtopic: '1.2.2 Forces', specificCompetence: 'Apply concepts of forces in daily life' }
      ],
      methodOptions: [
        "Group work, Experiments, Field work, Research, Individual work",
        "Experimentation, demonstration, question and answer, practical work",
        "Group work, Experiments, Research, Project work, Discussion",
        "Demonstration, group work, think, pair and share, problem solving"
      ],
      aidsOptions: [
        "Apparatus, Books, Measuring instruments, Equipment",
        "Laboratory equipment, models, charts, measuring tools",
        "Charts, diagrams, models, real objects, calculators",
        "Multi-media, charts, textbooks, specimens, equipment"
      ],
      valuesOptions: [
        "Responsibility, teamwork, curiosity, scientific inquiry",
        "Scientific inquiry, honesty, creativity, critical thinking",
        "Respect, cooperation, critical thinking, precision",
        "Integrity, diligence, innovation, appreciation of physics"
      ],
      skillsOptions: [
        "Critical thinking, analysis, collaboration, observation",
        "Problem solving, research, presentation, measurement skills",
        "Communication, creativity, teamwork, data analysis",
        "Leadership, innovation, adaptability, experimentation"
      ]
    },
    'Mathematics': {
      topics: [
        { topic: '1.1.0 Numbers and Operations', subtopic: '1.1.1 Number Systems', specificCompetence: 'Classify and operate on different number systems' },
        { topic: '1.1.0 Numbers and Operations', subtopic: '1.1.2 Operations on Numbers', specificCompetence: 'Apply operations on numbers accurately' },
        { topic: '1.2.0 Algebra', subtopic: '1.2.1 Algebraic Expressions', specificCompetence: 'Simplify and evaluate algebraic expressions' },
        { topic: '1.2.0 Algebra', subtopic: '1.2.2 Linear Equations', specificCompetence: 'Solve linear equations and inequalities' },
        { topic: '1.3.0 Geometry', subtopic: '1.3.1 Lines and Angles', specificCompetence: 'Apply properties of lines and angles' },
        { topic: '1.3.0 Geometry', subtopic: '1.3.2 Polygons', specificCompetence: 'Calculate perimeter and area of polygons' },
        { topic: '1.4.0 Mensuration', subtopic: '1.4.1 Area and Perimeter', specificCompetence: 'Calculate area and perimeter of plane figures' },
        { topic: '1.4.0 Mensuration', subtopic: '1.4.2 Volume and Capacity', specificCompetence: 'Calculate volume and capacity of solids' }
      ],
      methodOptions: [
        "Group work, Individual work, Question and answer, Practice",
        "Demonstration, group work, problem solving, individual work",
        "Group work, Research, Project work, Discussion",
        "Problem solving, group work, think, pair and share"
      ],
      aidsOptions: [
        "Charts, Models, Geometrical instruments, Textbooks",
        "Charts, diagrams, models, measuring tools, calculators",
        "Multi-media, charts, textbooks, real objects",
        "Geometrical instruments, charts, diagrams, models"
      ],
      valuesOptions: [
        "Accuracy, precision, logical thinking, perseverance",
        "Analytical thinking, creativity, critical thinking",
        "Respect, cooperation, critical thinking, problem solving",
        "Integrity, diligence, innovation, appreciation of mathematics"
      ],
      skillsOptions: [
        "Critical thinking, analysis, problem solving, computation",
        "Problem solving, research, presentation, logical reasoning",
        "Communication, creativity, teamwork, data analysis",
        "Leadership, innovation, adaptability, calculation"
      ]
    }
  };

  const subjectData = subjectTopics[subject] || {
    topics: [
      { topic: `1.1.0 Introduction to ${subject}`, subtopic: `1.1.1 Nature of ${subject}`, specificCompetence: `Apply scientific inquiry in ${subject} investigations` },
      { topic: `1.1.0 Introduction to ${subject}`, subtopic: `1.1.2 Key Concepts in ${subject}`, specificCompetence: `Demonstrate understanding of key concepts in ${subject}` },
      { topic: `1.2.0 Core Topics in ${subject}`, subtopic: `1.2.1 Fundamental Principles`, specificCompetence: `Apply fundamental principles of ${subject}` },
      { topic: `1.2.0 Core Topics in ${subject}`, subtopic: `1.2.2 Practical Applications`, specificCompetence: `Explore practical applications of ${subject}` }
    ],
    methodOptions: [
      "Group work, Experiments, Field work, Research, Individual work",
      "Demonstration, group work, question and answer, practical work",
      "Experimentation, discussion, group work, project work",
      "Research, presentation, practical work, collaboration"
    ],
    aidsOptions: [
      "Apparatus, Books, Charts, Models, Equipment",
      "Laboratory equipment, models, charts, textbooks",
      "Charts, diagrams, models, real objects",
      "Multi-media, charts, textbooks, specimens"
    ],
    valuesOptions: [
      "Responsibility, teamwork, curiosity, scientific inquiry",
      "Scientific inquiry, honesty, creativity, critical thinking",
      "Respect, cooperation, critical thinking, environmental awareness",
      "Integrity, diligence, innovation, appreciation of science"
    ],
    skillsOptions: [
      "Critical thinking, analysis, collaboration, observation",
      "Problem solving, research, presentation, scientific writing",
      "Communication, creativity, teamwork, data collection",
      "Leadership, innovation, adaptability, experimentation"
    ]
  };

  const topicsList = subjectData.topics || [];
  const methodOptions = subjectData.methodOptions || ["Group work, Experiments, Field work, Research, Individual work"];
  const aidsOptions = subjectData.aidsOptions || ["Apparatus, Books, Charts, Models, Equipment"];
  const valuesOptions = subjectData.valuesOptions || ["Responsibility, teamwork, curiosity, scientific inquiry"];
  const skillsOptions = subjectData.skillsOptions || ["Critical thinking, analysis, collaboration, observation"];

  const shuffledTopics = [...topicsList];
  for (let i = shuffledTopics.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffledTopics[i], shuffledTopics[j]] = [shuffledTopics[j], shuffledTopics[i]];
  }

  const extendedTopics = [...shuffledTopics];
  while (extendedTopics.length < totalWeeks) {
    extendedTopics.push(...topicsList);
  }

  for (let i = 1; i <= totalWeeks; i++) {
    const weekNumber = i;
    const customTopic = customTopics[weekNumber];
    const isRevision = [1, 5, 9].includes(i);
    const isAssessment = [3, 6, 9, 12].includes(i);
    
    let weekTopics = [];
    
    if (isRevision) {
      weekTopics = [{
        topic: 'REVISION WEEK',
        subtopic: 'Revision of covered topics',
        specificCompetence: 'Correct their past misconceptions and consolidate learning',
        methods: 'Class discussion, Question and answer, Group work, Peer teaching',
        aids: 'Test papers, Revision notes, Charts, Summary materials',
        references: 'Previous notes, Marking keys, Teacher\'s guide',
        knowledge: 'Consolidated understanding of topics covered',
        skills: 'Review, recall, synthesis of information',
        values: 'Perseverance, self-improvement, collaboration'
      }];
    } else if (isAssessment) {
      weekTopics = [{
        topic: 'ASSESSMENT WEEK',
        subtopic: 'Assessment and Evaluation',
        specificCompetence: 'Demonstrate understanding of the topics covered through assessment',
        methods: 'Test, Examination, Practical assessment, Quiz',
        aids: 'Examination papers, Answer sheets, Marking scheme',
        references: 'Teacher\'s guide, Marking scheme, Syllabus',
        knowledge: 'Demonstrated understanding of covered topics',
        skills: 'Test-taking, time management, application of knowledge',
        values: 'Honesty, accountability, academic integrity'
      }];
    } else if (customTopic) {
      const topicIndex = (i - 1) % extendedTopics.length;
      const defaultTopic = extendedTopics[topicIndex] || { topic: customTopic, subtopic: '', specificCompetence: '' };
      weekTopics = [{
        topic: defaultTopic.topic || customTopic,
        subtopic: defaultTopic.subtopic || customTopic,
        specificCompetence: defaultTopic.specificCompetence || `By the end of this lesson, learners will be able to understand and apply knowledge of ${customTopic}`,
        methods: methodOptions[i % methodOptions.length],
        aids: aidsOptions[i % aidsOptions.length],
        references: "Teacher-provided curriculum materials",
        knowledge: `Comprehensive knowledge of ${customTopic}`,
        skills: skillsOptions[i % skillsOptions.length],
        values: valuesOptions[i % valuesOptions.length]
      }];
    } else {
      const topicIndex = (i - 1) % extendedTopics.length;
      const topicData = extendedTopics[topicIndex];
      
      weekTopics = [{
        topic: topicData.topic || `Topic ${i}`,
        subtopic: topicData.subtopic || `Subtopic ${i}`,
        specificCompetence: topicData.specificCompetence || `By the end of this lesson, learners will be able to understand and explain the concepts`,
        methods: methodOptions[i % methodOptions.length],
        aids: aidsOptions[i % aidsOptions.length],
        references: "Teacher-provided curriculum materials",
        knowledge: `Comprehensive knowledge of ${topicData.topic}`,
        skills: skillsOptions[i % skillsOptions.length],
        values: valuesOptions[i % valuesOptions.length]
      }];
    }
    
    weeks.push({
      week: i,
      topics: weekTopics,
      assessment: isAssessment ? `End of Week ${i} Assessment` : null,
      isRevision: isRevision,
      isAssessment: isAssessment
    });
  }

  return {
    weeks: weeks,
    assessmentWeeks: [3, 6, 9, 12],
    testTopics: [`Mid-term test on ${subject}`, `End of term test on ${subject}`],
    curriculum: 'cbc'
  };
}

function generateOBCScheme(grade, subject, term, user, customTopics = {}) {
  const weeks = [];
  const totalWeeks = 13;
  
  const subjectTopics = {
    'Biology': [
      'Cell Structure and Function', 'Genetics and Heredity', 'Ecology and Environment',
      'Human Anatomy', 'Plant Physiology', 'Sense Organs and Locomotion',
      'Reproduction', 'Nutrition', 'Transport Systems',
      'Respiration', 'Excretion', 'Nervous System',
      'Endocrine System', 'Immunity and Disease', 'Evolution'
    ],
    'Mathematics': [
      'Algebra and Equations', 'Geometry and Trigonometry', 'Statistics and Probability',
      'Calculus', 'Vectors and Matrices', 'Sets and Logic',
      'Number Theory', 'Graphs and Functions', 'Sequences and Series',
      'Differentiation', 'Integration', 'Complex Numbers',
      'Linear Programming', 'Financial Mathematics', 'Mechanics'
    ],
    'Chemistry': [
      'Atomic Structure', 'Chemical Bonding', 'Organic Chemistry',
      'Acids and Bases', 'Periodic Table', 'Stoichiometry',
      'Thermodynamics', 'Kinetics', 'Electrochemistry',
      'Equilibrium', 'Chemical Reactions', 'States of Matter',
      'Solutions', 'Environmental Chemistry', 'Biochemistry'
    ],
    'Physics': [
      'Mechanics', 'Thermodynamics', 'Waves and Sound',
      'Electricity and Magnetism', 'Optics', 'Nuclear Physics',
      'Kinematics', 'Dynamics', 'Gravitation',
      'Quantum Physics', 'Astrophysics', 'Fluid Mechanics',
      'Relativity', 'Electronics', 'Energy and Power'
    ]
  };

  const topicsList = subjectTopics[subject] || [
    `Introduction to ${subject}`,
    `Basic concepts of ${subject}`,
    `Advanced ${subject} topics`,
    `Practical applications of ${subject}`,
    `Review and assessment of ${subject}`
  ];

  const shuffledTopics = [...topicsList];
  for (let i = shuffledTopics.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffledTopics[i], shuffledTopics[j]] = [shuffledTopics[j], shuffledTopics[i]];
  }

  const extendedTopics = [...shuffledTopics];
  while (extendedTopics.length < totalWeeks) {
    extendedTopics.push(...topicsList);
  }

  const methodOptions = [
    "Lecture, discussion, group work, question and answer",
    "Experimentation, group work, question and answer",
    "Demonstration, group work, think, pair and share",
    "Experimentation, discussion, question and answer",
    "Role play, group work, question and answer"
  ];
  
  const aidsOptions = [
    "Whiteboard, charts, textbooks, diagrams",
    "Laboratory equipment, models, charts",
    "Charts, diagrams, models, specimens",
    "Multi-media, charts, textbooks",
    "Field trips, specimens, cameras"
  ];
  
  const valuesOptions = [
    "Responsibility, teamwork, curiosity",
    "Scientific inquiry, honesty, creativity",
    "Respect, cooperation, critical thinking",
    "Integrity, diligence, innovation",
    "Accountability, empathy, resilience"
  ];
  
  const skillsOptions = [
    "Critical thinking, analysis, collaboration",
    "Problem solving, research, presentation",
    "Communication, creativity, teamwork",
    "Leadership, innovation, adaptability",
    "Self-study, collaboration, evaluation"
  ];

  for (let i = 1; i <= totalWeeks; i++) {
    const weekTopics = [];
    const weekNumber = i;
    const customTopic = customTopics[weekNumber];
    const isRevision = [1, 5, 9].includes(i);
    const isAssessment = [3, 6, 9, 12].includes(i);
    
    if (isRevision) {
      weekTopics.push({
        topic: 'REVISION WEEK',
        specificOutcome: 'Correct their past misconceptions',
        methods: 'Class discussion, Question and answer, Group work',
        aids: 'Test papers, Revision notes',
        references: 'Test papers, Marking keys',
        knowledge: '',
        skills: '',
        values: ''
      });
    } else if (isAssessment) {
      weekTopics.push({
        topic: 'ASSESSMENT',
        specificOutcome: 'Demonstrate understanding of the topics covered',
        methods: 'Test, Examination, Practical assessment',
        aids: 'Examination papers, Answer sheets',
        references: 'Teacher\'s guide, Marking scheme',
        knowledge: '',
        skills: '',
        values: ''
      });
    } else if (customTopic) {
      weekTopics.push({
        topic: customTopic,
        specificOutcome: `By the end of this lesson, learners will be able to understand and apply knowledge of ${customTopic}`,
        methods: "Lecture, discussion, group work, question and answer",
        aids: "Whiteboard, charts, textbooks, diagrams",
        references: "Teacher-provided curriculum materials",
        knowledge: `Comprehensive knowledge of ${customTopic}`,
        skills: "Critical thinking, analysis, collaboration",
        values: "Responsibility, teamwork, curiosity"
      });
    } else {
      const topicIndex = (i - 1) % extendedTopics.length;
      const topicName = extendedTopics[topicIndex];
      
      const methodIndex = (i - 1) % methodOptions.length;
      const aidsIndex = (i - 1) % aidsOptions.length;
      const skillsIndex = (i - 1) % skillsOptions.length;
      const valuesIndex = (i - 1) % valuesOptions.length;
      
      weekTopics.push({
        topic: topicName,
        specificOutcome: `By the end of this lesson, learners will be able to understand and explain ${topicName}`,
        methods: methodOptions[methodIndex],
        aids: aidsOptions[aidsIndex],
        references: "Teacher-provided curriculum materials",
        knowledge: `Comprehensive knowledge of ${topicName}`,
        skills: skillsOptions[skillsIndex],
        values: valuesOptions[valuesIndex]
      });
    }
    
    weeks.push({
      week: i,
      topics: weekTopics,
      assessment: isAssessment ? `End of Week ${i} Assessment` : null
    });
  }

  return {
    weeks: weeks,
    assessmentWeeks: [3, 6, 9, 12],
    testTopics: [`Mid-term test on ${subject}`, `End of term test on ${subject}`],
    curriculum: 'obc'
  };
}

// ============ AUTH ROUTES ============

app.post('/api/auth/register', async (req, res) => {
  try {
    const { fullName, email, password, school, province, district, grades, subjects } = req.body;

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(409).json({ error: 'User already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await prisma.user.create({
      data: {
        fullName,
        email,
        passwordHash: hashedPassword,
        school,
        province,
        district,
        grades: grades || [],
        subjects: subjects || [],
        role: 'FREE',
        lastActive: new Date(),
      }
    });

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      JWT_SECRET,
      { expiresIn: '30d' }
    );

    const { passwordHash, ...userWithoutPassword } = user;
    res.status(201).json({ user: userWithoutPassword, token });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const isValid = await bcrypt.compare(password, user.passwordHash);
    if (!isValid) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { lastActive: new Date() }
    });

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      JWT_SECRET,
      { expiresIn: '30d' }
    );

    const { passwordHash, ...userWithoutPassword } = user;
    res.json({ user: userWithoutPassword, token });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/auth/me', authenticate, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const { passwordHash, ...userWithoutPassword } = user;
    res.json(userWithoutPassword);
  } catch (error) {
    console.error('Error fetching user:', error);
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});

// ============ LESSON GENERATION ROUTE ============

app.post('/api/lessons/generate', authenticate, async (req, res) => {
  try {
    const { topic, grade, subject, classSize, curriculum, subtopic, term } = req.body;

    if (!topic || !grade || !subject) {
      return res.status(400).json({ error: 'Missing required fields: topic, grade, subject' });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.userId }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (user.role !== 'ADMIN' && user.lessonsUsed >= user.lessonsLimit) {
      return res.status(403).json({
        error: 'Lesson limit reached. Please upgrade your plan to generate more lessons.'
      });
    }

    const curriculumType = curriculum || 'cbc';

    // Keep lesson-plan grade/form selection consistent with the curriculum mode.
    // CBC uses Grades 1–6 and Secondary Forms 1–4; OBC/legacy permits Grades 1–12 and Forms 1–6.
    const normalizedGrade = String(grade).trim().replace(/\s+/g, ' ');
    const gradeMatch = normalizedGrade.match(/^Grade\s+(\d+)$/i);
    const formMatch = normalizedGrade.match(/^Form\s+(\d+)$/i);
    const gradeNumber = gradeMatch ? Number(gradeMatch[1]) : null;
    const formNumber = formMatch ? Number(formMatch[1]) : null;

    // Keep the API rules identical to the Lesson Plan selector.
    // Secondary 2024 CBC subjects are taught at Forms 1–4; primary CBC uses Grades 1–6.
    const secondaryCBCSubjects = new Set([
      'Agricultural Science', 'Art and Design', 'Biology', 'Chemistry',
      'Civic Education', 'Commerce', 'Computer Science', 'Design and Technology Studies',
      'English', 'Fashion and Fabrics', 'Food and Nutrition', 'French', 'Geography',
      'History', 'Hospitality Management', 'ICT', 'Literature in English',
      'Mathematics I', 'Mathematics II', 'Musical Arts Education',
      'Physical Education and Sport', 'Physics', 'Religious Education',
      'Travel and Tourism', 'Zambian Languages', 'Principles of Accounts'
    ]);
    const normalizedSubject = String(subject).trim().toLowerCase();
    const isSecondaryCBCSubject = Array.from(secondaryCBCSubjects)
      .some((name) => name.toLowerCase() === normalizedSubject);

    if (curriculumType === 'cbc') {
      const validCBCLevel = isSecondaryCBCSubject
        ? (formNumber !== null && formNumber >= 1 && formNumber <= 4)
        : ((gradeNumber !== null && gradeNumber >= 1 && gradeNumber <= 6) ||
           (formNumber !== null && formNumber >= 1 && formNumber <= 4));
      if (!validCBCLevel) {
        return res.status(400).json({
          error: isSecondaryCBCSubject
            ? `Invalid CBC level for ${subject}. Use Form 1–4 for 2024 CBC secondary subjects.`
            : 'Invalid CBC grade/form. Use Grade 1–6 or Form 1–4 for the 2024 Competence-Based Curriculum.'
        });
      }
    } else {
      const validOBCLevel = (gradeNumber !== null && gradeNumber >= 1 && gradeNumber <= 12) ||
        (formNumber !== null && formNumber >= 1 && formNumber <= 6);
      if (!validOBCLevel) {
        return res.status(400).json({
          error: 'Invalid OBC grade/form. Use Grade 1–12 or Form 1–6.'
        });
      }
    }

    const size = parseInt(classSize) || 40;
    const boys = Math.floor(size / 2) || 18;
    const girls = Math.ceil(size / 2) || 22;
    
    let aiContent = null;
    let useFallback = false;
    let curriculumContext = null;

    try {
      let prompt;
      
      curriculumContext = await getCurriculumContextWithApprovedPacks({ curriculum: curriculumType, grade, subject, term, topic, subtopic });
      if (curriculumType === 'cbc' && !curriculumContext?.matched && req.body?.allowUnverifiedDraft !== true) {
        return res.status(422).json({
          error: 'A verified CDC/Ministry syllabus match could not be found for this grade, subject, term and topic. MyToolbox will not label an unverified lesson as syllabus-aligned.',
          code: 'CBC_SYLLABUS_MATCH_REQUIRED',
          curriculumSourceStatus: curriculumContext?.sourceStatus || 'SOURCE_NOT_FOUND',
          availableTopics: curriculumContext?.availableTopics || [],
          suggestion: 'Check the selected grade, subject and term, or explicitly request an unverified teacher-topic draft.'
        });
      }
      const onlineResearch = ''; // Online research disabled to keep generation dependent on official curriculum sources only.
      if (curriculumType === 'cbc') {
        prompt = generateCBCPrompt(topic, grade, subject, classSize, user, subtopic, term, curriculumContext);
      } else {
        prompt = generateOBCPrompt(topic, grade, subject, classSize, user, subtopic, term, curriculumContext);
      }
      if (onlineResearch) {
        prompt += `\n\nONLINE RESEARCH ENRICHMENT (use only for examples, explanations, classroom activities and current context):\n${onlineResearch}\nRULE: Online research must NOT override the official curriculum topic, subtopic, competence, standard, code, sequence or CBC/OBC terminology.\n`;
      }

      console.log(`📝 Generating ${curriculumType.toUpperCase()} lesson with DeepSeek...`);

      const messages = [
        {
          role: "system",
          content: `
You are an expert Zambian teacher creating ${curriculumType.toUpperCase()} lesson plans.

The user will provide a topic and requirements for a lesson plan.
Parse the information and output it in valid JSON format.

For CBC: Include a detailed lessonProgression array with stages, times, teacherRole, learnerRole, and assessmentCriteria. Each row must contain actual topic-specific content and a real learner task.
For OBC: Include a detailed lessonDevelopment array with time, learningPoints, teacherActivities, pupilActivities, and methods. Each row must contain actual topic-specific teaching content and real learner tasks.
For BOTH formats: the lesson must be fully teachable, content-rich and specific to the selected subject/topic. Never use generic filler, empty arrays, vague activities, or copied content from another subject.

CURRICULUM ISOLATION:
- CBC means the current 2024 Competence-Based Curriculum.
- OBC means the legacy Outcome-Based/Objective-Based curriculum.
- Never mix CBC source content into an OBC lesson, and never mix OBC source content into a CBC lesson.
- DeepSeek is the lesson-writing engine, not the curriculum authority.

⚠️ CRITICAL: The lessonProgression and lessonDevelopment arrays MUST have content. Do NOT return empty arrays.

Return ONLY the JSON object, no other text.
`
        },
        {
          role: "user",
          content: prompt
        }
      ];

      aiContent = await generateDeepSeekJSON(messages, { 
        max_tokens: 7000,
        temperature: 0.3
      });
      
      let fallback;
      if (curriculumType === 'cbc') {
        fallback = generateFallbackCBC(topic, grade, subject, classSize, user);
      } else {
        fallback = generateFallbackOBC(topic, grade, subject, classSize, user);
      }
      aiContent = { ...fallback, ...aiContent };

      // HARD QUALITY GATE: reject generic AI output and ask DeepSeek to repair it
      // using the exact topic/subtopic before any fallback/template is accepted.
      if (!isTopicSpecificLesson(aiContent, topic, subtopic, curriculumType)) {
        console.log(`⚠️ ${curriculumType.toUpperCase()} lesson failed topic-specificity check; requesting repair...`);
        const repairPrompt = buildSpecificityRepairPrompt(topic, subtopic, subject, grade, curriculumType, curriculumContext);
        try {
          const repaired = await generateDeepSeekJSON([
            { role: 'system', content: 'You are a strict lesson-plan editor. Reject generic educational filler. Return only a fully topic-specific JSON lesson plan.' },
            { role: 'user', content: repairPrompt }
          ], { max_tokens: 9000, temperature: 0.2 });
          if (repaired && typeof repaired === 'object') {
            aiContent = { ...aiContent, ...repaired };
          }
        } catch (repairError) {
          console.log(`⚠️ Topic-specific repair failed: ${repairError.message}`);
        }
      }

      // FORCE populate if empty - THIS IS THE CRITICAL FIX
      if (curriculumType === 'cbc' && (!aiContent.lessonProgression || aiContent.lessonProgression.length === 0)) {
        console.log('📝 CBC lessonProgression was empty, FORCE populating with content...');
        aiContent.lessonProgression = generateLessonProgression(topic, subject, grade);
      }

      if (curriculumType === 'obc' && (!aiContent.lessonDevelopment || aiContent.lessonDevelopment.length === 0)) {
        console.log('📝 OBC lessonDevelopment was empty, FORCE populating with content...');
        aiContent.lessonDevelopment = generateVerifiedOBCDevelopment(topic, subtopic, subject, grade);
      }

      console.log(`✅ ${curriculumType.toUpperCase()} lesson generated with DeepSeek`);
      console.log(`📝 lessonProgression length: ${aiContent.lessonProgression?.length || 0}`);
      console.log(`📝 lessonDevelopment length: ${aiContent.lessonDevelopment?.length || 0}`);

    } catch (error) {
      console.log('⚠️ DeepSeek error, using fallback:', error.message);
      useFallback = true;
    }

    if (useFallback || !aiContent) {
      console.log(`📝 Using ${curriculumType.toUpperCase()} fallback`);
      if (curriculumType === 'cbc') {
        aiContent = generateFallbackCBC(topic, grade, subject, classSize, user, curriculumContext);
      } else {
        aiContent = generateFallbackOBC(topic, grade, subject, classSize, user);
      }
    }

    // ONE MORE FINAL CHECK - Ensure lessonProgression is populated
    if (curriculumType === 'cbc' && (!aiContent.lessonProgression || aiContent.lessonProgression.length === 0)) {
      console.log('🔧 FINAL FORCE: lessonProgression still empty, populating...');
      aiContent.lessonProgression = generateLessonProgression(topic, subject, grade);
    }

    if (curriculumType === 'obc' && (!aiContent.lessonDevelopment || aiContent.lessonDevelopment.length === 0)) {
      console.log('🔧 FINAL FORCE: lessonDevelopment still empty, populating...');
      aiContent.lessonDevelopment = generateVerifiedOBCDevelopment(topic, subtopic, subject, grade);
    }

    if (curriculumContext?.matched && curriculumContext.match) {
      const cm = curriculumContext.match;
      aiContent.title = cm.topic || aiContent.title;
      aiContent.subtopic = cm.subTopic || cm.subtopic || aiContent.subtopic;

      if (curriculumType === 'cbc') {
        aiContent.specificCompetence = cm.specificCompetence || cm.specificCompetences || aiContent.specificCompetence;
        aiContent.expectedStandard = cm.expectedStandard || cm.expectedStandards || aiContent.expectedStandard;
        aiContent.materials = Array.isArray(cm.resources) ? cm.resources : (Array.isArray(cm.aids) ? cm.aids : aiContent.materials);
        if (Array.isArray(cm.competences) && cm.competences.length) aiContent.generalCompetences = cm.competences;
        if (cm.specificCompetence) {
          aiContent.lessonGoal = `By the end of the lesson, learners will be able to ${String(cm.specificCompetence).replace(/^(demonstrate|explore|interpret|construct|apply|identify|explain)\s+/i, '').trim().replace(/[.]$/, '')}.`;
        }
      } else {
        // Legacy OBC fields only. Never inject CBC-specific fields into OBC output.
        aiContent.specificOutcome = cm.specificOutcome || cm.objective || aiContent.specificOutcome || '';
        aiContent.teachingAids = Array.isArray(cm.aids) ? cm.aids : aiContent.teachingAids;
        if (cm.methods) aiContent.curriculumMethods = cm.methods;
      }

      if (cm.knowledge) aiContent.curriculumKnowledge = cm.knowledge;
      if (cm.skills) aiContent.curriculumSkills = cm.skills;
      if (cm.values) aiContent.curriculumValues = cm.values;
      if (cm.methods) aiContent.curriculumMethods = cm.methods;
      if (cm.officialExcerpt) aiContent.curriculumEvidence = cm.officialExcerpt;
      if (cm.reference || cm.references) aiContent.curriculumReference = cm.reference || cm.references;
    }

    // Final OBC quality gate: normalize aliases first, then validate the actual
    // generated content. Never replace a detailed DeepSeek lesson with a generic
    // builder merely because field names differ.
    if (curriculumType === 'obc') {
      aiContent = repairOBCLessonContent(aiContent, topic, subtopic, subject, grade, term);
      aiContent.lessonDevelopment = normalizeOBCDevelopmentRows(aiContent.lessonDevelopment);

      const checkOBC = () => {
        const rows = normalizeOBCDevelopmentRows(aiContent.lessonDevelopment);
        const combined = rows.map(r => JSON.stringify(r)).join(' ').toLowerCase();
        const focusWords = lessonSpecificityTerms(String(subtopic || topic || ''), '');
        const topicWords = lessonSpecificityTerms(String(topic || ''), '');
        const hits = (words) => words.reduce((n, term) => {
          const escaped = String(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return n + ((combined.match(new RegExp(`\\b${escaped}\\b`, 'gi')) || []).length);
        }, 0);
        const focusHits = hits(focusWords);
        const topicHits = hits(topicWords);
        const concrete = /\b(defin|explain|identify|state|describe|compare|predict|observe|measure|draw|label|calculate|classif|investigat|experiment|demonstrat|analyse|analyz|apply|solve|differentiat|discuss|construct|plot|name|list|distinguish)\w*/i.test(combined);
        const structure = rows.length >= 5 && rows.every(r => [r.time,r.learningPoints,r.teacherActivities,r.pupilActivities,r.methods].every(v => String(v || '').trim().length >= 2));
        const topicValid = concrete && (focusHits >= 2 || topicHits >= 3);
        console.log('✅ OBC FINAL QUALITY CHECK', JSON.stringify({topic, subtopic, rows: rows.length, focusHits, topicHits, concreteEvidence: concrete, structureValid: structure, topicValid}));
        return structure && topicValid;
      };

      if (!checkOBC()) {
        console.log('⚠️ OBC lesson failed final quality check; requesting one strict content repair...');
        try {
          const finalRepair = await generateDeepSeekJSON([
            { role: 'system', content: 'You are a Zambian OBC lesson-plan specialist. Return ONLY JSON. Preserve the selected topic exactly. Return at least 5 detailed lessonDevelopment rows. Use fields time, learningPoints, teacherActivities, pupilActivities, methods. Every row must contain concrete facts, examples, questions, procedures or calculations directly about the selected topic. Do not use generic placeholders.' },
            { role: 'user', content: buildSpecificityRepairPrompt(topic, subtopic, subject, grade, 'obc', curriculumContext) }
          ], { max_tokens: 10000, temperature: 0.15 });
          if (finalRepair && Array.isArray(finalRepair.lessonDevelopment)) {
            aiContent.lessonDevelopment = normalizeOBCDevelopmentRows(finalRepair.lessonDevelopment);
          }
        } catch (e) {
          console.log(`⚠️ OBC final repair failed: ${e.message}`);
        }
      }

      if (!checkOBC()) {
        return res.status(422).json({
          error: 'The lesson generator could not produce sufficiently topic-specific content for the selected topic/subtopic after regeneration. No generic lesson was saved.',
          code: 'LESSON_CONTENT_NOT_TOPIC_SPECIFIC'
        });
      }
    }

    // Final CBC quality gate: rebuild the progression and clean generated fields
    // from the selected CDC curriculum context before saving the lesson.
    if (curriculumType === 'cbc') {
      aiContent = repairCBCLessonContent(aiContent, topic, subtopic, subject, grade, term, curriculumContext, getCBCSubjectProfile(subject));
      if (Array.isArray(aiContent.lessonProgression) && aiContent.lessonProgression.length === 6) {
        aiContent.lessonProgression = normalizeCBCProgressionRows(aiContent.lessonProgression);
      }
      // Final CBC acceptance uses the normalized rows directly. DeepSeek may
      // use descriptive stage names, but normalization above preserves the
      // generated topic-specific content and maps rows to the required CBC stages.
      const finalRows = Array.isArray(aiContent.lessonProgression) ? aiContent.lessonProgression : [];
      const finalCombined = finalRows.map(r => JSON.stringify(r)).join(' ').toLowerCase();
      const finalFocusWords = lessonSpecificityTerms(String(subtopic || topic || ''), '');
      const finalTopicWords = lessonSpecificityTerms(String(topic || ''), '');
      const finalHits = (words) => words.reduce((n, term) => {
        const escaped = String(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return n + ((finalCombined.match(new RegExp(`\\b${escaped}\\b`, 'gi')) || []).length);
      }, 0);
      const finalFocusHits = finalHits(finalFocusWords);
      const finalTopicHits = finalHits(finalTopicWords);
      const finalConcreteEvidence = /\b(defin|explain|identify|state|describe|compare|predict|observe|measure|draw|label|calculate|classif|investigat|experiment|demonstrat|analyse|analyz|apply|solve|differentiat|discuss|construct|plot|name)\w*/i.test(finalCombined);
      const finalStructureValid = finalRows.length === 6 && finalRows.every((r) => {
        return [r?.stage, r?.time, r?.teacherRole, r?.learnerRole, r?.assessmentCriteria]
          .every(v => String(v || '').trim().length >= 2);
      });
      const finalTopicValid = finalConcreteEvidence &&
        (finalFocusHits >= 2 || finalTopicHits >= 3);

      console.log('✅ CBC FINAL QUALITY CHECK', JSON.stringify({
        topic, subtopic, rows: finalRows.length,
        focusHits: finalFocusHits, topicHits: finalTopicHits,
        concreteEvidence: finalConcreteEvidence,
        structureValid: finalStructureValid,
        topicValid: finalTopicValid,
        stages: finalRows.map(r => r?.stage)
      }));

      // Do not reject a concrete CBC lesson because of wording-only/template
      // heuristics. Reject only when the six required rows are actually missing
      // or the generated content does not contain meaningful selected-topic
      // evidence.
      if (!finalStructureValid || !finalTopicValid) {
        console.log('❌ CBC FINAL REJECT DIAGNOSTICS', JSON.stringify({
          topic, subtopic, focusText: String(subtopic || topic || ''), rows: finalRows.length,
          focusHits: finalFocusHits, topicHits: finalTopicHits,
          genericFiller: hasGenericLessonFiller(finalCombined),
          concreteEvidence: finalConcreteEvidence,
          structureValid: finalStructureValid,
          topicValid: finalTopicValid,
          stages: finalRows.map(r => r?.stage),
          contentSample: finalRows.map(r => ({
            stage:r?.stage, time:r?.time, teacherRole:r?.teacherRole,
            learnerRole:r?.learnerRole, assessmentCriteria:r?.assessmentCriteria
          })).slice(0,6)
        }, null, 2));
        return res.status(422).json({
          error: 'The lesson generator could not produce sufficiently topic-specific CBC content after automatic regeneration. No generic lesson was saved.',
          code: 'LESSON_CONTENT_NOT_TOPIC_SPECIFIC'
        });
      }

    }

    // HARD FORMAT ISOLATION: preserve the user's OBC format while preventing cross-format leakage.
    if (curriculumType === 'cbc') {
      delete aiContent.lessonDevelopment;
      delete aiContent.specificOutcome;
      delete aiContent.learnersEvaluationText;
      delete aiContent.curriculumMethods;
      delete aiContent.curriculumKnowledge;
      delete aiContent.curriculumSkills;
      delete aiContent.curriculumValues;
    } else if (curriculumType === 'obc') {
      delete aiContent.lessonProgression;
      delete aiContent.generalCompetences;
      delete aiContent.specificCompetence;
      delete aiContent.lessonGoal;
      delete aiContent.expectedStandard;
      delete aiContent.learningEnvironment;
      delete aiContent.materials;
      delete aiContent.homework;
    }

    // Guarantee the displayed lesson duration is internally consistent.
    if (curriculumType === 'cbc' && Array.isArray(aiContent.lessonProgression)) {
      const parseMinutes = (value) => {
        const m = String(value || '').match(/(\d+)\s*(?:min|mins|minutes?)/i);
        return m ? Number(m[1]) : 0;
      };
      const total = aiContent.lessonProgression.reduce((sum, row) => sum + parseMinutes(row.time || row.duration), 0);
      if (total !== 80 && aiContent.lessonProgression.length) {
        const diff = 80 - total;
        const last = aiContent.lessonProgression[aiContent.lessonProgression.length - 1];
        const current = parseMinutes(last.time || last.duration) || 1;
        last.time = `${Math.max(1, current + diff)} min`;
      }
    }

    let referencesArray = Array.isArray(aiContent.references)
      ? aiContent.references
      : (aiContent.references ? [aiContent.references] : []);

    // CBC references are controlled by the official DCD registry plus any
    // verified local source-pack reference. Never ask DeepSeek to invent a
    // textbook, Teaching Module title, publisher or page number.
    if (curriculumType === 'cbc') {
      const officialRefs = getReferenceTitles({ subject, grade, term, context: curriculumContext });
      if (officialRefs.length) referencesArray = officialRefs;
      else if (!referencesArray.length) referencesArray = ['No verified official reference is loaded for this selection'];
    } else if (!referencesArray.length) {
      referencesArray = ['Teacher-provided curriculum materials'];
    }

    const materialsArray = Array.isArray(aiContent.materials) 
      ? aiContent.materials 
      : (aiContent.materials ? [aiContent.materials] : ["Manila paper", "Markers", "Charts", "Worksheet", "Real objects"]);

    const teachingAidsArray = Array.isArray(aiContent.teachingAids) 
      ? aiContent.teachingAids 
      : (aiContent.teachingAids ? [aiContent.teachingAids] : ["Whiteboard", "Charts", "Diagrams"]);

    const generalCompetencesArray = Array.isArray(aiContent.generalCompetences) 
      ? aiContent.generalCompetences 
      : ["Analytical thinking", "Collaboration", "Communication", "Critical thinking"];

    const learningOutcomesArray = Array.isArray(aiContent.learningOutcomes) 
      ? aiContent.learningOutcomes 
      : [`Understand ${topic}`, `Apply ${topic}`, `Analyze ${topic}`];

    const learnersEvaluationArray = Array.isArray(aiContent.learnersEvaluation) 
      ? aiContent.learnersEvaluation 
      : [`Define ${topic}`, `Give examples of ${topic}`, `Explain the importance of ${topic}`];

    const lessonProgressionArray = Array.isArray(aiContent.lessonProgression) 
      ? aiContent.lessonProgression 
      : generateLessonProgression(topic, subject, grade);

    let lessonDevelopmentArray = Array.isArray(aiContent.lessonDevelopment) 
      ? aiContent.lessonDevelopment 
      : [];

    if (lessonDevelopmentArray.length === 0) {
      console.log('📝 lessonDevelopment was empty, populating with default content...');
      lessonDevelopmentArray = generateVerifiedOBCDevelopment(topic, subtopic, subject, grade);
    }

    // Normalize OBC development field names so both the AI response and
    // legacy fallback generator are compatible with the frontend/exporters.
    if (curriculumType === 'obc') {
      lessonDevelopmentArray = lessonDevelopmentArray.map((item, index) => ({
        ...item,
        time: item.time || ['10 min', '15 min', '15 min', '10 min'][index] || '10 min',
        learningPoints: item.learningPoints ?? item.content ?? '',
        teacherActivities: item.teacherActivities ?? item.teacherActivity ?? '',
        pupilActivities: item.pupilActivities ?? item.pupilActivity ?? '',
        content: item.content ?? item.learningPoints ?? '',
        teacherActivity: item.teacherActivity ?? item.teacherActivities ?? '',
        pupilActivity: item.pupilActivity ?? item.pupilActivities ?? ''
      }));
    }

    const lesson = await prisma.lesson.create({
      data: {
        userId: req.userId,
        grade: grade,
        subject: subject,
        topic: topic,
        subtopic: aiContent.subtopic || subtopic || '',
        title: aiContent.title || topic,
        classSize: size,
        duration: aiContent.duration || '80 MINUTES',
        curriculum: curriculumType,
        objectives: learningOutcomesArray,
        development: lessonDevelopmentArray.map(d => d.learningPoints || d.content) || [],
        activities: lessonDevelopmentArray.map(d => d.pupilActivity || d.pupilActivities) || [],
        assessment: learnersEvaluationArray.join(', ') || '',
        curriculumCodes: curriculumContext?.matched && curriculumContext.match?.topic ? [curriculumContext.match.topic] : [],
        provinceContext: user.province || '',
        lessonDevelopment: lessonDevelopmentArray,
        lessonProgression: lessonProgressionArray,
        learningOutcomes: learningOutcomesArray,
        learnersEvaluation: learnersEvaluationArray,
        teacherEvaluation: aiContent.teacherEvaluation || '',
        generalCompetences: generalCompetencesArray,
        specificCompetence: aiContent.specificCompetence || '',
        lessonGoal: aiContent.lessonGoal || '',
        rationale: aiContent.rationale || '',
        priorKnowledge: aiContent.priorKnowledge || '',
        references: referencesArray,
        learningEnvironment: aiContent.learningEnvironment || '',
        materials: materialsArray,
        expectedStandard: aiContent.expectedStandard || '',
        homework: aiContent.homework || '',
        lessonEvaluation: aiContent.lessonEvaluation || '',
        teacherName: user.fullName || '',
        school: user.school || '',
        province: user.province || '',
        district: user.district || '',
        date: aiContent.date || new Date().toISOString().split('T')[0],
        time: aiContent.time || '',
        boys: aiContent.boys || 0,
        girls: aiContent.girls || 0,
        teachingAids: teachingAidsArray
      }
    });

    await prisma.user.update({
      where: { id: req.userId },
      data: { lessonsUsed: user.lessonsUsed + 1 }
    });

    const responseData = {
      ...aiContent,
      id: lesson.id,
      createdAt: lesson.createdAt,
      grade: grade,
      subject: subject,
      topic: topic,
      classSize: size,
      curriculum: curriculumType,
      school: user.school || '',
      province: user.province || '',
      district: user.district || '',
      teacherName: user.fullName || ''
    };

    if (curriculumType === 'cbc') {
      responseData.lessonProgression = lessonProgressionArray;
      responseData.curriculumSourceStatus = curriculumContext?.sourceStatus || 'SOURCE_NOT_FOUND';
      responseData.isCurriculumVerified = Boolean(curriculumContext?.matched);
      responseData.curriculumVerificationNote = curriculumContext?.matched ? 'Topic matched to retrieved curriculum source.' : 'Unverified teacher-topic draft; verify against the official syllabus before use.';
      responseData.curriculumSource = curriculumContext?.source || null;
      responseData.curriculumMatch = curriculumContext?.match || null;
    } else {
      responseData.lessonDevelopment = lessonDevelopmentArray;
      responseData.curriculumSourceStatus = curriculumContext?.sourceStatus || 'OBC_SOURCE_NOT_FOUND';
      responseData.curriculumSource = curriculumContext?.source || null;
      responseData.curriculumMatch = curriculumContext?.match || null;
    }

    res.status(201).json(responseData);

  } catch (error) {
    console.error('❌ Lesson generation error:', error);
    res.status(500).json({
      error: 'Failed to generate lesson',
      details: error.message
    });
  }
});

// Generate one saved lesson per instructional row in a saved Scheme of Work.
// Requests are processed sequentially through the same authenticated lesson endpoint,
// so existing validation, curriculum matching and subscription limits still apply.
app.post('/api/lessons/generate-from-scheme', authenticate, async (req, res) => {
  try {
    const { schemeId, weeks: selectedWeeks, classSize = 40 } = req.body || {};
    if (!schemeId) return res.status(400).json({ error: 'schemeId is required' });
    const scheme = await prisma.scheme.findFirst({ where: { id: schemeId, userId: req.userId } });
    if (!scheme) return res.status(404).json({ error: 'Scheme of Work not found' });
    const allWeeks = Array.isArray(scheme.weeks) ? scheme.weeks : [];
    const wanted = Array.isArray(selectedWeeks) && selectedWeeks.length ? new Set(selectedWeeks.map(Number)) : null;
    const planned = allWeeks.filter(w => !w.isAssessment && !w.isRevision && !w.isTest && (!wanted || wanted.has(Number(w.week))));
    if (!planned.length) return res.status(422).json({ error: 'The selected scheme has no instructional topic rows to generate.' });
    if (planned.length > 20) return res.status(400).json({ error: 'Generate a maximum of 20 lesson plans per batch.' });
    const authorization = req.headers.authorization || '';
    const results = [];
    for (const week of planned) {
      const nested = Array.isArray(week.topics) ? week.topics[0] || {} : {};
      const topic = week.topic || nested.topic || '';
      const subtopic = week.subTopic || week.subtopic || nested.subTopic || nested.subtopic || '';
      if (!topic) { results.push({ week: week.week, status: 'skipped', reason: 'No topic in scheme row' }); continue; }
      try {
        const response = await fetch(`http://127.0.0.1:${PORT}/api/lessons/generate`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: authorization },
          body: JSON.stringify({ topic, subtopic, grade: scheme.grade, subject: scheme.subject, term: scheme.term, curriculum: scheme.curriculum || 'cbc', classSize })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          results.push({ week: week.week, topic, status: 'failed', code: data.code || '', reason: data.error || `HTTP ${response.status}` });
          if ([403, 422].includes(response.status)) break;
        } else results.push({ week: week.week, topic, status: 'generated', lessonId: data.id, curriculumSourceStatus: data.curriculumSourceStatus, isCurriculumVerified: data.isCurriculumVerified });
      } catch (error) { results.push({ week: week.week, topic, status: 'failed', reason: error.message }); break; }
    }
    res.status(200).json({ schemeId, totalRequested: planned.length, generated: results.filter(r => r.status === 'generated').length, results, message: 'Batch finished. Review failed or skipped rows before relying on the term plan.' });
  } catch (error) { console.error('Batch lesson generation error:', error); res.status(500).json({ error: 'Failed to generate lessons from Scheme of Work' }); }
});

// ============ SCHEME OF WORK GENERATION ROUTE ============

app.post('/api/schemes/generate', authenticate, async (req, res) => {
  try {
    const { 
      grade, subject, term, year, school, 
      weeks: totalWeeks, assessmentWeeks, testTopics, 
      weekTopics, weekSubtopics, subtopic, curriculum 
    } = req.body;

    if (!grade || !subject) {
      return res.status(400).json({ error: 'Missing required fields: grade, subject' });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.userId }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (user.role !== 'ADMIN' && user.schemesUsed >= user.schemesLimit) {
      return res.status(403).json({
        error: 'Scheme limit reached. Please upgrade your plan to generate more schemes.'
      });
    }

    const curriculumType = String(curriculum || 'cbc').toLowerCase();

    // The official 2024 secondary syllabus is organised as Forms, not the
    // old Grade 8-12 labels. For registered secondary subjects, the
    // ordinary-level DCD syllabus currently indexed by MyToolbox is Form 1-4.
    // Do not let a Grade 11/12 selection silently generate a fake 2024 CBC
    // scheme by mixing legacy content with the new syllabus.
    if (curriculumType === 'cbc') {
      const registeredSubject = getRegisteredOfficialSource(subject);
      const secondaryGrade = /^grade\s*(?:[8-9]|1[0-2])$/i.test(String(grade || '').trim());
      const unsupportedForm = /^form\s*(?:5|6)$/i.test(String(grade || '').trim());
      if (registeredSubject && (secondaryGrade || unsupportedForm)) {
        return res.status(400).json({
          error: `For the 2024 CBC ${subject} syllabus, select Form 1, Form 2, Form 3 or Form 4. ${grade} is an old/legacy grade label and must be generated under OBC.`,
          code: 'CBC_SECONDARY_REQUIRES_FORM_1_4',
          curriculum: 'cbc',
          subject,
          allowedGrades: ['Form 1', 'Form 2', 'Form 3', 'Form 4']
        });
      }
    }

    // MyToolbox syllabus mode: CBC uses the current 2024 Competence-Based
    // Curriculum; OBC uses the legacy/old syllabus structure.  This is kept
    // separate from the output format so DeepSeek knows which syllabus family
    // to follow when generating content.
    const syllabusVersion = curriculumType === 'cbc'
      ? 'NEW_2024_CBC'
      : 'OLD_LEGACY_OBC';
    let sourcePacks = listCurriculumSources({ curriculum: curriculumType, grade, subject, term });
    let sourceRowsDetailed = listCurriculumRows({ curriculum: curriculumType, grade, subject, term });

    // CBC schemes use the live CDC Digital Library as the primary source.
    // Local JSON packs remain a fallback when the CDC repository has no match.
    if (curriculumType === 'cbc') {
      try {
        const cdcResources = await listCDCResources({ grade, subject, term });
        const cdcRows = await loadCDCRows({ grade, subject, term });
        if (cdcRows.length || cdcResources.length) {
          sourcePacks = cdcResources.length
            ? cdcResources.map((r) => ({
                curriculum: 'cbc', subject, grade, term, sourceType: 'cdc_digital_library',
                sourceBasis: 'CDC Digital Library — Curriculum Development Centre, Ministry of Education, Zambia',
                officialSource: r.url, file: `cdc:${r.id}`,
                title: r.title, resourceUrl: r.url, topics: [...new Set(cdcRows.filter(x => x.cdcResourceUrl === r.url || x.cdcResourceTitle === r.title).map(x => x.topic).filter(Boolean))],
                subtopics: [...new Set(cdcRows.filter(x => x.cdcResourceUrl === r.url || x.cdcResourceTitle === r.title).map(x => x.subTopic).filter(Boolean))]
              }))
            : [{
                curriculum: 'cbc', subject, grade, term,
                sourceType: 'ministry_dcd_syllabus',
                sourceBasis: 'Ministry of Education, Directorate of Curriculum Development — finalized syllabus',
                officialSource: cdcRows[0]?.officialSource || '', file: 'ministry:dcd',
                title: cdcRows[0]?.cdcResourceTitle || `${subject} ${grade} finalized syllabus`,
                resourceUrl: cdcRows[0]?.cdcResourceUrl || cdcRows[0]?.officialSource || '',
                topics: [...new Set(cdcRows.map(x => x.topic).filter(Boolean))],
                subtopics: [...new Set(cdcRows.map(x => x.subTopic || x.subtopic).filter(Boolean))]
              }];
          if (cdcRows.length) sourceRowsDetailed = cdcRows.map((row) => ({ ...row, _source: { subject, grade, term, sourceType: row.sourceType || (cdcResources.length ? 'cdc_digital_library' : 'ministry_dcd_syllabus'), sourceBasis: row.sourceBasis || (cdcResources.length ? 'CDC Digital Library — Curriculum Development Centre, Ministry of Education, Zambia' : 'Ministry of Education, Directorate of Curriculum Development — finalized syllabus'), officialSource: row.cdcResourceUrl || row.officialSource || '', file: `${cdcResources.length ? 'cdc' : 'ministry'}:${row.cdcResourceTitle || ''}` } }));
        }
      } catch (error) {
        console.warn(`⚠️ CDC scheme source lookup failed: ${error.message}`);
      }
    }

    // Approved database packs are durable on Render and supplement the bundled/CDC indexes.
    // CDC remains first priority when it supplies extractable rows for this exact selection.
    if (sourceRowsDetailed.length === 0) {
      try {
        const approved = await prisma.curriculumPack.findMany({ where: { active:true, curriculum:curriculumType, grade, subject, term:term || '' }, orderBy:{version:'desc'} });
        for (const pack of approved) {
          sourcePacks.push({ curriculum:pack.curriculum,grade:pack.grade,subject:pack.subject,term:pack.term,sourceType:'admin_approved_curriculum_pack',sourceBasis:pack.sourceBasis,officialSource:pack.sourceUrl,file:`approved:${pack.id}`,title:pack.sourceTitle,version:pack.version });
          sourceRowsDetailed.push(...(Array.isArray(pack.rows)?pack.rows:[]).map(row=>({...row,_source:{subject:pack.subject,grade:pack.grade,term:pack.term,sourceType:'admin_approved_curriculum_pack',sourceBasis:pack.sourceBasis,officialSource:pack.sourceUrl,file:`approved:${pack.id}`,version:pack.version}})));
        }
      } catch(error) { console.warn('Approved pack scheme lookup failed:',error.message); }
    }

    if (curriculumType === 'cbc' && sourceRowsDetailed.length === 0) {
      return res.status(422).json({
        error: 'No extractable official syllabus topic rows are available for this grade, subject and term. A syllabus-compliant Scheme of Work cannot be generated yet.',
        code: 'CBC_SCHEME_SOURCE_ROWS_REQUIRED',
        curriculumSourceStatus: sourcePacks.length ? 'OFFICIAL_RESOURCE_FOUND_BUT_NOT_INDEXED' : 'NO_OFFICIAL_SOURCE_FOUND',
        sources: sourcePacks,
        suggestion: 'Import the matching CDC syllabus/teaching module into the curriculum library, then retry. Do not use generic or randomly ordered topics.'
      });
    }

    const sourceRows = sourceRowsDetailed.map((row) => ({
      week: row.week,
      topic: row.topic,
      subTopic: row.subTopic || row.subtopic || '',
      specificCompetence: row.specificCompetence || row.specificCompetences || '',
      expectedStandard: row.expectedStandard || row.expectedStandards || '',
      methods: row.methods || row.strategies || '',
      resources: row.resources || row.aids || '',
      knowledge: row.knowledge || '',
      skills: row.skills || '',
      values: row.values || '',
      reference: (() => {
        const localReference = row.reference || row.references || '';
        const titles = getReferenceTitles({
          subject,
          grade,
          term,
          context: {
            matched: Boolean(localReference),
            match: localReference ? { reference: localReference } : null,
            source: row._source || null
          }
        });
        return titles.join('; ');
      })(),
      source: row._source
    }));
    console.log(`📚 Curriculum source packs found: ${sourcePacks.length}`);
    console.log(`📝 Generating ${curriculumType.toUpperCase()} scheme with DeepSeek (${syllabusVersion})...`);
    
    const assessmentWeeksList = assessmentWeeks || [3, 6, 9, 12];
    const customTopics = weekTopics || {};
    const customSubtopics = weekSubtopics || {};
    const totalWeeksCount = totalWeeks || 13;
    const subtopicsList = subtopic ? subtopic.split(',').map(s => s.trim()) : [];
    
    let aiContent = null;
    let useFallback = false;
    
    try {
      let prompt;
      const schemeResearch = ''; // Online research disabled to keep scheme generation dependent on official curriculum sources only.
      
      if (curriculumType === 'cbc') {
        let customTopicsString = '';
        let matchedSourceDetails = '';
        for (const week of Object.keys(customTopics)) {
          if (customTopics[week]) {
            customTopicsString += `Week ${week}: ${customTopics[week]}\n`;
            const ctx = await getCurriculumContextWithApprovedPacks({ curriculum: curriculumType, grade, subject, term, topic: customTopics[week], subtopic: customSubtopics[week] });
            if (ctx.matched) matchedSourceDetails += `Week ${week}: ${formatContext(ctx)}\n`;
          }
        }

        const officialReferenceTitles = getReferenceTitles({ subject, grade, term });
        prompt = `
You are generating a Zambian school scheme of work.
SYLLABUS VERSION: NEW 2024 COMPETENCE-BASED CURRICULUM (CBC)
Grade/Form: "${grade}"
Subject: "${subject}"
Term: "${term || 'Term 1'}"

IMPORTANT SYLLABUS RULES:
- Follow the current Zambia Ministry of Education 2024 syllabus for the selected subject, grade/form and term.
- Do NOT use the old/legacy syllabus when CBC is selected.
- Use official syllabus topic/sub-topic terminology and numbering where known.
- Do not invent unrelated topics merely to fill weeks.
- If the user supplies topics/subtopics, preserve them and build the CBC competences, activities and standards around them.
- If an official topic cannot be confidently identified, use the closest syllabus-aligned topic and keep the wording conservative rather than fabricating syllabus codes.
- The output must remain suitable for a Zambian Ministry of Education CBC scheme of work.
${customTopicsString ? `User topics (respect these):\n${customTopicsString}` : 'Generate appropriate topics for all weeks from the selected 2024 CBC syllabus.'}
Assessment weeks: ${assessmentWeeksList.join(', ')}

OFFICIAL DCD REFERENCE CONTROL:
${officialReferenceTitles.length ? officialReferenceTitles.map((r, i) => `${i + 1}. ${r}`).join('\n') : 'No registered official DCD reference is available for this selection.'}
- These are verified reference titles from the Zambia Ministry of Education Directorate of Curriculum Development registry.
- Do not invent textbooks, Teaching Module titles, authors, publishers or page numbers.

LOCAL CURRICULUM SOURCE CONTROL:
${sourceRows.length ? JSON.stringify(sourceRows, null, 2) : 'NO VERIFIED LOCAL SOURCE PACK IS AVAILABLE FOR THIS SUBJECT/GRADE/TERM. Do not invent official syllabus codes, page numbers or CDC claims.'}
- When a local source pack is available, its rows are the authoritative local sequence for this generation. Preserve the supplied topic/subtopic/competence wording rather than replacing it with a generic DeepSeek sequence.
- Never use a subject-specific default such as Biology when the selected subject is different.
- References must use the verified DCD reference titles supplied above, plus a matched local source-pack page/range when one exists. Never invent a textbook or page.
${matchedSourceDetails ? `VERIFIED DETAILS FOR USER-SUPPLIED TOPICS:
${matchedSourceDetails}` : ''}
- If a verified local source row matches a supplied topic, preserve its official wording, competence, resources and reference.
- If a verified source pack exists but the user leaves a week topic blank, use the source pack sequence rather than inventing a different topic.
- If no verified source exists, generate a useful scheme but do not label invented topic codes/references as official CDC content.

Return ONLY valid JSON with this CBC scheme structure:
{
  "weeks": [
    {
      "week": 1,
      "topics": [
        {
          "topic": "Topic code and name (e.g., 1.1.0 Concepts and Methods in Biology)",
          "subtopic": "Subtopic name (e.g., 1.1.1 Nature of Science inquiry)",
          "specificCompetence": "What learners should achieve (e.g., Apply scientific inquiry in carrying out scientific investigations)",
          "methods": "Teaching methods (e.g., Group work, Experiments, Field work)",
          "aids": "Teaching aids/resources (e.g., Apparatus, Books, Beakers)",
          "references": "Reference books (e.g., 2024 New Syllabus pages 1-10)",
          "knowledge": "Knowledge gained from the topic",
          "skills": "Skills developed",
          "values": "Values adopted"
        }
      ],
      "assessment": null,
      "isRevision": false,
      "isAssessment": false
    }
  ],
  "assessmentWeeks": [3, 6, 9, 12],
  "testTopics": ["Mid-term test", "End of term test"]
}
`;
      } else {
        let customTopicsString = '';
        Object.keys(customTopics).forEach(week => {
          if (customTopics[week]) {
            customTopicsString += `Week ${week}: ${customTopics[week]}\n`;
          }
        });

        prompt = `
You are generating a Zambian school scheme of work.
SYLLABUS VERSION: OLD / LEGACY ZAMBIAN O-LEVEL SYLLABUS
Grade/Form: "${grade}"
Subject: "${subject}"
Term: "${term || 'Term 1'}"

IMPORTANT SYLLABUS RULES:
- Follow the older/legacy Zambia syllabus structure for the selected subject, grade/form and term.
- Do NOT replace the old syllabus topics with the 2024 CBC topic sequence when OBC is selected.
- Preserve established old-syllabus topic/sub-topic names and numbering where known.
- If the user supplies topics/subtopics, preserve them.
- Do not invent unrelated content just to fill weeks.
- Keep objectives, methods, aids, knowledge, skills and values appropriate to the old Objective-Based Curriculum format.
${customTopicsString ? `User topics (respect these):\n${customTopicsString}` : 'Generate appropriate topics for all weeks following the legacy syllabus sequence.'}
Assessment weeks: ${assessmentWeeksList.join(', ')}

Return ONLY valid JSON with this OBC scheme structure:
{
  "weeks": [
    {
      "week": 1,
      "topics": [
        {
          "topic": "Topic name",
          "specificOutcome": "What learners should achieve",
          "methods": "Teaching methods",
          "aids": "Teaching aids",
          "references": "Reference books",
          "knowledge": "Knowledge gained",
          "skills": "Skills developed",
          "values": "Values adopted"
        }
      ],
      "assessment": null
    }
  ],
  "assessmentWeeks": [3, 6, 9, 12],
  "testTopics": ["Mid-term test", "End of term test"]
}
`;
      }

      if (schemeResearch) {
        prompt += `\n\nONLINE RESEARCH ENRICHMENT (supporting evidence only):\n${schemeResearch}\nRULE: Online research may enrich activities, examples, explanations and learner tasks, but it MUST NOT override the official curriculum source, topic, subtopic, competence, standard, code, sequence, or CBC/OBC syllabus family.\n`;
      }

      const messages = [
        {
          role: "system",
          content: `
You are an expert curriculum planner for Zambian schools creating ${curriculumType.toUpperCase()} schemes of work.

The user will provide grade, subject, and term information.
Parse the information and output it in valid JSON format.

Syllabus selection is mandatory:
- NEW_2024_CBC: use the current 2024 Zambia Ministry of Education Competence-Based syllabus and CBC terminology.
- OLD_LEGACY_OBC: use the older/legacy Zambian syllabus and Objective-Based terminology; do not silently substitute the 2024 CBC sequence.
For CBC: Include topic, subtopic, specificCompetences, learningActivities, expectedStandards, resources, strategies, and reference.
For OBC: Include topic, specificOutcome, methods, aids, references, knowledge, skills, and values.

Return ONLY the JSON object, no other text.
`
        },
        {
          role: "user",
          content: prompt
        }
      ];

      aiContent = await generateDeepSeekJSON(messages, { 
        max_tokens: 4000,
        temperature: 0.1
      });
      
      console.log('✅ DeepSeek generated scheme successfully');

    } catch (error) {
      console.log('⚠️ DeepSeek error, using fallback:', error.message);
      useFallback = true;
    }
    
    if (!aiContent || useFallback) {
      console.log(`📝 Using ${curriculumType.toUpperCase()} fallback scheme generator`);
      if (curriculumType === 'cbc' && sourceRowsDetailed.length) {
        aiContent = {
          weeks: sourceRowsDetailed.map((row, index) => ({
            week: Number(row.week || index + 1),
            topics: [{
              topic: row.topic || '',
              subtopic: row.subTopic || row.subtopic || '',
              specificCompetence: row.specificCompetence || row.specificCompetences || '',
              methods: row.methods || row.strategies || '',
              aids: row.resources || row.aids || '',
              references: row.reference || row.references || 'Teacher-provided curriculum materials',
              knowledge: row.knowledge || '',
              skills: row.skills || '',
              values: row.values || ''
            }],
            isRevision: false,
            isAssessment: false
          })),
          assessmentWeeks: assessmentWeeksList,
          testTopics: testTopics || []
        };
      } else if (curriculumType === 'cbc') {
        aiContent = generateCBCScheme(grade, subject, term, user, customTopics);
      } else {
        aiContent = generateOBCScheme(grade, subject, term, user, customTopics);
      }
    }
    
    const weeks = (aiContent?.weeks || []).map(week => {
      if (curriculumType === 'cbc') {
        const topic = Array.isArray(week.topics) && week.topics.length > 0
          ? week.topics[0]
          : week;

        const weekNumber = Number(week.week);
        const forcedSubtopic = customSubtopics[weekNumber] || customSubtopics[String(weekNumber)] || '';
        const topicName = topic.topic || '';
        const competence = topic.specificCompetences ?? topic.specificCompetence ?? topic.competencies ?? '';
        const activities = topic.learningActivities ?? topic.activities ?? '';
        const standards = topic.expectedStandards ?? topic.expectedStandard ??
          (competence ? `Learners demonstrate the competence: ${Array.isArray(competence) ? competence.join('; ') : competence}.` : '');
        const resources = topic.resources ?? topic.aids ?? '';
        const strategies = topic.strategies ?? topic.methods ?? '';
        const reference = topic.reference ?? topic.references ?? '';
        const sourceMatch = sourceRowsDetailed.find((row) =>
          Number(row.week) === weekNumber ||
          (String(row.topic || '').trim().toLowerCase() && String(row.topic || '').trim().toLowerCase() === String(topicName || '').trim().toLowerCase())
        );
        const finalTopic = sourceMatch?.topic || topicName;
        const finalSubTopic = forcedSubtopic || sourceMatch?.subTopic || sourceMatch?.subtopic || topic.subTopic || topic.subtopic || '';
        const finalCompetence = sourceMatch?.specificCompetence || sourceMatch?.specificCompetences || competence;
        const finalActivities = sourceMatch?.learningActivities || activities;
        const finalStandards = sourceMatch?.expectedStandard || sourceMatch?.expectedStandards || standards;
        const finalResources = sourceMatch?.resources || sourceMatch?.aids || resources;
        const finalStrategies = sourceMatch?.strategies || sourceMatch?.methods || strategies;
        const officialReferenceText = getReferenceTitles({ subject, grade, term }).join('; ');
        const aiReferenceIsGeneric = !reference || /teacher-provided curriculum materials/i.test(String(reference));
        const finalReference = sourceMatch?.reference || sourceMatch?.references ||
          (aiReferenceIsGeneric ? officialReferenceText : reference) ||
          'No verified official reference is loaded for this selection';

        return {
          week: weekNumber,
          topic: finalTopic,
          subTopic: finalSubTopic,
          specificCompetences: finalCompetence,
          learningActivities: finalActivities || (finalTopic ? [`Introduction and discussion of ${finalTopic}`, `Group/individual activities on ${finalTopic}`] : ''),
          expectedStandards: finalStandards,
          resources: finalResources,
          strategies: finalStrategies,
          reference: finalReference,
          isRevision: week.isRevision || false,
          isAssessment: week.isAssessment || false,
          // Keep nested data for compatibility with older saved scheme viewers.
          topics: Array.isArray(week.topics) ? week.topics : [topic]
        };
      }

      return {
        week: week.week,
        topics: (week.topics || []).map(topic => ({
          topic: topic.topic || '',
          subtopic: topic.subtopic || '',
          specificCompetence: topic.specificCompetence || topic.specificOutcome || '',
          specificOutcome: topic.specificOutcome || '',
          methods: topic.methods || '',
          aids: topic.aids || '',
          references: topic.references || '',
          knowledge: topic.knowledge || '',
          skills: topic.skills || '',
          values: topic.values || ''
        })),
        assessment: week.assessment || null,
        isRevision: week.isRevision || false,
        isAssessment: week.isAssessment || false
      };
    });

    // Final CBC scheme alignment gate: prevent DeepSeek or manual subtopics
    // from creating topic/subtopic/competence mismatches. Verified source rows
    // take priority; Biology also gets a deterministic subject-family guard.
    if (curriculumType === 'cbc') {
      const repairedWeeks = repairCBCSchemeAlignment(weeks, {
        sourceRowsDetailed, customTopics, customSubtopics, assessmentWeeksList, subject
      });
      weeks.splice(0, weeks.length, ...repairedWeeks);
    }

    if (subtopicsList.length > 0) {
      let weekIndex = 0;
      for (let i = 0; i < weeks.length; i++) {
        if (!assessmentWeeksList.includes(weeks[i].week) && !weeks[i].isRevision && !weeks[i].isAssessment) {
          if (weekIndex < subtopicsList.length && weeks[i].topics?.[0]) {
            const manualSubtopic = subtopicsList[weekIndex];
            // A user-entered subtopic must never replace the official topic.
            // It belongs in the Sub-topic column, while the verified topic,
            // competence and standard remain intact.
            if (curriculumType === 'cbc') {
              // Do not blindly overwrite a repaired/verified CBC subtopic.
              // The alignment gate above has already accepted the manual value
              // only when it is coherent with the topic.
              const current = weeks[i].subTopic || weeks[i].topics[0].subtopic || '';
              if (!current) {
                weeks[i].subTopic = manualSubtopic;
                weeks[i].topics[0].subtopic = manualSubtopic;
              }
              if (!weeks[i].specificCompetences) {
                weeks[i].specificCompetences = `By the end of this lesson, learners will be able to understand and explain ${weeks[i].subTopic || manualSubtopic}`;
              }
              if (!weeks[i].topics[0].specificCompetence) {
                weeks[i].topics[0].specificCompetence = weeks[i].specificCompetences;
              }
              if (!weeks[i].expectedStandards) {
                weeks[i].expectedStandards = `Learners explain and apply ${weeks[i].subTopic || manualSubtopic} correctly.`;
              }
            } else {
              weeks[i].topics[0].subtopic = manualSubtopic;
              if (!weeks[i].topics[0].specificOutcome) {
                weeks[i].topics[0].specificOutcome = `By the end of this lesson, learners will be able to understand and explain ${manualSubtopic}`;
              }
            }
            weekIndex++;
          }
        }
      }
    }

    const generatedScheme = {
      grade: grade,
      subject: subject,
      term: term || 'Term 1',
      year: year || new Date().getFullYear().toString(),
      totalWeeks: totalWeeksCount,
      school: school || user.school || '',
      teacherName: user.fullName || '',
      subtopic: subtopic || '',
      weeks: weeks,
      assessmentWeeks: assessmentWeeksList,
      testTopics: testTopics || [`Mid-term test on ${subject}`, `End of term test on ${subject}`],
      curriculum: curriculumType,
      curriculumSourceStatus: curriculumType === 'cbc' ? (sourcePacks.some(s => s.sourceType === 'cdc_digital_library') ? 'VERIFIED_CDC_LIBRARY_AVAILABLE' : (sourcePacks.length ? 'VERIFIED_LOCAL_PACK_AVAILABLE' : 'NO_CDC_SOURCE')) : (sourcePacks.length ? 'VERIFIED_LOCAL_PACK_AVAILABLE' : 'OBC_MODE'),
      curriculumSources: sourcePacks,
      createdAt: new Date().toISOString()
    };

    const scheme = await prisma.scheme.create({
      data: {
        userId: req.userId,
        grade: grade,
        subject: subject,
        term: term || 'Term 1',
        year: year || new Date().getFullYear().toString(),
        totalWeeks: totalWeeksCount,
        weeks: weeks,
        assessmentWeeks: generatedScheme.assessmentWeeks,
        school: school || user.school || '',
        teacherName: user.fullName || '',
        subtopic: subtopic || '',
        testTopics: generatedScheme.testTopics,
        curriculum: curriculumType
      }
    });

    await prisma.user.update({
      where: { id: req.userId },
      data: { schemesUsed: user.schemesUsed + 1 }
    });

    console.log(`✅ ${curriculumType.toUpperCase()} scheme generated successfully`);
    res.status(201).json({
      ...generatedScheme,
      id: scheme.id,
      createdAt: scheme.createdAt
    });

  } catch (error) {
    console.error('❌ Scheme generation error:', error);
    res.status(500).json({
      error: 'Failed to generate scheme of work',
      details: error.message
    });
  }
});

// ============ SCHEME EXPORT ROUTES ============

function cbcListText(value) {
  if (Array.isArray(value)) return value.join('\n');
  return String(value ?? '');
}

function cbcExportRow(week) {
  return {
    week: String(week.week ?? ''),
    topic: String(week.topic ?? ''),
    subTopic: String(week.subTopic ?? week.subtopic ?? ''),
    specificCompetences: cbcListText(week.specificCompetences ?? week.specificCompetence ?? week.competencies ?? ''),
    learningActivities: cbcListText(week.learningActivities ?? week.activities ?? ''),
    expectedStandards: String(week.expectedStandards ?? week.expectedStandard ?? ''),
    resources: cbcListText(week.resources ?? week.aids ?? ''),
    strategies: cbcListText(week.strategies ?? week.methods ?? ''),
    reference: cbcListText(week.reference ?? week.references ?? 'Teacher-provided curriculum materials')
  };
}

function cbcCell(text, options = {}) {
  return new TableCell({
    width: { size: options.width || 100, type: WidthType.PERCENTAGE },
    children: [new Paragraph({
      alignment: options.align || AlignmentType.LEFT,
      spacing: { before: 0, after: 0, line: 180 },
      children: [new TextRun({
        text: String(text ?? ''),
        bold: !!options.bold,
        font: 'Times New Roman',
        size: options.size || 14
      })]
    })]
  });
}

app.get('/api/schemes/export/:id/word', authenticate, async (req, res) => {
  try {
    const scheme = await prisma.scheme.findUnique({ where: { id: req.params.id } });
    if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
    if (scheme.userId !== req.userId) return res.status(403).json({ error: 'Unauthorized' });

    if (String(scheme.curriculum || '').toLowerCase() === 'cbc') {
      const widths = [6, 11, 13, 15, 17, 13, 11, 13, 13];
      const headerNames = ['week','Topic','Sub- topic','Specific competences','Learning activities','Expected standards','T/L\nRESOURCES','STRATEGIES\nTECHNIQUES','REFERENCE'];
      const tableRows = [new TableRow({
        children: headerNames.map((h, i) => cbcCell(h, { bold: true, align: AlignmentType.CENTER, width: widths[i], size: 14 }))
      })];

      for (const week of (scheme.weeks || [])) {
        const r = cbcExportRow(week);
        tableRows.push(new TableRow({ children: [
          cbcCell(r.week, { align: AlignmentType.CENTER, width: widths[0] }),
          cbcCell(r.topic, { width: widths[1] }),
          cbcCell(r.subTopic, { width: widths[2] }),
          cbcCell(r.specificCompetences, { width: widths[3] }),
          cbcCell(r.learningActivities, { width: widths[4] }),
          cbcCell(r.expectedStandards, { width: widths[5] }),
          cbcCell(r.resources, { width: widths[6] }),
          cbcCell(r.strategies, { width: widths[7] }),
          cbcCell(r.reference, { width: widths[8] })
        ] }));
      }

      const doc = new Document({ sections: [{
        properties: {
          page: {
            size: { width: 16838, height: 11906, orientation: 'landscape' },
            margin: { top: 360, right: 360, bottom: 360, left: 360 }
          }
        },
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0 }, children: [new TextRun({ text: 'MINISTRY OF EDUCATION', font: 'Times New Roman', size: 22, bold: true })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0 }, children: [new TextRun({ text: scheme.school || '', font: 'Times New Roman', size: 21, bold: true })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0 }, children: [new TextRun({ text: 'DEPARTMENT OF NATURAL SCIENCES', font: 'Times New Roman', size: 21, bold: true })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0 }, children: [new TextRun({ text: `SCHEMES OF WORK FOR ${String(scheme.subject || '').toUpperCase()}`, font: 'Times New Roman', size: 21, bold: true })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 100 }, children: [new TextRun({ text: `SUBJECT: ${String(scheme.subject || '').toUpperCase()}     FORM: ${scheme.grade || ''}     TERM: ${termWord(scheme.term)}     YEAR: ${scheme.year || new Date().getFullYear()}`, font: 'Times New Roman', size: 18, bold: true })] }),
          new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: tableRows })
        ]
      }] });

      const buffer = await Packer.toBuffer(doc);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${scheme.subject}_Scheme_of_Work_Term_${scheme.term}.docx"`);
      return res.send(buffer);
    }

    const tableRows = [];

    const headerRow = new TableRow({
      children: [
        new TableCell({ children: [new Paragraph({ text: 'WEEK', bold: true })], width: { size: 5, type: WidthType.PERCENTAGE } }),
        new TableCell({ children: [new Paragraph({ text: 'TOPIC', bold: true })], width: { size: 20, type: WidthType.PERCENTAGE } }),
        new TableCell({ children: [new Paragraph({ text: 'SUBTOPIC', bold: true })], width: { size: 15, type: WidthType.PERCENTAGE } }),
        new TableCell({ children: [new Paragraph({ text: 'SPECIFIC COMPETENCE', bold: true })], width: { size: 20, type: WidthType.PERCENTAGE } }),
        new TableCell({ children: [new Paragraph({ text: 'METHODS', bold: true })], width: { size: 10, type: WidthType.PERCENTAGE } }),
        new TableCell({ children: [new Paragraph({ text: 'AIDS', bold: true })], width: { size: 10, type: WidthType.PERCENTAGE } }),
        new TableCell({ children: [new Paragraph({ text: 'REFERENCES', bold: true })], width: { size: 10, type: WidthType.PERCENTAGE } }),
        new TableCell({ children: [new Paragraph({ text: 'KNOWLEDGE', bold: true })], width: { size: 5, type: WidthType.PERCENTAGE } }),
        new TableCell({ children: [new Paragraph({ text: 'SKILLS', bold: true })], width: { size: 5, type: WidthType.PERCENTAGE } }),
      ],
    });
    tableRows.push(headerRow);

    scheme.weeks.forEach(week => {
      const topics = week.topics || [];
      
      const topicText = topics.map(t => t.topic || '').join('\n');
      const subtopicText = topics.map(t => t.subtopic || '').join('\n');
      const competenceText = topics.map(t => t.specificCompetence || t.specificOutcome || '').join('\n');
      const methodsText = topics.map(t => t.methods || '').join('\n');
      const aidsText = topics.map(t => t.aids || '').join('\n');
      const refsText = topics.map(t => t.references || '').join('\n');
      const knowledgeText = topics.map(t => t.knowledge || '').join('\n');
      const skillsText = topics.map(t => t.skills || '').join('\n');
      const valuesText = topics.map(t => t.values || '').join('\n');

      const dataRow = new TableRow({
        children: [
          new TableCell({ children: [new Paragraph({ text: String(week.week) })] }),
          new TableCell({ children: [new Paragraph({ text: topicText || '-' })] }),
          new TableCell({ children: [new Paragraph({ text: subtopicText || '-' })] }),
          new TableCell({ children: [new Paragraph({ text: competenceText || '-' })] }),
          new TableCell({ children: [new Paragraph({ text: methodsText || '-' })] }),
          new TableCell({ children: [new Paragraph({ text: aidsText || '-' })] }),
          new TableCell({ children: [new Paragraph({ text: refsText || '-' })] }),
          new TableCell({ children: [new Paragraph({ text: knowledgeText || '-' })] }),
          new TableCell({ children: [new Paragraph({ text: skillsText || '-' })] }),
        ],
      });
      tableRows.push(dataRow);
    });

    const doc = new Document({
      sections: [{
        properties: {},
        children: [
          new Paragraph({ text: 'MINISTRY OF EDUCATION', heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER }),
          new Paragraph({ text: 'SCHEME OF WORK', heading: HeadingLevel.HEADING_2, alignment: AlignmentType.CENTER }),
          new Paragraph({ text: '' }),
          new Paragraph({ text: `School: ${scheme.school || 'School Name'}`, alignment: AlignmentType.CENTER }),
          new Paragraph({ text: `Subject: ${scheme.subject}`, alignment: AlignmentType.CENTER }),
          new Paragraph({ text: `Grade: ${scheme.grade}`, alignment: AlignmentType.CENTER }),
          new Paragraph({ text: `Term: ${scheme.term}`, alignment: AlignmentType.CENTER }),
          new Paragraph({ text: `Year: ${scheme.year}`, alignment: AlignmentType.CENTER }),
          new Paragraph({ text: `Curriculum: ${scheme.curriculum || 'CBC'}`, alignment: AlignmentType.CENTER }),
          new Paragraph({ text: `Assessment Weeks: ${scheme.assessmentWeeks?.join(', ') || 'None'}`, alignment: AlignmentType.CENTER }),
          new Paragraph({ text: '' }),
          new Table({ rows: tableRows, width: { size: 100, type: WidthType.PERCENTAGE } }),
          new Paragraph({ text: '' }),
          new Paragraph({ text: '© 2026 mytoolbox - Made for teachers in Zambia', alignment: AlignmentType.CENTER }),
        ],
      }],
    });

    const buffer = await Packer.toBuffer(doc);
    
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="scheme_${scheme.id}.docx"`);
    res.send(buffer);

  } catch (error) {
    console.error('❌ Word export error:', error);
    return res.status(500).json({ error: 'Failed to export scheme as Word' });
  }
});

app.get('/api/schemes/export/:id/pdf', authenticate, async (req, res) => {
  try {
    const scheme = await prisma.scheme.findUnique({ where: { id: req.params.id } });
    if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
    if (scheme.userId !== req.userId) return res.status(403).json({ error: 'Unauthorized' });

    if (String(scheme.curriculum || '').toLowerCase() === 'cbc') {
      const doc = new PDFDocument({ margin: 22, size: 'A3', layout: 'landscape' });
      const chunks = [];
      doc.on('data', c => chunks.push(c));
      doc.on('end', () => res.send(Buffer.concat(chunks)));
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${scheme.subject}_Scheme_of_Work_Term_${scheme.term}.pdf"`);

      doc.font('Helvetica-Bold').fontSize(15).text('MINISTRY OF EDUCATION', { align: 'center' });
      doc.fontSize(14).text(scheme.school || '', { align: 'center' });
      doc.fontSize(14).text('DEPARTMENT OF NATURAL SCIENCES', { align: 'center' });
      doc.fontSize(14).text(`SCHEMES OF WORK FOR ${String(scheme.subject || '').toUpperCase()}`, { align: 'center' });
      doc.fontSize(11).text(`SUBJECT: ${String(scheme.subject || '').toUpperCase()}     FORM: ${scheme.grade || ''}     TERM: ${termWord(scheme.term)}     YEAR: ${scheme.year || new Date().getFullYear()}`, { align: 'center' });
      doc.moveDown(0.6);

      const headers = ['week','Topic','Sub- topic','Specific competences','Learning activities','Expected standards','T/L RESOURCES','STRATEGIES / TECHNIQUES','REFERENCE'];
      const baseWidths = [35, 80, 90, 125, 145, 110, 95, 110, 115];
      const usable = doc.page.width - 44;
      const scale = usable / baseWidths.reduce((a,b) => a + b, 0);
      const widths = baseWidths.map(w => w * scale);
      const startX = 22;
      let y = doc.y;

      const drawCell = (x, yy, w, h, text, bold = false, align = 'left') => {
        doc.rect(x, yy, w, h).stroke();
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.4).text(String(text || ''), x + 3, yy + 3, { width: w - 6, height: h - 6, align, ellipsis: true });
      };

      let x = startX;
      headers.forEach((h, i) => { drawCell(x, y, widths[i], 28, h, true, 'center'); x += widths[i]; });
      y += 28;

      for (const week of (scheme.weeks || [])) {
        const r = cbcExportRow(week);
        const vals = [r.week, r.topic, r.subTopic, r.specificCompetences, r.learningActivities, r.expectedStandards, r.resources, r.strategies, r.reference];
        const heights = vals.map((v, i) => Math.ceil(String(v || '').length / Math.max(12, Math.floor(widths[i] / 4.1))) * 7 + 10);
        const h = Math.max(26, Math.min(160, Math.max(...heights)));
        x = startX;
        vals.forEach((v, i) => { drawCell(x, y, widths[i], h, v, false, i === 0 ? 'center' : 'left'); x += widths[i]; });
        y += h;
        if (y > doc.page.height - 45) {
          doc.addPage();
          y = 25;
          x = startX;
          headers.forEach((h2, i) => { drawCell(x, y, widths[i], 28, h2, true, 'center'); x += widths[i]; });
          y += 28;
        }
      }
      doc.end();
      return;
    }

    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="scheme_${scheme.id}.pdf"`);
    doc.pipe(res);

    doc.fontSize(18).text('MINISTRY OF EDUCATION', { align: 'center' });
    doc.fontSize(14).text('SCHEME OF WORK', { align: 'center' });
    doc.moveDown();

    doc.fontSize(12).text(`School: ${scheme.school || 'School Name'}`, { align: 'center' });
    doc.text(`Subject: ${scheme.subject}`, { align: 'center' });
    doc.text(`Grade: ${scheme.grade}`, { align: 'center' });
    doc.text(`Term: ${scheme.term}`, { align: 'center' });
    doc.text(`Year: ${scheme.year}`, { align: 'center' });
    doc.text(`Curriculum: ${scheme.curriculum || 'CBC'}`, { align: 'center' });
    doc.text(`Assessment Weeks: ${scheme.assessmentWeeks?.join(', ') || 'None'}`, { align: 'center' });
    doc.moveDown();

    const tableTop = doc.y;
    const columnWidths = [30, 50, 50, 60, 40, 40, 40, 30, 30];
    const headers = ['WK', 'TOPIC', 'SUBTOPIC', 'SPECIFIC COMPETENCE', 'METHODS', 'AIDS', 'REFERENCES', 'KNOWLEDGE', 'SKILLS'];
    
    let x = 50;
    let y = tableTop;
    
    doc.rect(50, y - 5, 495, 25).fill('#e0e0e0');
    doc.fillColor('black');
    
    headers.forEach((header, i) => {
      doc.fontSize(8).text(header, x, y, { width: columnWidths[i], align: 'center' });
      x += columnWidths[i];
    });
    
    y += 25;
    
    scheme.weeks.forEach(week => {
      const topics = week.topics || [];
      const topicText = topics.map(t => t.topic || '').join('\n');
      const subtopicText = topics.map(t => t.subtopic || '').join('\n');
      const competenceText = topics.map(t => t.specificCompetence || t.specificOutcome || '').join('\n');
      const methodsText = topics.map(t => t.methods || '').join('\n');
      const aidsText = topics.map(t => t.aids || '').join('\n');
      const refsText = topics.map(t => t.references || '').join('\n');
      const knowledgeText = topics.map(t => t.knowledge || '').join('\n');
      const skillsText = topics.map(t => t.skills || '').join('\n');
      const valuesText = topics.map(t => t.values || '').join('\n');
      
      const rowData = [
        String(week.week),
        topicText || '-',
        subtopicText || '-',
        competenceText || '-',
        methodsText || '-',
        aidsText || '-',
        refsText || '-',
        knowledgeText || '-',
        skillsText || '-'
      ];
      
      let maxHeight = 20;
      rowData.forEach((text, i) => {
        doc.fontSize(7).text(text, 50 + columnWidths.slice(0, i).reduce((a, b) => a + b, 0), y, {
          width: columnWidths[i],
          align: 'left',
          ellipsis: true,
        });
        const height = doc.heightOfString(text, { width: columnWidths[i] });
        if (height > maxHeight) maxHeight = height;
      });
      
      let currentX = 50;
      rowData.forEach((text, i) => {
        doc.rect(currentX, y, columnWidths[i], maxHeight + 5).stroke();
        currentX += columnWidths[i];
      });
      
      y += maxHeight + 10;
      
      if (y > 750) {
        doc.addPage();
        y = 50;
      }
    });
    
    doc.moveDown();
    doc.fontSize(10).text('© 2026 mytoolbox - Made for teachers in Zambia', { align: 'center' });
    
    doc.end();

  } catch (error) {
    console.error('❌ PDF export error:', error);
    return res.status(500).json({ error: 'Failed to export scheme as PDF' });
  }
});

// ============ NOTES ROUTES ============

app.get('/api/notes', authenticate, async (req, res) => {
  try {
    const notes = await prisma.note.findMany({
      where: { userId: req.userId },
      orderBy: { createdAt: 'desc' },
      take: 20
    });
    res.json(notes);
  } catch (error) {
    console.error('Error fetching notes:', error);
    res.status(500).json({ error: 'Failed to fetch notes' });
  }
});

app.get('/api/notes/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const note = await prisma.note.findUnique({
      where: { id: id },
    });
    if (!note) {
      return res.status(404).json({ error: 'Note not found' });
    }
    if (note.userId !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    res.json(note);
  } catch (error) {
    console.error('Error fetching note:', error);
    res.status(500).json({ error: 'Failed to fetch note' });
  }
});

app.post('/api/notes/upload', authenticate, notesUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Please select a notes file.' });

    const ext = (req.file.originalname.split('.').pop() || '').toLowerCase();
    let content = '';

    if (ext === 'pdf' || req.file.mimetype === 'application/pdf') {
      const parsed = await pdfParse(req.file.buffer);
      content = (parsed.text || '').trim();
    } else if (ext === 'txt' || ext === 'md' || ext === 'csv' || ext === 'json') {
      content = req.file.buffer.toString('utf8').trim();
    } else {
      return res.status(415).json({ error: 'DOC/DOCX upload is accepted by the interface, but this server version only extracts PDF and text notes. Please upload PDF or TXT/MD/CSV/JSON.' });
    }

    if (!content) return res.status(422).json({ error: 'The uploaded file contains no readable text.' });
    if (content.length > 200000) content = content.slice(0, 200000);

    const title = (req.body?.title || req.file.originalname.replace(/\.[^.]+$/, '')).trim();
    const note = await prisma.note.create({
      data: {
        userId: req.userId,
        title: title || 'Uploaded Notes',
        content,
        subject: req.body?.subject || null,
        grade: req.body?.grade || null
      }
    });
    res.status(201).json({ ...note, filename: req.file.originalname, extractedCharacters: content.length });
  } catch (error) {
    console.error('Error uploading note:', error);
    if (error instanceof multer.MulterError) return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'File is too large. Maximum size is 15 MB.' : 'File upload failed.' });
    res.status(400).json({ error: error.message || 'Failed to process uploaded note.' });
  }
});

app.post('/api/notes', authenticate, async (req, res) => {
  try {
    const { title, content, subject, grade } = req.body;
    if (!title || !content) {
      return res.status(400).json({ error: 'Title and content are required' });
    }
    const note = await prisma.note.create({
      data: {
        userId: req.userId,
        title,
        content,
        subject,
        grade,
      }
    });
    res.status(201).json(note);
  } catch (error) {
    console.error('Error creating note:', error);
    res.status(500).json({ error: 'Failed to create note' });
  }
});

app.put('/api/notes/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const { title, content, subject, grade } = req.body;
    const existingNote = await prisma.note.findUnique({
      where: { id: id },
    });
    if (!existingNote) {
      return res.status(404).json({ error: 'Note not found' });
    }
    if (existingNote.userId !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    const note = await prisma.note.update({
      where: { id: id },
      data: { title, content, subject, grade },
    });
    res.json(note);
  } catch (error) {
    console.error('Error updating note:', error);
    res.status(500).json({ error: 'Failed to update note' });
  }
});

app.delete('/api/notes/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const existingNote = await prisma.note.findUnique({
      where: { id: id },
    });
    if (!existingNote) {
      return res.status(404).json({ error: 'Note not found' });
    }
    if (existingNote.userId !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    await prisma.note.delete({
      where: { id: id },
    });
    res.status(204).send();
  } catch (error) {
    console.error('Error deleting note:', error);
    res.status(500).json({ error: 'Failed to delete note' });
  }
});

// ============ ASSESSMENTS ROUTES ============

// Generate a curriculum-grounded assessment with DeepSeek. Generic fallback questions are deliberately disabled.
app.post('/api/assessments/generate', authenticate, async (req, res) => {
  try {
    const { title, type = 'test', subject, grade, topic, subtopic = '', term = '', curriculum = 'cbc', description = '' } = req.body || {};
    if (!title || !subject || !grade || !topic) {
      return res.status(400).json({ error: 'Title, subject, grade and topic are required.' });
    }

    const curriculumType = String(curriculum || 'cbc').toLowerCase();
    const curriculumContext = await getCurriculumContextWithApprovedPacks({ curriculum: curriculumType, grade, subject, term, topic, subtopic });
    if (curriculumType === 'cbc' && !curriculumContext?.matched) {
      return res.status(422).json({ error: 'No matching official syllabus row was found. Assessment generation requires a verified topic, sub-topic and curriculum outcome.', code: 'ASSESSMENT_SYLLABUS_MATCH_REQUIRED', curriculumSourceStatus: curriculumContext?.sourceStatus || 'SOURCE_NOT_FOUND' });
    }
    const match = curriculumContext?.match || {};
    const competence = match.specificCompetence || match.specificCompetences || match.specificOutcome || '';
    const expectedStandard = match.expectedStandard || match.expectedStandards || '';
    const curriculumEvidence = match.knowledge || match.officialExcerpt || '';
    const prompt = `Create a ${type} assessment for a Zambian school. Return ONLY valid JSON, no markdown.\n` +
      `Curriculum: ${curriculumType.toUpperCase()}\nSubject: ${subject}\nGrade/Form: ${grade}\nTerm: ${term}\nSpecific topic: ${topic}\nSub-topic: ${subtopic}\nTitle: ${title}\n` +
      `Verified syllabus competence/outcome: ${competence || 'Not supplied'}\nExpected standard: ${expectedStandard || 'Not supplied'}\nSource evidence: ${String(curriculumEvidence).slice(0, 3500)}\n` +
      `Instructions/context: ${description || 'Assess only the stated topic and sub-topic.'}\n` +
      `Return exactly: {"description":"...","questions":[{"id":"q1","type":"multiple-choice|short-answer|essay","question":"...","options":["..."],"answer":"...","marks":2}]}\n` +
      `Create 5-10 questions. Questions MUST assess the supplied topic/sub-topic and the verified competence/expected standard. Do not ask generic subject questions or introduce content outside the supplied source evidence. Include a mixture of recall, application and reasoning where appropriate to the grade. For multiple-choice use exactly four plausible options. Include concise marking answers and marks. Ensure the JSON is syntactically valid.`;

    let generated = null;
    try {
      generated = await generateDeepSeekJSON([
        { role: 'system', content: 'You are an expert Zambian secondary-school assessment setter. Output strict JSON only.' },
        { role: 'user', content: prompt }
      ], { max_tokens: 5000, temperature: 0.2 });
    } catch (aiError) {
      console.error('Assessment AI generation failed:', aiError?.message || aiError);
    }

    if (!Array.isArray(generated?.questions) || !generated.questions.length) return res.status(503).json({ error: 'The assessment generator did not return a valid topic-specific question set. Please retry; generic fallback questions are disabled.', code: 'ASSESSMENT_GENERATION_NOT_SPECIFIC' });

    const questions = Array.isArray(generated?.questions) && generated.questions.length
      ? generated.questions.map((q, i) => ({
          id: q.id || `q${i + 1}`,
          type: q.type === 'multiple-choice' && Array.isArray(q.options) && q.options.length === 4
            ? 'multiple-choice'
            : (['short-answer', 'essay'].includes(q.type) ? q.type : 'short-answer'),
          question: String(q.question || `Explain ${topic} in relation to the verified syllabus outcome.`),
          options: q.type === 'multiple-choice' && Array.isArray(q.options) && q.options.length === 4 ? q.options : undefined,
          answer: String(q.answer || ''),
          marks: Math.max(1, Number(q.marks) || 5)
        }))
      : [];

    res.json({
      title,
      type,
      subject,
      grade,
      topic,
      description: generated?.description || description || `Assessment on ${topic}`,
      questions,
      maxScore: questions.reduce((sum, q) => sum + q.marks, 0),
      source: 'deepseek',
      curriculumSourceStatus: curriculumContext?.sourceStatus || (curriculumType === 'obc' ? 'OBC_SOURCE_NOT_INDEXED' : 'SOURCE_NOT_FOUND'),
      curriculumSource: curriculumContext?.source || null,
      curriculumMatch: curriculumContext?.match || null,
      isCurriculumVerified: Boolean(curriculumContext?.matched)
    });
  } catch (error) {
    console.error('Assessment generation error:', error);
    res.status(500).json({ error: 'Failed to generate assessment.' });
  }
});

app.get('/api/assessments', authenticate, async (req, res) => {
  try {
    const assessments = await prisma.assessment.findMany({
      where: { userId: req.userId },
      orderBy: { createdAt: 'desc' },
      take: 20
    });
    res.json(assessments);
  } catch (error) {
    console.error('Error fetching assessments:', error);
    res.status(500).json({ error: 'Failed to fetch assessments' });
  }
});

app.get('/api/assessments/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const assessment = await prisma.assessment.findUnique({
      where: { id: id },
    });
    if (!assessment) {
      return res.status(404).json({ error: 'Assessment not found' });
    }
    if (assessment.userId !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    res.json(assessment);
  } catch (error) {
    console.error('Error fetching assessment:', error);
    res.status(500).json({ error: 'Failed to fetch assessment' });
  }
});

app.post('/api/assessments', authenticate, async (req, res) => {
  try {
    const { title, type, subject, grade, description, questions, maxScore } = req.body;
    if (!title || !type) {
      return res.status(400).json({ error: 'Title and type are required' });
    }
    const assessment = await prisma.assessment.create({
      data: {
        userId: req.userId,
        title,
        type,
        subject,
        grade,
        description,
        questions: questions || [],
        maxScore: maxScore || 0,
      }
    });
    res.status(201).json(assessment);
  } catch (error) {
    console.error('Error creating assessment:', error);
    res.status(500).json({ error: 'Failed to create assessment' });
  }
});

app.post('/api/assessments/:id/submit', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const { score, answers } = req.body;
    const existingAssessment = await prisma.assessment.findUnique({
      where: { id: id },
    });
    if (!existingAssessment) {
      return res.status(404).json({ error: 'Assessment not found' });
    }
    if (existingAssessment.userId !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    const assessment = await prisma.assessment.update({
      where: { id: id },
      data: {
        score: score || 0,
        questions: answers || existingAssessment.questions,
        completedAt: new Date(),
      }
    });
    res.json(assessment);
  } catch (error) {
    console.error('Error submitting assessment:', error);
    res.status(500).json({ error: 'Failed to submit assessment' });
  }
});

app.delete('/api/assessments/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const existingAssessment = await prisma.assessment.findUnique({
      where: { id: id },
    });
    if (!existingAssessment) {
      return res.status(404).json({ error: 'Assessment not found' });
    }
    if (existingAssessment.userId !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    await prisma.assessment.delete({
      where: { id: id },
    });
    res.status(204).send();
  } catch (error) {
    console.error('Error deleting assessment:', error);
    res.status(500).json({ error: 'Failed to delete assessment' });
  }
});

// ============ MANUAL PAYMENT ROUTES ============
const PLAN_CONFIG = {
  PRO: { amount: 150, role: 'PRO', schemesLimit: 100, lessonsLimit: 1000 },
  SCHOOL: { amount: 500, role: 'SCHOOL', schemesLimit: 1000, lessonsLimit: 10000 },
};

function normalizePlan(plan) {
  const value = String(plan || '').trim().toUpperCase();
  return PLAN_CONFIG[value] ? value : null;
}

function normalizeZambianPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (/^260\d{9}$/.test(digits)) return digits;
  if (/^0\d{9}$/.test(digits)) return `260${digits.slice(1)}`;
  throw new Error('Invalid Zambian phone number. Use 0XXXXXXXXX or 260XXXXXXXXX.');
}

function createManualReference() {
  return `MT-MANUAL-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

async function applySuccessfulPayment(payment) {
  const config = PLAN_CONFIG[payment.plan] || PLAN_CONFIG.PRO;
  await prisma.payment.update({
    where: { referenceId: payment.referenceId },
    data: { status: 'completed', completedAt: new Date() }
  });
  await prisma.user.update({
    where: { id: payment.userId },
    data: {
      role: config.role,
      schemesLimit: config.schemesLimit,
      lessonsLimit: config.lessonsLimit,
      subscriptionEndsAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
    }
  });
}

// Teacher submits a payment notification after paying directly to your mobile-money number.
app.post('/api/payments/manual', authenticate, async (req, res) => {
  try {
    const { plan, phoneNumber, provider, transactionReference } = req.body;
    const normalizedPlan = normalizePlan(plan);
    if (!normalizedPlan) return res.status(400).json({ error: 'Invalid plan. Choose PRO or SCHOOL.' });

    const config = PLAN_CONFIG[normalizedPlan];
    let cleanPhone = '';
    try { cleanPhone = normalizeZambianPhone(phoneNumber); }
    catch (error) { return res.status(400).json({ error: error.message }); }

    const cleanProvider = String(provider || '').trim().toUpperCase();
    if (!['MTN', 'AIRTEL', 'ZAMTEL'].includes(cleanProvider)) {
      return res.status(400).json({ error: 'Choose MTN, Airtel or Zamtel.' });
    }

    const txRef = String(transactionReference || '').trim();
    if (!txRef || txRef.length < 3) {
      return res.status(400).json({ error: 'Enter the transaction/reference number from your mobile-money payment.' });
    }

    const user = await prisma.user.findUnique({ where: { id: req.userId } });
    if (!user) return res.status(404).json({ error: 'User not found.' });

    const duplicate = await prisma.payment.findFirst({ where: { externalId: txRef } });
    if (duplicate) return res.status(409).json({ error: 'That transaction reference has already been submitted.' });

    const referenceId = createManualReference();
    const transactionId = `MANUAL-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

    const payment = await prisma.payment.create({
      data: {
        userId: req.userId,
        referenceId,
        transactionId,
        amount: config.amount,
        currency: 'ZMW',
        provider: cleanProvider.toLowerCase(),
        phoneNumber: cleanPhone,
        status: 'pending',
        externalId: txRef,
        plan: normalizedPlan,
      },
    });

    return res.status(201).json({
      success: true,
      paymentId: payment.id,
      referenceId,
      status: 'pending',
      amount: config.amount,
      plan: normalizedPlan,
      message: 'Payment notification received. We will verify your payment and activate your plan.',
    });
  } catch (error) {
    console.error('Manual payment submission error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to submit payment.' });
  }
});

app.get('/api/payments/history', authenticate, async (req, res) => {
  try {
    const payments = await prisma.payment.findMany({
      where: { userId: req.userId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    res.json(payments);
  } catch (error) {
    console.error('Error fetching payment history:', error);
    res.status(500).json({ error: 'Failed to fetch payment history' });
  }
});

// ============ ADMIN ROUTES (FIXED) ============

const isAdmin = async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { role: true }
    });
    
    if (!user || user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    next();
  } catch (error) {
    console.error('Admin check error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// ============ OFFICIAL SYLLABUS IMPORT CENTRE ============
function parseSyllabusRows(text) {
  const lines = String(text || '').split(/\r?\n/).map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const rows = [];
  const ignored = /^(page\s+\d+|contents|table of contents|ministry of education|curriculum development centre|republic of zambia|syllabus|term\s+[123]|grade\s+\d+|form\s+\d+)$/i;
  for (const line of lines) {
    if (line.length < 4 || line.length > 260 || ignored.test(line)) continue;
    const cells = line.split(/\s*[|\t]\s*/).map(x => x.trim()).filter(Boolean);
    if (cells.length >= 2) {
      rows.push({ topic: cells[0] || '', subTopic: cells[1] || '', specificCompetence: cells[2] || '', expectedStandard: cells[3] || '', knowledge: cells[4] || '', skills: cells[5] || '', methods: cells[6] || '', resources: cells[7] || '', reference: '' });
    } else if (/^(?:\d+(?:\.\d+)*[.)]?\s+|topic\s*[:\-]|unit\s*[:\-])/i.test(line)) {
      const topic = line.replace(/^(?:\d+(?:\.\d+)*[.)]?\s+|topic\s*[:\-]\s*|unit\s*[:\-]\s*)/i, '').trim();
      if (topic && !rows.some(r => curriculumKey(r.topic) === curriculumKey(topic))) rows.push({ topic, subTopic: '', specificCompetence: '', expectedStandard: '', knowledge: '', skills: '', methods: '', resources: '', reference: '' });
    }
  }
  return rows.slice(0, 500);
}

app.get('/api/admin/curriculum/imports', authenticate, isAdmin, async (req, res) => {
  try {
    const imports = await prisma.curriculumImport.findMany({ orderBy: { createdAt: 'desc' }, take: 100, select: { id:true,fileName:true,curriculum:true,grade:true,subject:true,term:true,sourceTitle:true,sourceUrl:true,sourceBasis:true,rows:true,status:true,reviewNotes:true,approvedPackId:true,createdAt:true,updatedAt:true } });
    res.json({ imports });
  } catch (error) { res.status(500).json({ error: 'Could not load syllabus imports.' }); }
});

app.post('/api/admin/curriculum/imports', authenticate, isAdmin, syllabusUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose a syllabus file to upload.' });
    const { curriculum='cbc', grade='', subject='', term='', sourceTitle='', sourceUrl='', sourceBasis='' } = req.body;
    if (!grade.trim() || !subject.trim() || !term.trim()) return res.status(400).json({ error: 'Grade/Form, subject and term are required.' });
    if (!sourceBasis.trim()) return res.status(400).json({ error: 'Enter the issuing authority and source provenance before uploading.' });
    const ext = req.file.originalname.split('.').pop().toLowerCase();
    let extractedText = '';
    if (ext === 'pdf') {
      const parsed = await pdfParse(req.file.buffer);
      extractedText = parsed.text || '';
    } else if (ext === 'docx') {
      const mammoth = require('mammoth');
      const parsed = await mammoth.extractRawText({ buffer: req.file.buffer });
      extractedText = parsed.value || '';
    } else extractedText = req.file.buffer.toString('utf8');
    extractedText = extractedText.replace(/\u0000/g, '').slice(0, 500000);
    if (extractedText.trim().length < 40) return res.status(422).json({ error: 'Very little text could be extracted. This may be a scanned PDF. Use an OCR/text-searchable copy or enter the topics manually after upload.' });
    const rows = parseSyllabusRows(extractedText);
    const record = await prisma.curriculumImport.create({ data: { userId:req.userId,fileName:req.file.originalname,curriculum:String(curriculum).toLowerCase(),grade:grade.trim(),subject:subject.trim(),term:term.trim(),sourceTitle:sourceTitle.trim() || req.file.originalname,sourceUrl:sourceUrl.trim(),sourceBasis:sourceBasis.trim(),extractedText,rows,status:'pending' }, select:{id:true,fileName:true,curriculum:true,grade:true,subject:true,term:true,sourceTitle:true,sourceUrl:true,sourceBasis:true,rows:true,status:true,createdAt:true} });
    res.status(201).json({ import: record, extractedCharacterCount: extractedText.length, candidateRowCount: rows.length, reviewRequired: true, warning: 'Extraction is a draft only. Verify every topic, competence and standard against the original official document before approval.' });
  } catch (error) { console.error('Syllabus import failed:', error); res.status(500).json({ error: error.message || 'Could not process syllabus file.' }); }
});

app.put('/api/admin/curriculum/imports/:id', authenticate, isAdmin, async (req, res) => {
  try {
    const current = await prisma.curriculumImport.findUnique({ where:{id:req.params.id} });
    if (!current) return res.status(404).json({ error:'Import not found.' });
    if (current.status !== 'pending') return res.status(409).json({ error:'Only pending imports can be edited.' });
    const rows = Array.isArray(req.body.rows) ? req.body.rows.slice(0,500) : null;
    if (!rows || !rows.length || rows.some(r => !String(r.topic || '').trim())) return res.status(400).json({ error:'At least one row with a topic is required.' });
    const cleanRows = rows.map(r => ({ topic:String(r.topic||'').trim(),subTopic:String(r.subTopic||'').trim(),specificCompetence:String(r.specificCompetence||'').trim(),expectedStandard:String(r.expectedStandard||'').trim(),knowledge:String(r.knowledge||'').trim(),skills:String(r.skills||'').trim(),values:String(r.values||'').trim(),methods:String(r.methods||'').trim(),resources:String(r.resources||'').trim(),reference:String(r.reference||'').trim() }));
    const updated = await prisma.curriculumImport.update({ where:{id:current.id},data:{rows:cleanRows,reviewNotes:String(req.body.reviewNotes||'')} });
    res.json({ import: { id:updated.id,rows:updated.rows,status:updated.status,reviewNotes:updated.reviewNotes } });
  } catch (error) { res.status(500).json({ error:'Could not save reviewed rows.' }); }
});

app.post('/api/admin/curriculum/imports/:id/approve', authenticate, isAdmin, async (req, res) => {
  try {
    const record = await prisma.curriculumImport.findUnique({ where:{id:req.params.id} });
    if (!record) return res.status(404).json({ error:'Import not found.' });
    if (record.status !== 'pending') return res.status(409).json({ error:'This import has already been reviewed.' });
    const rows = Array.isArray(record.rows) ? record.rows : [];
    if (!rows.length || rows.some(r => !String(r.topic||'').trim())) return res.status(400).json({ error:'Review and add valid topic rows before approval.' });
    if (String(record.reviewNotes || '').trim().length < 12) return res.status(400).json({ error:'Add administrator review notes confirming the source authority and that the extracted rows were checked against the original document.' });
    const version = (await prisma.curriculumPack.aggregate({ where:{curriculum:record.curriculum,grade:record.grade,subject:record.subject,term:record.term}, _max:{version:true} }))._max.version || 0;
    const result = await prisma.$transaction(async tx => {
      await tx.curriculumPack.updateMany({ where:{curriculum:record.curriculum,grade:record.grade,subject:record.subject,term:record.term,active:true},data:{active:false} });
      const pack = await tx.curriculumPack.create({ data:{createdById:req.userId,curriculum:record.curriculum,grade:record.grade,subject:record.subject,term:record.term,version:version+1,sourceTitle:record.sourceTitle,sourceUrl:record.sourceUrl,sourceBasis:record.sourceBasis,rows,active:true} });
      await tx.curriculumImport.update({ where:{id:record.id},data:{status:'approved',approvedPackId:pack.id} });
      return pack;
    });
    res.json({ message:'Curriculum pack approved and activated.',pack:{id:result.id,grade:result.grade,subject:result.subject,term:result.term,version:result.version,rowCount:rows.length} });
  } catch (error) { console.error('Curriculum approval failed:',error); res.status(500).json({ error:'Could not approve curriculum pack.' }); }
});

app.post('/api/admin/curriculum/imports/:id/reject', authenticate, isAdmin, async (req, res) => {
  try {
    const result = await prisma.curriculumImport.updateMany({ where:{id:req.params.id,status:'pending'},data:{status:'rejected',reviewNotes:String(req.body.reason||'Rejected during source review')} });
    if (!result.count) return res.status(404).json({ error:'Pending import not found.' });
    res.json({ message:'Import rejected.' });
  } catch (error) { res.status(500).json({ error:'Could not reject import.' }); }
});

app.get('/api/admin/curriculum/packs', authenticate, isAdmin, async (req,res) => {
  try { const packs=await prisma.curriculumPack.findMany({orderBy:[{grade:'asc'},{subject:'asc'},{version:'desc'}],take:200,select:{id:true,curriculum:true,grade:true,subject:true,term:true,version:true,sourceTitle:true,sourceUrl:true,sourceBasis:true,rows:true,active:true,approvedAt:true}}); res.json({packs}); }
  catch(error){res.status(500).json({error:'Could not load approved packs.'});}
});

// Manual payment verification: admin checks the transaction in the mobile-money account
// and approves or rejects the teacher's request.
app.get('/api/admin/payments/pending', authenticate, isAdmin, async (req, res) => {
  try {
    const payments = await prisma.payment.findMany({
      where: { status: 'pending' },
      orderBy: { createdAt: 'asc' },
      take: 100,
      include: { user: { select: { fullName: true, email: true, school: true, phone: true } } },
    });
    res.json(payments);
  } catch (error) {
    console.error('Error fetching pending payments:', error);
    res.status(500).json({ error: 'Failed to fetch pending payments' });
  }
});

app.post('/api/admin/payments/:id/approve', authenticate, isAdmin, async (req, res) => {
  try {
    const payment = await prisma.payment.findUnique({ where: { id: req.params.id } });
    if (!payment) return res.status(404).json({ error: 'Payment not found.' });
    if (payment.status === 'completed') return res.json({ success: true, message: 'Payment is already approved.' });
    if (payment.status !== 'pending') return res.status(400).json({ error: `Payment is already ${payment.status}.` });

    await applySuccessfulPayment(payment);
    const updated = await prisma.payment.findUnique({ where: { id: payment.id } });
    res.json({ success: true, payment: updated, message: 'Payment approved and subscription activated for 90 days.' });
  } catch (error) {
    console.error('Error approving payment:', error);
    res.status(500).json({ error: error?.message || 'Failed to approve payment.' });
  }
});

app.post('/api/admin/payments/:id/reject', authenticate, isAdmin, async (req, res) => {
  try {
    const payment = await prisma.payment.findUnique({ where: { id: req.params.id } });
    if (!payment) return res.status(404).json({ error: 'Payment not found.' });
    if (payment.status !== 'pending') return res.status(400).json({ error: `Payment is already ${payment.status}.` });

    const updated = await prisma.payment.update({ where: { id: payment.id }, data: { status: 'failed' } });
    res.json({ success: true, payment: updated, message: 'Payment request rejected.' });
  } catch (error) {
    console.error('Error rejecting payment:', error);
    res.status(500).json({ error: error?.message || 'Failed to reject payment.' });
  }
});

// Admin Stats
app.get('/api/admin/stats', authenticate, isAdmin, async (req, res) => {
  try {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const activeSince = new Date(now.getTime() - 15 * 60 * 1000);

    const [
      totalUsers, totalLessons, totalSchemes, totalPayments,
      newUsersToday, lessonsToday, schemesToday, paymentsToday,
      completedRevenue, pendingModeration, activeUsers, proPayments, schoolPayments
    ] = await Promise.all([
      prisma.user.count(),
      prisma.lesson.count(),
      prisma.scheme.count(),
      prisma.payment.count(),
      prisma.user.count({ where: { createdAt: { gte: startOfToday } } }),
      prisma.lesson.count({ where: { createdAt: { gte: startOfToday } } }),
      prisma.scheme.count({ where: { createdAt: { gte: startOfToday } } }),
      prisma.payment.count({ where: { createdAt: { gte: startOfToday } } }),
      prisma.payment.aggregate({ where: { status: 'completed' }, _sum: { amount: true } }),
      Promise.resolve(0),
      prisma.user.count({ where: { lastActive: { gte: activeSince } } }).catch(() => 0),
      prisma.payment.count({ where: { status: 'completed', plan: 'PRO' } }).catch(() => 0),
      prisma.payment.count({ where: { status: 'completed', plan: 'SCHOOL' } }).catch(() => 0)
    ]);

    res.json({
      stats: {
        totalUsers,
        totalLessons,
        totalSchemes,
        totalPayments,
        revenue: Number(completedRevenue?._sum?.amount || 0),
        totalRevenue: Number(completedRevenue?._sum?.amount || 0),
        newUsersToday,
        lessonsToday,
        schemesToday,
        paymentsToday,
        activeUsers,
        pendingModeration,
        systemHealth: 'Operational',
        uptime: `${Math.floor(process.uptime() / 3600)}h ${Math.floor((process.uptime() % 3600) / 60)}m`,
        proPayments,
        schoolPayments
      }
    });
  } catch (error) {
    console.error('Admin stats error:', error);
    res.status(500).json({ error: 'Failed to load administrator statistics.' });
  }
});

// Admin Users (basic)
app.get('/api/admin/users', authenticate, isAdmin, async (req, res) => {
  try {
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        fullName: true,
        email: true,
        school: true,
        province: true,
        district: true,
        role: true,
        lessonsUsed: true,
        lessonsLimit: true,
        schemesUsed: true,
        schemesLimit: true,
        createdAt: true,
        subscriptionEndsAt: true
      }
    });
    res.json(users);
  } catch (error) {
    console.error('Error fetching users:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// Admin Detailed Users - FIXED (Simplified, no _count issues)
app.get('/api/admin/users/detailed', authenticate, isAdmin, async (req, res) => {
  try {
    console.log('📊 Fetching detailed users...');
    
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        fullName: true,
        email: true,
        school: true,
        province: true,
        district: true,
        role: true,
        lessonsUsed: true,
        lessonsLimit: true,
        schemesUsed: true,
        schemesLimit: true,
        createdAt: true,
        subscriptionEndsAt: true,
        lastActive: true
      }
    });

    const formattedUsers = users.map(user => ({
      id: String(user.id || ''),
      fullName: String(user.fullName || ''),
      email: String(user.email || ''),
      school: String(user.school || ''),
      province: String(user.province || ''),
      district: String(user.district || ''),
      role: String(user.role || 'FREE'),
      lessonsUsed: Number(user.lessonsUsed || 0),
      lessonsLimit: Number(user.lessonsLimit || 5),
      schemesUsed: Number(user.schemesUsed || 0),
      schemesLimit: Number(user.schemesLimit || 3),
      createdAt: user.createdAt ? user.createdAt.toISOString() : new Date().toISOString(),
      subscriptionEndsAt: user.subscriptionEndsAt ? user.subscriptionEndsAt.toISOString() : null,
      lastActive: user.lastActive ? user.lastActive.toISOString() : new Date().toISOString(),
      // These are the fields the frontend expects for toLocaleString
      totalLessons: Number(0),
      totalSchemes: Number(0),
      totalPayments: Number(0),
      totalNotes: Number(0),
      totalAssessments: Number(0),
      lessons: Number(user.lessonsUsed || 0),
      schemes: Number(user.schemesUsed || 0),
      payments: Number(0),
      notes: Number(0),
      assessments: Number(0)
    }));

    console.log(`✅ Found ${formattedUsers.length} users`);
    
    res.json({
      success: true,
      users: formattedUsers,
      total: formattedUsers.length
    });

  } catch (error) {
    console.error('❌ Error fetching detailed users:', error);
    res.json({
      success: false,
      users: [],
      total: 0,
      error: error.message
    });
  }
});

// Admin User Stats
app.get('/api/admin/users/:id/stats', authenticate, isAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        fullName: true,
        email: true,
        school: true,
        province: true,
        district: true,
        role: true,
        lessonsUsed: true,
        lessonsLimit: true,
        schemesUsed: true,
        schemesLimit: true,
        createdAt: true,
        subscriptionEndsAt: true,
        lastActive: true
      }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const recentLessons = await prisma.lesson.findMany({
      where: { userId: id },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        topic: true,
        subject: true,
        grade: true,
        createdAt: true
      }
    }).catch(() => []);

    const recentPayments = await prisma.payment.findMany({
      where: { userId: id },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        amount: true,
        status: true,
        createdAt: true,
        plan: true
      }
    }).catch(() => []);

    const recentSchemes = await prisma.scheme.findMany({
      where: { userId: id },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        subject: true,
        grade: true,
        term: true,
        createdAt: true
      }
    }).catch(() => []);

    res.json({
      user: {
        ...user,
        _count: undefined
      },
      stats: {
        totalLessons: Number(user.lessonsUsed || 0),
        totalSchemes: Number(user.schemesUsed || 0),
        totalPayments: Number(0),
        totalNotes: Number(0),
        totalAssessments: Number(0)
      },
      recentLessons: recentLessons.map(l => ({
        id: String(l.id || ''),
        topic: String(l.topic || ''),
        subject: String(l.subject || ''),
        grade: String(l.grade || ''),
        createdAt: l.createdAt ? l.createdAt.toISOString() : new Date().toISOString()
      })),
      recentPayments: recentPayments.map(p => ({
        id: String(p.id || ''),
        amount: Number(p.amount || 0),
        status: String(p.status || 'pending'),
        createdAt: p.createdAt ? p.createdAt.toISOString() : new Date().toISOString(),
        plan: String(p.plan || 'PRO')
      })),
      recentSchemes: recentSchemes.map(s => ({
        id: String(s.id || ''),
        subject: String(s.subject || ''),
        grade: String(s.grade || ''),
        term: String(s.term || ''),
        createdAt: s.createdAt ? s.createdAt.toISOString() : new Date().toISOString()
      }))
    });
  } catch (error) {
    console.error('❌ Error fetching user stats:', error);
    res.status(500).json({
      error: 'Failed to fetch user statistics',
      details: error.message
    });
  }
});

// Admin System Stats - FIXED (Simplified)
app.get('/api/admin/system/stats', authenticate, isAdmin, async (req, res) => {
  try {
    console.log('📊 Fetching system stats...');
    
    // Get all counts with guaranteed numbers
    const totalUsers = Number(await prisma.user.count().catch(() => 0));
    const totalLessons = Number(await prisma.lesson.count().catch(() => 0));
    const totalSchemes = Number(await prisma.scheme.count().catch(() => 0));
    const totalPayments = Number(await prisma.payment.count().catch(() => 0));
    const totalNotes = Number(await prisma.note.count().catch(() => 0));
    const totalAssessments = Number(await prisma.assessment.count().catch(() => 0));
    
    // Get revenue
    const revenueResult = await prisma.payment.aggregate({
      where: { status: 'completed' },
      _sum: { amount: true }
    }).catch(() => ({ _sum: { amount: 0 } }));
    const totalRevenue = Number(revenueResult?._sum?.amount || 0);
    
    // Get role counts
    const freeUsers = Number(await prisma.user.count({ where: { role: 'FREE' } }).catch(() => 0));
    const proUsers = Number(await prisma.user.count({ where: { role: 'PRO' } }).catch(() => 0));
    const schoolUsers = Number(await prisma.user.count({ where: { role: 'SCHOOL' } }).catch(() => 0));
    const adminUsers = Number(await prisma.user.count({ where: { role: 'ADMIN' } }).catch(() => 0));
    
    // Get new users last 30 days
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const newUsersLast30Days = Number(await prisma.user.count({
      where: { createdAt: { gte: thirtyDaysAgo } }
    }).catch(() => 0));

    // Get recent users
    const recentUsers = await prisma.user.findMany({
      take: 10,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        fullName: true,
        email: true,
        school: true,
        role: true,
        createdAt: true,
        lessonsUsed: true,
        schemesUsed: true
      }
    }).catch(() => []);

    const formattedRecentUsers = recentUsers.map(user => ({
      id: String(user.id || ''),
      fullName: String(user.fullName || ''),
      email: String(user.email || ''),
      school: String(user.school || ''),
      role: String(user.role || 'FREE'),
      createdAt: user.createdAt ? user.createdAt.toISOString() : new Date().toISOString(),
      lessonsUsed: Number(user.lessonsUsed || 0),
      schemesUsed: Number(user.schemesUsed || 0)
    }));

    // Return response with ALL numeric fields as numbers
    const response = {
      totals: {
        users: totalUsers,
        lessons: totalLessons,
        schemes: totalSchemes,
        payments: totalPayments,
        notes: totalNotes,
        assessments: totalAssessments,
        revenue: totalRevenue
      },
      growth: {
        newUsersLast30Days: newUsersLast30Days
      },
      subscriptions: {
        free: freeUsers,
        pro: proUsers,
        school: schoolUsers,
        admin: adminUsers
      },
      recent: {
        users: formattedRecentUsers,
        lessons: [],
        payments: []
      }
    };

    console.log('📊 System stats response sent successfully');
    res.json(response);

  } catch (error) {
    console.error('❌ Error fetching system stats:', error);
    // Always return a valid response with all numeric fields
    res.json({
      totals: { users: 0, lessons: 0, schemes: 0, payments: 0, notes: 0, assessments: 0, revenue: 0 },
      growth: { newUsersLast30Days: 0 },
      subscriptions: { free: 0, pro: 0, school: 0, admin: 0 },
      recent: { users: [], lessons: [], payments: [] }
    });
  }
});

// Admin Update User Role
app.put('/api/admin/users/:id/role', authenticate, isAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { role } = req.body;

    if (!['FREE', 'PRO', 'SCHOOL', 'ADMIN'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role. Must be FREE, PRO, SCHOOL, or ADMIN' });
    }

    const user = await prisma.user.update({
      where: { id },
      data: { role },
      select: { id: true, fullName: true, email: true, role: true }
    });

    res.json(user);
  } catch (error) {
    console.error('Error updating user role:', error);
    res.status(500).json({ error: 'Failed to update user role' });
  }
});

// Admin Lessons
app.get('/api/admin/lessons', authenticate, isAdmin, async (req, res) => {
  try {
    const lessons = await prisma.lesson.findMany({
      take: 50,
      orderBy: { createdAt: 'desc' },
      include: {
        user: {
          select: {
            fullName: true,
            email: true,
            school: true
          }
        }
      }
    });
    res.json(lessons);
  } catch (error) {
    console.error('Error fetching lessons:', error);
    res.status(500).json({ error: 'Failed to fetch lessons' });
  }
});

// Admin Schemes
app.get('/api/admin/schemes', authenticate, isAdmin, async (req, res) => {
  try {
    const schemes = await prisma.scheme.findMany({
      take: 50,
      orderBy: { createdAt: 'desc' },
      include: {
        user: {
          select: {
            fullName: true,
            email: true,
            school: true
          }
        }
      }
    });
    res.json(schemes);
  } catch (error) {
    console.error('Error fetching schemes:', error);
    res.status(500).json({ error: 'Failed to fetch schemes' });
  }
});

// Admin Payments
app.get('/api/admin/payments', authenticate, isAdmin, async (req, res) => {
  try {
    const payments = await prisma.payment.findMany({
      take: 50,
      orderBy: { createdAt: 'desc' },
      include: {
        user: {
          select: {
            fullName: true,
            email: true
          }
        }
      }
    });
    res.json(payments);
  } catch (error) {
    console.error('Error fetching payments:', error);
    res.status(500).json({ error: 'Failed to fetch payments' });
  }
});

// Admin Delete User
app.delete('/api/admin/users/:id', authenticate, isAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    
    if (id === req.userId) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }

    const user = await prisma.user.findUnique({
      where: { id }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    await prisma.user.delete({
      where: { id }
    });

    res.json({ success: true, message: 'User deleted successfully' });
  } catch (error) {
    console.error('Error deleting user:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// Admin System Health Check
app.get('/api/admin/health', authenticate, isAdmin, async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    
    let deepseekStatus = 'unknown';
    try {
      await deepseek.chat.completions.create({
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: 'test' }],
        max_tokens: 5
      });
      deepseekStatus = 'healthy';
    } catch (error) {
      deepseekStatus = 'unhealthy';
    }

    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      services: {
        database: 'connected',
        deepseek: deepseekStatus,
        manualPayments: 'enabled'
      },
      memory: process.memoryUsage(),
      version: process.version
    });
  } catch (error) {
    console.error('Health check error:', error);
    res.status(500).json({
      status: 'unhealthy',
      error: error.message
    });
  }
});

// ============ GET ROUTES ============

app.get('/api/lessons', authenticate, async (req, res) => {
  try {
    const lessons = await prisma.lesson.findMany({
      where: { userId: req.userId },
      orderBy: { createdAt: 'desc' },
      take: 20
    });
    res.json(lessons);
  } catch (error) {
    console.error('Error fetching lessons:', error);
    res.status(500).json({ error: 'Failed to fetch lessons' });
  }
});

app.get('/api/lessons/mine', authenticate, async (req, res) => {
  try {
    const lessons = await prisma.lesson.findMany({
      where: { userId: req.userId },
      orderBy: { createdAt: 'desc' },
      take: 20
    });
    res.json(lessons);
  } catch (error) {
    console.error('Error fetching lessons:', error);
    res.status(500).json({ error: 'Failed to fetch lessons' });
  }
});

app.get('/api/schemes', authenticate, async (req, res) => {
  try {
    const schemes = await prisma.scheme.findMany({
      where: { userId: req.userId },
      orderBy: { createdAt: 'desc' },
      take: 10
    });
    res.json(schemes);
  } catch (error) {
    console.error('Error fetching schemes:', error);
    res.status(500).json({ error: 'Failed to fetch schemes' });
  }
});

app.get('/api/schemes/mine', authenticate, async (req, res) => {
  try {
    const schemes = await prisma.scheme.findMany({
      where: { userId: req.userId },
      orderBy: { createdAt: 'desc' },
      take: 10
    });
    res.json(schemes);
  } catch (error) {
    console.error('Error fetching schemes:', error);
    res.status(500).json({ error: 'Failed to fetch schemes' });
  }
});

// ============ CURRICULUM CATALOG API ============
app.get('/api/curriculum/subjects', async (req, res) => {
  try {
    const curriculum = String(req.query.curriculum || 'cbc').toLowerCase();
    const grade = String(req.query.grade || '');
    const term = String(req.query.term || '');
    const localSources = listCurriculumSources({ curriculum, grade, term });
    const catalog = catalogSubjects();
    let cdcSubjects = [];
    if (curriculum === 'cbc' && grade) {
      try {
        // The CDC grade page exposes the authoritative subject filter. We
        // discover subject names through the same repository integration used
        // for resources rather than maintaining another hard-coded list.
        const { getSubjectCatalog } = require('./utils/cdcLibrary');
        cdcSubjects = await getSubjectCatalog({ grade });
      } catch (error) {
        console.warn(`⚠️ CDC subject catalog unavailable: ${error.message}`);
      }
    }
    let importedSubjects = [];
    try { importedSubjects = (await prisma.curriculumPack.findMany({ where:{ active:true, curriculum, ...(grade ? {grade} : {}), ...(term ? {term} : {}) }, select:{subject:true}, distinct:['subject'] })).map(x=>x.subject); } catch (_) {}
    const subjects = [...new Set([...catalog, ...localSources.map((s) => s.subject).filter(Boolean), ...cdcSubjects, ...importedSubjects])].sort();
    const sourceBySubject = {};
    for (const source of localSources) sourceBySubject[source.subject] = true;
    for (const subjectName of importedSubjects) sourceBySubject[subjectName] = true;
    if (curriculum === 'cbc') {
      for (const subject of subjects) {
        if (getRegisteredOfficialSource(subject)) sourceBySubject[subject] = true;
      }
    }
    res.json({
      curriculum, grade, term, subjects,
      sources: localSources,
      sourceAvailability: Object.fromEntries(subjects.map((s) => [s, Boolean(sourceBySubject[s])]))
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load curriculum subjects' });
  }
});

app.get('/api/curriculum/topics', async (req, res) => {
  try {
    const curriculum = String(req.query.curriculum || 'cbc').toLowerCase();
    const grade = String(req.query.grade || '');
    const subject = String(req.query.subject || '');
    const term = String(req.query.term || '');
    let sources = listCurriculumSources({ curriculum, grade, subject, term });
    let rows = listCurriculumRows({ curriculum, grade, subject, term });
    if (curriculum === 'cbc') {
      try {
        const cdcResources = await listCDCResources({ grade, subject, term });
        const cdcRows = await loadCDCRows({ grade, subject, term });
        if (cdcResources.length || cdcRows.length) {
          sources = cdcResources.length
            ? cdcResources.map((r) => ({ curriculum: 'cbc', subject, grade, term, sourceType: 'cdc_digital_library', sourceBasis: 'CDC Digital Library — Curriculum Development Centre, Ministry of Education, Zambia', officialSource: r.url, title: r.title, file: `cdc:${r.id}` }))
            : [{ curriculum: 'cbc', subject, grade, term, sourceType: 'ministry_dcd_syllabus', sourceBasis: 'Ministry of Education, Directorate of Curriculum Development — finalized syllabus', officialSource: cdcRows[0]?.officialSource || '', title: cdcRows[0]?.cdcResourceTitle || `${subject} ${grade} finalized syllabus`, file: 'ministry:dcd' }];
          rows = cdcRows.map((r) => ({ ...r, _source: { subject, grade, term, sourceType: r.sourceType || (cdcResources.length ? 'cdc_digital_library' : 'ministry_dcd_syllabus'), sourceBasis: r.sourceBasis || (cdcResources.length ? 'CDC Digital Library — Curriculum Development Centre, Ministry of Education, Zambia' : 'Ministry of Education, Directorate of Curriculum Development — finalized syllabus'), officialSource: r.cdcResourceUrl || r.officialSource || '', file: `${cdcResources.length ? 'cdc' : 'ministry'}:${r.cdcResourceTitle || ''}` } }));
        }
      } catch (error) { console.warn(`⚠️ CDC topics unavailable: ${error.message}`); }
    }
    {
      try {
        const approved = await prisma.curriculumPack.findMany({ where: { active: true, curriculum, ...(grade ? { grade } : {}), ...(subject ? { subject } : {}), ...(term ? { term } : {}) }, orderBy: { approvedAt: 'desc' } });
        for (const pack of approved) {
          sources.push({ curriculum: pack.curriculum, subject: pack.subject, grade: pack.grade, term: pack.term, sourceType: 'admin_approved_curriculum_pack', sourceBasis: pack.sourceBasis, officialSource: pack.sourceUrl, title: pack.sourceTitle, version: pack.version, file: `approved:${pack.id}` });
          rows.push(...(Array.isArray(pack.rows) ? pack.rows : []).map(row => ({ ...row, _source: { subject: pack.subject, grade: pack.grade, term: pack.term, sourceType: 'admin_approved_curriculum_pack', sourceBasis: pack.sourceBasis, officialSource: pack.sourceUrl, file: `approved:${pack.id}`, version: pack.version } })));
        }
      } catch (error) { console.warn('Approved packs unavailable:', error.message); }
    }
    const topics = [...new Set(rows.map((r) => r.topic).filter(Boolean))];
    const subtopics = [...new Set(rows.map((r) => r.subTopic || r.subtopic).filter(Boolean))];
    res.json({ curriculum, grade, subject, term, hasLocalSource: sources.length > 0, hasCDCSource: sources.some(s => s.sourceType === 'cdc_digital_library'), sourceStatus: sources.some(s => s.sourceType === 'cdc_digital_library') ? 'VERIFIED_CDC_LIBRARY_AVAILABLE' : (sources.length ? 'VERIFIED_LOCAL_PACK_AVAILABLE' : 'NO_CDC_SOURCE'), topics, subtopics, rows, sources });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load curriculum topics' });
  }
});

app.get('/api/curriculum/status', async (req, res) => {
  try {
    const curriculum = String(req.query.curriculum || 'cbc').toLowerCase();
    const grade = String(req.query.grade || '');
    const subject = String(req.query.subject || '');
    const term = String(req.query.term || '');
    let sources = listCurriculumSources({ curriculum, grade, subject, term });
    let cdcResources = [];
    if (curriculum === 'cbc') {
      try { cdcResources = await listCDCResources({ grade, subject, term }); } catch (error) { console.warn(`⚠️ CDC status lookup failed: ${error.message}`); }
      if (cdcResources.length) sources = cdcResources.map(r => ({ curriculum: 'cbc', subject, grade, term, sourceType: 'cdc_digital_library', title: r.title, officialSource: r.url, file: `cdc:${r.id}` }));
    }
    const officialSource = curriculum === 'cbc' ? getRegisteredOfficialSource(subject) : null;
    const status = curriculum === 'cbc' ? (cdcResources.length ? 'VERIFIED_CDC_LIBRARY_AVAILABLE' : (sources.length ? 'VERIFIED_LOCAL_PACK_AVAILABLE' : (officialSource ? 'OFFICIAL_SOURCE_REGISTERED_NO_LOCAL_PACK' : 'NO_CDC_SOURCE'))) : 'OBC_MODE';
    res.json({ curriculum, grade, subject, term, status, sources, cdcResources, officialSource: officialSource || null, references: curriculum === 'cbc' ? getReferenceTitles({ subject, grade, term }) : [] });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load curriculum status' });
  }
});

// ============ START SERVER ============

// ================= RECORD OF WORK / WEEKLY FORECAST =================
function plannerSafe(v) { return String(v ?? ''); }
function plannerCell(text, bold=false, size=18) {
  return new TableCell({ children: [new Paragraph({
    spacing: { before: 0, after: 0 },
    children: [new TextRun({ text: plannerSafe(text), bold, font: 'Times New Roman', size })]
  })] });
}
function plannerPayload(body) {
  const rows = Array.isArray(body?.rows) ? body.rows : [];
  return {
    title: body?.title || 'Term Planning Document', subject: body?.subject || '', grade: body?.grade || '',
    term: body?.term || '', year: body?.year || new Date().getFullYear(), teacher: body?.teacher || '', school: body?.school || '', rows
  };
}
function plannerDocx(data, type) {
  const isForecast = type === 'weekly-forecast';
  const title = isForecast ? 'WEEKLY FORECAST' : 'RECORD OF WORK';
  const headers = isForecast
    ? ['WK','UNIT','DAY','TOPIC/SUB-TOPIC','LEARNING OUTCOMES','TEACHING METHODS','T/L AIDS','REFERENCES','COMMENTS']
    : ['WEEK','DATE','TOPIC','SUB-TOPIC','WORK COVERED','REMARKS'];
  const keys = isForecast
    ? ['week','unit','day','topicSubtopic','learningOutcomes','teachingMethods','aids','references','comments']
    : ['week','date','topic','subTopic','workCovered','remarks'];
  const rows = [new TableRow({ children: headers.map(h => plannerCell(h, true, 16)) })];
  for (const row of data.rows) rows.push(new TableRow({ children: keys.map(k => plannerCell(row?.[k] ?? '', false, 15)) }));
  return new Document({ sections: [{ properties: { page: { size: { width: 16838, height: 11906, orientation: 'landscape' }, margin: { top: 450, right: 450, bottom: 450, left: 450 } } }, children: [
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text:'REPUBLIC OF ZAMBIA', bold:true, font:'Times New Roman', size:20 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text:'MINISTRY OF EDUCATION', bold:true, font:'Times New Roman', size:22 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: data.school.toUpperCase(), bold:true, font:'Times New Roman', size:20 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text:title, bold:true, font:'Times New Roman', size:22 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text:`SUBJECT: ${data.subject.toUpperCase()}    GRADE/FORM: ${data.grade}    TERM: ${data.term}    YEAR: ${data.year}`, bold:true, font:'Times New Roman', size:17 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text:`TEACHER: ${data.teacher}`, font:'Times New Roman', size:17 })] }),
    new Table({ width:{size:100,type:WidthType.PERCENTAGE}, rows })
  ] }] });
}
function plannerPdf(data, type, res) {
  const isForecast = type === 'weekly-forecast';
  const title = isForecast ? 'WEEKLY FORECAST' : 'RECORD OF WORK';
  const headers = isForecast ? ['WK','UNIT','DAY','TOPIC/SUB-TOPIC','LEARNING OUTCOMES','TEACHING METHODS','T/L AIDS','REFERENCES','COMMENTS'] : ['WEEK','DATE','TOPIC','SUB-TOPIC','WORK COVERED','REMARKS'];
  const keys = isForecast ? ['week','unit','day','topicSubtopic','learningOutcomes','teachingMethods','aids','references','comments'] : ['week','date','topic','subTopic','workCovered','remarks'];
  const doc = new PDFDocument({ size:'A3', layout:'landscape', margin:28 });
  res.setHeader('Content-Type','application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${type}_${String(data.subject||'document').replace(/[^a-z0-9_-]/gi,'_')}_${data.term||''}_${data.year||''}.pdf"`);
  doc.pipe(res);
  doc.font('Helvetica-Bold').fontSize(15).text('REPUBLIC OF ZAMBIA',{align:'center'});
  doc.fontSize(14).text('MINISTRY OF EDUCATION',{align:'center'});
  doc.fontSize(14).text(data.school || '',{align:'center'});
  doc.fontSize(15).text(title,{align:'center'});
  doc.fontSize(10).text(`SUBJECT: ${data.subject}    GRADE/FORM: ${data.grade}    TERM: ${data.term}    YEAR: ${data.year}    TEACHER: ${data.teacher}`,{align:'center'});
  doc.moveDown(.5);
  const totalW=doc.page.width-56, widths=headers.map((_,i)=> totalW/headers.length);
  let y=doc.y; const lineH=30;
  const cell=(x,w,h,t,b=false)=>{doc.rect(x,y,w,h).stroke();doc.font(b?'Helvetica-Bold':'Helvetica').fontSize(6.5).text(plannerSafe(t),x+2,y+3,{width:w-4,height:h-6,ellipsis:true});};
  let x=28; headers.forEach((h,i)=>{cell(x,widths[i],lineH,h,true);x+=widths[i]}); y+=lineH;
  for(const row of data.rows){
    const vals=keys.map(k=>row?.[k]??'');
    const h=Math.max(26, Math.min(95, ...vals.map((v,i)=>Math.ceil(plannerSafe(v).length/Math.max(12,Math.floor(widths[i]/4.3)))*7+10)));
    if(y+h>doc.page.height-35){doc.addPage();y=28;x=28;headers.forEach((h2,i)=>{cell(x,widths[i],lineH,h2,true);x+=widths[i]});y+=lineH;}
    x=28; vals.forEach((v,i)=>{cell(x,widths[i],h,v,false);x+=widths[i]}); y+=h;
  }
  doc.end();
}

// Persist teacher planning documents. Each record is isolated to its owner.
const PLANNER_TYPES = ['record-of-work', 'weekly-forecast'];
app.get('/api/planner/from-scheme/:schemeId/:type', authenticate, async (req, res) => {
  try {
    const { schemeId, type } = req.params;
    if (!PLANNER_TYPES.includes(type)) return res.status(400).json({ error: 'Invalid planner type' });
    const scheme = await prisma.scheme.findFirst({ where: { id: schemeId, userId: req.userId } });
    if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
    const weeks = Array.isArray(scheme.weeks) ? scheme.weeks : [];
    const rows = [];
    for (const item of weeks) {
      const week = Number(item.week || rows.length + 1);
      const nested = Array.isArray(item.topics) ? item.topics[0] || {} : {};
      const topic = item.topic || nested.topic || '';
      const subTopic = item.subTopic || item.subtopic || nested.subTopic || nested.subtopic || '';
      const competence = item.specificCompetences || item.specificCompetence || nested.specificCompetence || nested.specificOutcome || '';
      if (!topic && !item.isAssessment && !item.isRevision) continue;
      if (type === 'record-of-work') {
        rows.push({ week: String(week), date: '', topic, subTopic, workCovered: '', remarks: '' });
      } else {
        const outcomes = Array.isArray(competence) ? competence.join('; ') : String(competence || '');
        const methods = item.strategies || item.methods || nested.methods || '';
        const aids = item.resources || item.aids || nested.aids || '';
        const refs = item.reference || item.references || nested.references || '';
        for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) {
          rows.push({ week: String(week), unit: topic, day, topicSubtopic: [topic, subTopic].filter(Boolean).join(' — '), learningOutcomes: outcomes, teachingMethods: Array.isArray(methods) ? methods.join(', ') : String(methods), aids: Array.isArray(aids) ? aids.join(', ') : String(aids), references: Array.isArray(refs) ? refs.join('; ') : String(refs), comments: '' });
        }
      }
    }
    res.json({ title: `${scheme.subject} ${type === 'weekly-forecast' ? 'Weekly Forecast' : 'Record of Work'} — ${scheme.term}`, subject: scheme.subject, grade: scheme.grade, term: scheme.term, year: scheme.year, teacher: scheme.teacherName || '', school: scheme.school || '', rows, sourceSchemeId: scheme.id, curriculum: scheme.curriculum });
  } catch (error) { console.error('Scheme-to-planner conversion error:', error); res.status(500).json({ error: 'Failed to prepare planning document from Scheme of Work' }); }
});

app.get('/api/planner/:type', authenticate, async (req, res) => {
  try {
    const type = req.params.type;
    if (!PLANNER_TYPES.includes(type)) return res.status(400).json({ error: 'Invalid planner type' });
    const docs = await prisma.plannerDocument.findMany({ where: { userId: req.userId, type }, orderBy: { updatedAt: 'desc' } });
    res.json(docs);
  } catch (error) { console.error('Planner list error:', error); res.status(500).json({ error: 'Failed to load saved planning documents' }); }
});
app.post('/api/planner/:type', authenticate, async (req, res) => {
  try {
    const type = req.params.type;
    if (!PLANNER_TYPES.includes(type)) return res.status(400).json({ error: 'Invalid planner type' });
    const data = plannerPayload(req.body);
    if (!data.subject || !data.grade || !Array.isArray(data.rows) || !data.rows.length) return res.status(400).json({ error: 'Subject, grade and at least one planning row are required' });
    const doc = await prisma.plannerDocument.create({ data: { userId: req.userId, type, ...data } });
    res.status(201).json(doc);
  } catch (error) { console.error('Planner save error:', error); res.status(500).json({ error: 'Failed to save planning document' }); }
});
app.put('/api/planner/:type/:id', authenticate, async (req, res) => {
  try {
    const type = req.params.type;
    if (!PLANNER_TYPES.includes(type)) return res.status(400).json({ error: 'Invalid planner type' });
    const existing = await prisma.plannerDocument.findFirst({ where: { id: req.params.id, userId: req.userId, type } });
    if (!existing) return res.status(404).json({ error: 'Planning document not found' });
    const data = plannerPayload(req.body);
    const doc = await prisma.plannerDocument.update({ where: { id: existing.id }, data });
    res.json(doc);
  } catch (error) { console.error('Planner update error:', error); res.status(500).json({ error: 'Failed to update planning document' }); }
});
app.delete('/api/planner/:type/:id', authenticate, async (req, res) => {
  try {
    const type = req.params.type;
    if (!PLANNER_TYPES.includes(type)) return res.status(400).json({ error: 'Invalid planner type' });
    const existing = await prisma.plannerDocument.findFirst({ where: { id: req.params.id, userId: req.userId, type } });
    if (!existing) return res.status(404).json({ error: 'Planning document not found' });
    await prisma.plannerDocument.delete({ where: { id: existing.id } });
    res.status(204).send();
  } catch (error) { console.error('Planner delete error:', error); res.status(500).json({ error: 'Failed to delete planning document' }); }
});

app.post('/api/planner/export/:type/word', authenticate, async (req,res)=>{
  try {
    const type=req.params.type;
    if(!['record-of-work','weekly-forecast'].includes(type)) return res.status(400).json({error:'Invalid planner type'});
    const data=plannerPayload(req.body);
    const buffer=await Packer.toBuffer(plannerDocx(data,type));
    res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition',`attachment; filename="${type}_${String(data.subject||'document').replace(/[^a-z0-9_-]/gi,'_')}_${data.term||''}_${data.year||''}.docx"`);
    res.send(buffer);
  } catch(e){ console.error('Planner Word export error:',e); res.status(500).json({error:'Failed to export editable Word document'}); }
});
app.post('/api/planner/export/:type/pdf', authenticate, async (req,res)=>{
  try {
    const type=req.params.type;
    if(!['record-of-work','weekly-forecast'].includes(type)) return res.status(400).json({error:'Invalid planner type'});
    plannerPdf(plannerPayload(req.body),type,res);
  } catch(e){ console.error('Planner PDF export error:',e); if(!res.headersSent) res.status(500).json({error:'Failed to export PDF'}); }
});
// =====================================================================

app.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ Server running on port ${PORT}`);
  console.log(`✅ Health check: http://localhost:${PORT}/health`);
  console.log(`✅ Auth routes available at /api/auth/*`);
  console.log(`✅ Lesson generation available at /api/lessons/generate`);
  console.log(`✅ Scheme generation available at /api/schemes/generate`);
  console.log(`✅ Scheme export available at /api/schemes/export/:id/:format`);
  console.log(`✅ Notes routes available at /api/notes`);
  console.log(`✅ Assessments routes available at /api/assessments`);
  console.log(`✅ Payment routes available at /api/payments/*`);
  console.log(`✅ Admin routes available at /api/admin/*`);
  console.log(`✅ Get lessons at /api/lessons`);
  console.log(`✅ Get schemes at /api/schemes`);
  console.log(`✅ Get lessons (alias) at /api/lessons/mine`);
  console.log(`✅ Get schemes (alias) at /api/schemes/mine`);
  console.log(`✅ DeepSeek AI integration enabled`);
  console.log(`✅ Manual payment verification enabled`);
  console.log(`✅ CORS enabled for Vercel and Render frontend`);
});

process.on('SIGTERM', () => {
  console.log('SIGTERM received, closing server...');
  prisma.$disconnect();
  process.exit(0);
});
