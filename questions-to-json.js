// scan.js — запуск: node scan.js (из корня, где лежит /content)
const fs = require('fs');
const path = require('path');

const BASE_PATH = 'https://github.com/fullmetalprogrammist/papyrus/blob/main';
const CONTENT_DIR = path.resolve(process.cwd(), 'content');
const OUT_FILE = path.resolve(process.cwd(), 'questions.json');

// --- утилиты ---

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function toContentPath(absPath) {
  const rel = path.relative(path.dirname(CONTENT_DIR), absPath);
  return toPosix(rel);
}

function slugify(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
}

function parseFrontMatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, body: text };
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    let value = line.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    data[line.slice(0, idx).trim()] = value;
  }
  return { data, body: text.slice(m[0].length) };
}

// --- вопросы ---

const QUESTION_RE = /\[:question:\]\(([^)]+)\)\s*(.+)/;
const HEADING_RE = /^(#{1,6})\s+(.+)$/;

function extractQuestions(filePath, body) {
  const questions = [];
  const lines = body.split(/\r?\n/);
  const headingStack = [];

  for (const line of lines) {
    const h = line.match(HEADING_RE);
    if (h) {
      const level = h[1].length;
      const slug = slugify(h[2]);
      while (headingStack.length && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, slug });
      continue;
    }

    const q = line.match(QUESTION_RE);
    if (q) {
      const id = q[1].trim();
      const text = q[2].trim();
      const anchor = headingStack.length ? headingStack[headingStack.length - 1].slug : '';
      const questionPath = anchor ? `${filePath}#${anchor}` : filePath;

      const topicIds = [filePath];
      let cur = path.dirname(filePath);
      while (cur && cur.startsWith(CONTENT_DIR)) {
        topicIds.push(toContentPath(cur));
        const parent = path.dirname(cur);
        if (parent === cur) break;
        cur = parent;
      }

      questions.push({ id, text, path: questionPath, topicId: filePath });
    }
  }

  return questions;
}

// --- обход ---

function walkFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(full, out);
    else if (e.isFile() && e.name.endsWith('.md')) out.push(full);
  }
  return out;
}

// --- сборка ---

const questionsByFile = new Map(); // contentPath -> questions[]
const titleByFile = new Map();     // contentPath -> title
const allQuestions = [];

for (const file of walkFiles(CONTENT_DIR)) {
  const raw = fs.readFileSync(file, 'utf8');
  const { data, body } = parseFrontMatter(raw);
  const contentFilePath = toContentPath(file);
  const qs = extractQuestions(contentFilePath, body);
  if (qs.length) {
    questionsByFile.set(contentFilePath, qs);
    titleByFile.set(
      contentFilePath,
      data.title || path.basename(file, '.md')
    );
    allQuestions.push(...qs);
  }
}

// дерево только по файлам с вопросами + их родительским директориям
function buildTopicTree(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const children = [];

  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      const sub = buildTopicTree(full);
      if (sub) children.push(sub);
    } else if (e.isFile() && e.name.endsWith('.md')) {
      const cp = toContentPath(full);
      if (questionsByFile.has(cp)) {
        children.push({
          id: cp,
          title: titleByFile.get(cp),
          type: 'file',
          children: [],
        });
      }
    }
  }

  if (!children.length) return null;

  children.sort((a, b) => a.title.localeCompare(b.title));

  return {
    id: toContentPath(dir),
    title: path.basename(dir),
    type: 'folder',
    children,
  };
}

const topics = buildTopicTree(CONTENT_DIR);

fs.writeFileSync(
  OUT_FILE,
  JSON.stringify({ basePath: BASE_PATH, topics, questions: allQuestions }, null, 2),
  'utf8'
);
console.log(`Готово: ${allQuestions.length} вопросов → ${OUT_FILE}`);