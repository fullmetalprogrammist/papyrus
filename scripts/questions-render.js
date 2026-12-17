/* ============================================================
   Константы и настройки
   ============================================================ */

const DATA_URL = '/papyrus/questions.json';
const STORAGE_KEY = 'papyrus_question_ratings';

const DIFFICULTY_LABELS = {
    again: 'Не смог вспомнить',
    hard: 'Сложный',
    good: 'Средний',
    easy: 'Легкий'
};

// --- FSRS ---
const { FSRS, createEmptyCard, Rating } = window.FSRS;
const fsrs = new FSRS();

const RATING_MAP = {
    again: Rating.Again,
    hard:  Rating.Hard,
    good:  Rating.Good,
    easy:  Rating.Easy
};

// --- состояние страницы ---
let allQuestions = [];
let allBasePath = '';


/* ============================================================
   localStorage: чтение и запись оценок
   ============================================================ */

function loadRatings() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch {
        return {};
    }
}

function saveRatings(ratings) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ratings));
}

function getRating(id) {
    return loadRatings()[id] || {};
}

function updateEntry(questionId, patch) {
    const ratings = loadRatings();
    const entry = ratings[questionId] || {};
    Object.assign(entry, patch);
    ratings[questionId] = entry;
    saveRatings(ratings);
}

function setImportance(questionId, code) {
    updateEntry(questionId, { importance: code });
}


/* ============================================================
   FSRS: применение оценки сложности
   ============================================================ */

function applyFsrsRating(questionId, difficultyCode) {
    const ratings = loadRatings();
    const entry = ratings[questionId] || {};

    const card = entry.fsrsCard
        ? Object.assign(createEmptyCard(), entry.fsrsCard)
        : createEmptyCard();

    const now = new Date();
    const schedulingCards = fsrs.repeat(card, now);
    const updatedCard = schedulingCards[RATING_MAP[difficultyCode]].card;

    updateEntry(questionId, {
        difficulty: difficultyCode,
        ratedAt: now.toISOString(),
        fsrsCard: updatedCard
    });
}


/* ============================================================
   Форматирование времени
   ============================================================ */

function timeAgo(value) {
    if (!value) return '';
    let ratedMs;
    if (typeof value === 'number') {
        ratedMs = value * 1000;
    } else {
        const local = String(value).replace(/Z$/, '');
        ratedMs = new Date(local).getTime();
    }
    const diff = Math.floor((Date.now() - ratedMs) / 1000);
    if (diff < 60) return '1m ago';
    const minutes = Math.floor(diff / 60);
    if (minutes < 60) return minutes + 'm ago';
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + 'h ago';
    const days = Math.floor(hours / 24);
    return days + 'd ago';
}

function nextReviewLabel(fsrsCard) {
    if (!fsrsCard || !fsrsCard.due) return '';
    const due = new Date(String(fsrsCard.due).replace(/Z$/, ''));
    const diffMs = due.getTime() - Date.now();
    if (diffMs <= 0) return 'след. повтор: сейчас';

    const diffMin = Math.ceil(diffMs / (1000 * 60));
    if (diffMin < 60) return 'след. повтор: ' + diffMin + 'm';

    const diffHours = Math.ceil(diffMs / (1000 * 60 * 60));
    if (diffHours < 24) return 'след. повтор: ' + diffHours + 'h';

    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    return 'след. повтор: ' + diffDays + 'd';
}


/* ============================================================
   Ссылка на ответ
   ============================================================ */

function buildAnswerUrl(basePath, path) {
    const [filePart, anchor] = path.split('#');
    const rel = filePart.replace(/^\//, '');
    const encoded = rel.split('/').map(encodeURIComponent).join('/');
    return basePath + '/' + encoded + (anchor ? '#' + encodeURIComponent(anchor) : '');
}


/* ============================================================
   Тема: поиск по id
   ============================================================ */

function getTopicId() {
    const params = new URLSearchParams(window.location.search);
    return params.get('topicId');
}

function findTopic(node, id) {
    if (!node) return null;
    if (node.id === id) return node;
    for (const child of node.children || []) {
        const found = findTopic(child, id);
        if (found) return found;
    }
    return null;
}


/* ============================================================
   Карточка: отрисовка
   ============================================================ */

function updateMeta(card, id) {
    const rating = getRating(id);
    const badge = card.querySelector('.difficulty-badge');
    const time = card.querySelector('.card-time');

    if (rating.difficulty) {
        badge.hidden = false;
        badge.className = 'difficulty-badge difficulty-' + rating.difficulty;
        badge.textContent = '';
    } else {
        badge.hidden = true;
    }

    time.innerHTML = '';

    const prevSource = rating.fsrsCard && rating.fsrsCard.last_review;
    if (prevSource) {
        const prev = document.createElement('span');
        prev.className = 'time-prev';
        prev.textContent = 'пред. повтор: ' + timeAgo(prevSource);
        time.appendChild(prev);
    }

    const nextLabel = nextReviewLabel(rating.fsrsCard);
    if (nextLabel) {
        const next = document.createElement('span');
        next.className = 'time-next';
        next.textContent = nextLabel;
        time.appendChild(next);
    }

    time.hidden = !time.children.length;
}

function renderQuestions(questions, basePath) {
    const root = document.getElementById('questions');
    const template = document.getElementById('card-template');

    if (!questions.length) {
        root.textContent = 'Вопросов нет.';
        return;
    }

    for (const q of questions) {
        const card = template.content.firstElementChild.cloneNode(true);

        card.querySelector('.card-topic').textContent = q.topicId;
        card.querySelector('.card-body').textContent = q.text;

        const answerLink = card.querySelector('.answer-section a');
        answerLink.href = buildAnswerUrl(basePath, q.path);

        card.querySelectorAll('.difficulty-section button').forEach(btn => {
            btn.addEventListener('click', () => {
                applyFsrsRating(q.id, btn.dataset.code);
                updateMeta(card, q.id);
            });
        });

        const select = card.querySelector('.importance-section select');
        select.addEventListener('change', () => {
            if (select.value) setImportance(q.id, select.value);
        });

        const rating = getRating(q.id);
        select.value = rating.importance || '';
        updateMeta(card, q.id);

        root.appendChild(card);
    }
}


/* ============================================================
   Нижнее меню: сортировка и фильтрация
   ============================================================ */

function sortQuestions(questions, mode) {
    const list = questions.slice();

    if (mode === 'fsrs') {
        list.sort((a, b) => {
            const ra = getRating(a.id).fsrsCard;
            const rb = getRating(b.id).fsrsCard;
            const da = ra && ra.due ? new Date(ra.due).getTime() : Infinity;
            const db = rb && rb.due ? new Date(rb.due).getTime() : Infinity;
            return da - db;
        });
        return list;
    }

    if (mode === 'unrated') {
        return list.filter(q => !getRating(q.id).difficulty);
    }

    if (mode === 'random') {
        for (let i = list.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [list[i], list[j]] = [list[j], list[i]];
        }
        return list;
    }

    if (mode === 'hard' || mode === 'good' || mode === 'easy') {
        return list.filter(q => getRating(q.id).difficulty === mode);
    }

    if (mode === 'crit' || mode === 'common' || mode === 'misc') {
        return list.filter(q => getRating(q.id).importance === mode);
    }

    return list;
}

function rerender(mode) {
    const root = document.getElementById('questions');
    root.innerHTML = '';
    const filtered = sortQuestions(allQuestions, mode);
    renderQuestions(filtered, allBasePath);
    updateCounter();
}


/* ============================================================
   Нижнее меню: счётчик текущей карточки
   ============================================================ */

function updateCounter() {
    const cards = Array.from(document.querySelectorAll('#questions .card'));
    const total = cards.length;
    if (!total) {
        document.getElementById('counter').textContent = '0 / 0';
        return;
    }

    const middle = window.innerHeight / 2;
    let currentIndex = 0;
    let bestDist = Infinity;

    cards.forEach((card, i) => {
        const rect = card.getBoundingClientRect();
        const center = rect.top + rect.height / 2;
        const dist = Math.abs(center - middle);
        if (dist < bestDist) {
            bestDist = dist;
            currentIndex = i;
        }
    });

    document.getElementById('counter').textContent =
        (currentIndex + 1) + ' / ' + total;
}


/* ============================================================
   Нижнее меню: порядок отображения
   ============================================================ */

function initOrderSelect() {
    const orderSelect = document.getElementById('order-select');
    const shuffleBtn = document.getElementById('shuffle-btn');

    orderSelect.value = 'fsrs';
    orderSelect.addEventListener('change', () => {
        rerender(orderSelect.value);
    });

    shuffleBtn.addEventListener('click', () => {
        rerender('random');
    });

    return orderSelect;
}


/* ============================================================
   Нижнее меню: сброс прогресса
   ============================================================ */

function initResetButton() {
    document.getElementById('reset-btn').addEventListener('click', () => {
        const ok = confirm('Удалить информацию обо всех повторениях?');
        if (ok) {
            localStorage.removeItem(STORAGE_KEY);
            const orderSelect = document.getElementById('order-select');
            rerender(orderSelect.value);
        }
    });
}


/* ============================================================
   Запуск приложения
   ============================================================ */

function init() {
    const orderSelect = initOrderSelect();
    initResetButton();

    window.addEventListener('scroll', updateCounter);
    window.addEventListener('resize', updateCounter);

    const topicId = getTopicId();

    fetch(DATA_URL)
        .then(r => {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        })
        .then(data => {
            const topic = findTopic(data.topics, topicId);
            document.getElementById('topic-title').textContent =
                topic ? topic.title : 'Тема не найдена';

            allQuestions = (data.questions || []).filter(q =>
                q.topicId.startsWith(topicId)
            );
            allBasePath = data.basePath;

            orderSelect.value = 'fsrs';
            rerender('fsrs');
        })
        .catch(err => {
            document.getElementById('questions').textContent =
                'Не удалось загрузить вопросы: ' + err.message;
        });
}

init();