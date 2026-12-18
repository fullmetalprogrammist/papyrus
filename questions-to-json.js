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
    .replace(/\s+/g, ' ')
    .trim();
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

// --- вопросы + заголовки ---

const QUESTION_RE = /\[:question:\]\(([^)]+)\)\s*(.+)/;
const HEADING_RE = /^(#{1,6})\s+(.+)$/;

/**
 * Извлекает вопросы из тела файла вместе со стеком заголовков,
 * актуальным на момент вопроса.
 * @returns {Array<{id:string,text:string,path:string,headings:Array<{level:number,text:string,slug:string}>}>}
 */
function extractQuestions(filePath, body) {
  const questions = [];
  const lines = body.split(/\r?\n/);
  const headingStack = [];
  let inFence = false;
  let fenceMarker = null;

  for (const rawLine of lines) {
    const fenceMatch = rawLine.match(/^\s*(```+|~~~+)/);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fenceMatch[1][0];
      } else if (fenceMatch[1][0] === fenceMarker) {
        inFence = false;
        fenceMarker = null;
      }
      continue;
    }
    if (inFence) continue;

    const h = rawLine.match(HEADING_RE);
    if (h) {
      const level = h[1].length;
      const text = h[2].trim();
      while (headingStack.length && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, text, slug: slugify(text) });
      continue;
    }

    const q = rawLine.match(QUESTION_RE);
    if (q) {
      const id = q[1].trim();
      const text = q[2].trim();
      const anchor = headingStack.length ? headingStack[headingStack.length - 1].slug : '';
      const questionPath = anchor ? `${filePath}#${anchor}` : filePath;

      questions.push({
        id,
        text,
        path: questionPath,
        headings: headingStack.map(h => ({ ...h })),
      });
    }
  }

  return questions;
}

// --- обход файлов ---

function walkFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(full, out);
    else if (e.isFile() && e.name.endsWith('.md')) out.push(full);
  }
  return out;
}

// --- сборка ---

const questionsByFile = new Map(); // contentPath -> [{id,text,path,headings}]
const titleByFile = new Map();     // contentPath -> title
const headersByFile = new Map();   // contentPath -> number|null
const allQuestions = [];

for (const file of walkFiles(CONTENT_DIR)) {
  const raw = fs.readFileSync(file, 'utf8');
  const { data, body } = parseFrontMatter(raw);
  const contentFilePath = toContentPath(file);

  const headersRaw = data.headers;
  const headersNum = headersRaw !== undefined && headersRaw !== ''
    ? Number.parseInt(String(headersRaw), 10)
    : null;
  const headers = (headersNum !== null && Number.isFinite(headersNum) && headersNum >= 0)
    ? headersNum
    : null;

  const qs = extractQuestions(contentFilePath, body);
  if (qs.length) {
    questionsByFile.set(contentFilePath, qs);
    titleByFile.set(contentFilePath, data.title || path.basename(file, '.md'));
    headersByFile.set(contentFilePath, headers);
  }
}

// --- построение header-тем ---

/**
 * Строит дерево header-тем для файла и распределяет вопросы по topicId.
 * Возвращает { node, questions: [{id,text,path,topicId}] }.
 */
function buildHeaderTopics(fileTopicId, qs, maxLevel) {
  const fileTitle = fileTopicId.split('/').pop().replace(/\.md$/i, '');
  const rootNode = {
    id: fileTopicId,
    title: fileTitle,
    type: 'file',
    children: [],
  };

  const nodeById = new Map();
  nodeById.set(fileTopicId, rootNode);

  const getOrCreateHeaderNode = (parentNode, heading) => {
    const id = parentNode.id + '/' + heading.slug;
    let node = nodeById.get(id);
    if (!node) {
      node = {
        id,
        title: heading.text,
        type: 'header',
        children: [],
      };
      parentNode.children.push(node);
      nodeById.set(id, node);
    }
    return node;
  };

  const questions = [];

  for (const q of qs) {
    const filtered = q.headings.filter(h => maxLevel === 0 || h.level <= maxLevel);

    let topicId = fileTopicId;
    if (filtered.length > 0) {
      let parent = rootNode;
      for (const h of filtered) {
        parent = getOrCreateHeaderNode(parent, h);
      }
      topicId = parent.id;
    }

    questions.push({
      id: q.id,
      text: q.text,
      path: q.path,
      topicId,
    });
  }

  return { node: rootNode, questions };
}

// --- дерево тем ---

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
        const headers = headersByFile.get(cp);
        const qs = questionsByFile.get(cp);

        if (headers !== null) {
          const { node, questions } = buildHeaderTopics(cp, qs, headers);
          children.push(node);
          allQuestions.push(...questions);
        } else {
          children.push({
            id: cp,
            title: titleByFile.get(cp),
            type: 'file',
            children: [],
          });
          for (const q of qs) {
            allQuestions.push({
              id: q.id,
              text: q.text,
              path: q.path,
              topicId: cp,
            });
          }
        }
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