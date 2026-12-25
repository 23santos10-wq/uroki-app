/* Уроки — офлайн-приложение расписания.
   Хранение: IndexedDB (если браузер не даёт — в памяти + localStorage). */

const $ = (id) => document.getElementById(id);

// ---------- Хранилище ----------
const store = {
  async load() {
    if ('indexedDB' in window) {
      try {
        const rows = await dbGet('schedule');
        if (rows) return rows;
      } catch (e) { /* падаем на localStorage */ }
    }
    try {
      const raw = localStorage.getItem('schedule');
      return raw ? JSON.parse(raw) : [];
    } catch (e) { return []; }
  },
  async save(rows) {
    try { localStorage.setItem('schedule', JSON.stringify(rows)); } catch (e) {}
    if ('indexedDB' in window) {
      try { await dbPut('schedule', rows); } catch (e) {}
    }
  }
};

function dbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('uroki', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function dbGet(key) {
  const db = await dbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readonly');
    const r = tx.objectStore('kv').get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function dbPut(key, value) {
  const db = await dbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (mins) => pad(Math.floor(mins / 60)) + ':' + pad(mins % 60);
let schedule = [];
let pendingLessons = [];

function parseSchedule(text) {
  const lessons = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim().replace(/^\d{1,2}\s*[.)]\s+/, '');
    if (!line || isScheduleHeader(line)) continue;
    const label = line.match(/^([^\s:]+):\s+/);
    if (label && isScheduleHeader(label[1])) line = line.slice(label[0].length);

    // Формат «Предмет, кабинет, 9:00–9:45». Кабинет и время необязательны.
    const timeLabel = line.match(/(?:^|[\s,;])(\d{1,2}[:.]\d{2}(?:\s*[-–—−]\s*\d{1,2}[:.]\d{2})?)$/);
    const time = timeLabel ? parseTime(timeLabel[1]) : null;
    if (time) line = line.slice(0, timeLabel.index).replace(/[,;]\s*$/, '').trim();

    const parts = line.split(/\s*[,;]\s*/);
    const last = parts.at(-1);
    const rooms = parts.length > 1 && isRoomToken(last) ? parseRooms(parts.pop()) : [];
    const subject = parts.join(', ').trim();
    if (!/\p{L}/u.test(subject) || isRoomToken(subject)) continue;
    lessons.push({ subject, rooms, choice: 0, start: time?.start ?? null, end: time?.end ?? null });
  }
  return lessons;
}

function formatTime({ start, end }) {
  if (start == null) return end == null ? '' : 'до ' + hhmm(end);
  return end == null ? hhmm(start) : hhmm(start) + ' – ' + hhmm(end);
}

function lessonRooms(lesson) {
  return lesson.rooms?.length ? lesson.rooms : (lesson.room ? [lesson.room] : []);
}

function renderSchedule() {
  const root = $('lessons');
  root.replaceChildren();
  if (!schedule.length) {
    $('emptySchedule').hidden = false;
    return;
  }
  $('emptySchedule').hidden = true;

  for (const lesson of schedule) {
    const row = document.createElement('li');
    row.className = 'lesson';
    const title = document.createElement('span');
    title.className = 'l-title';
    title.textContent = lesson.subject;
    row.appendChild(title);

    const rooms = lessonRooms(lesson);
    const chosen = lesson.choice > 0 && rooms.length > 1 ? rooms[lesson.choice - 1] : '';
    if (rooms.length) {
      const room = document.createElement('span');
      room.className = 'l-room';
      room.textContent = 'каб. ' + (chosen || rooms.join(' / '));
      row.appendChild(room);
    }
    const label = formatTime(lesson);
    if (label) {
      const time = document.createElement('span');
      time.className = 'l-time';
      time.textContent = label;
      row.appendChild(time);
    }
    root.appendChild(row);
  }
}

async function replaceSchedule(lessons) {
  await store.save(lessons);
  schedule = lessons;
  renderSchedule();
}

async function importText() {
  const lessons = parseSchedule($('textIn').value);
  if (!lessons.length) {
    $('msg').textContent = 'Не нашёл уроков. Введи по одному предмету в строке.';
    return;
  }
  await replaceSchedule(lessons);
  $('msg').textContent = 'Сохранено уроков: ' + lessons.length + '.';
  $('textIn').value = '';
}

document.addEventListener('DOMContentLoaded', async () => {
  const saved = await store.load();
  schedule = Array.isArray(saved) ? saved.filter((lesson) => lesson?.subject?.trim()) : [];
  renderSchedule();

  $('btnImport').addEventListener('click', importText);
  $('photoIn').addEventListener('change', onPhoto);
  $('btnClear').addEventListener('click', async () => {
    if (!confirm('Стереть всё расписание?')) return;
    await replaceSchedule([]);
    $('msg').textContent = 'Расписание стёрто.';
  });
  $('btnSaveReview').addEventListener('click', saveReview);
  $('btnCancelReview').addEventListener('click', () => {
    $('review').hidden = true;
    $('ocrMsg').textContent = '';
    pendingLessons = [];
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
});

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';

function loadRecognizer() {
  return new Promise((resolve, reject) => {
    if (globalThis.Tesseract) return resolve();
    const script = document.createElement('script');
    script.src = TESSERACT_URL;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('нет сети'));
    };
    document.head.appendChild(script);
  });
}

async function recognizeSchedule(worker, file, mode) {
  await worker.setParameters({ tessedit_pageseg_mode: mode });
  const { data } = await worker.recognize(file);
  const words = (data.words || []).filter((w) => w.text.trim()).map((w) => ({
    text: w.text, x: w.bbox.x0, y: w.bbox.y0,
    w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0
  }));
  return wordsToSchedule(words);
}

async function onPhoto(event) {
  const input = event.target;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  const bar = $('ocrBar');
  const msg = $('ocrMsg');
  input.disabled = true;
  $('review').hidden = true;
  pendingLessons = [];
  bar.hidden = false;
  bar.value = 0;
  msg.textContent = 'Готовлю распознавание…';

  try {
    await loadRecognizer();
    msg.textContent = 'Читаю картинку…';
    const worker = await Tesseract.createWorker('rus+eng', 1, {
      logger: (m) => {
        if (m.status === 'recognizing text') bar.value = Math.round(m.progress * 100);
      }
    });
    let result;
    try {
      result = await recognizeSchedule(worker, file, Tesseract.PSM.SPARSE_TEXT);
      if (!result.lessons.some((l) => detectSubject(l.subject))) {
        try {
          const alternative = await recognizeSchedule(worker, file, Tesseract.PSM.AUTO);
          if (!result.lessons.length || alternative.lessons.some((l) => detectSubject(l.subject))) result = alternative;
        } catch (error) {
          if (!result.lessons.length) throw error;
        }
      }
    } finally {
      await worker.terminate();
    }
    showReview(result);
  } catch (error) {
    msg.textContent = error.message === 'нет сети'
      ? 'Первое распознавание требует интернета. Расписание также можно вставить текстом.'
      : 'Не получилось распознать картинку. ' + error.message;
  } finally {
    input.disabled = false;
    bar.hidden = true;
  }
}

function showReview({ lessons, warnings }) {
  const list = $('reviewList');
  list.replaceChildren();
  pendingLessons = lessons;
  $('ocrMsg').textContent = warnings.join(' ');
  $('reviewTitle').textContent = 'Найдено уроков: ' + lessons.length + '.';
  $('review').hidden = !lessons.length;

  lessons.forEach((lesson, index) => {
    const item = document.createElement('li');
    item.className = 'review-item';
    const row = document.createElement('div');
    row.className = 'review-row';
    const number = document.createElement('span');
    number.className = 'review-number';
    number.textContent = (index + 1) + '.';

    const subject = document.createElement('input');
    subject.value = lesson.subject;
    subject.placeholder = 'Предмет';
    subject.setAttribute('aria-label', 'Предмет');
    subject.addEventListener('input', () => { lesson.subject = subject.value; });

    const room = document.createElement('input');
    room.value = lesson.rooms.join('/');
    room.placeholder = 'Кабинет';
    room.setAttribute('aria-label', 'Кабинет');
    room.addEventListener('input', () => {
      lesson.rooms = parseRooms(room.value);
      if (lesson.choice > lesson.rooms.length) lesson.choice = 0;
      updateRoomOptions();
    });
    row.append(number, subject, room);
    item.appendChild(row);

    const roomLabel = document.createElement('label');
    roomLabel.className = 'review-choice';
    roomLabel.textContent = 'Мой кабинет';
    const choice = document.createElement('select');
    choice.addEventListener('change', () => { lesson.choice = Number(choice.value); });
    roomLabel.appendChild(choice);
    item.appendChild(roomLabel);

    function updateRoomOptions() {
      roomLabel.hidden = lesson.rooms.length < 2;
      if (roomLabel.hidden) lesson.choice = 0;
      choice.replaceChildren(new Option('Все', '0'), ...lesson.rooms.map((r, i) => new Option(r, String(i + 1))));
      choice.value = String(lesson.choice || 0);
    }
    updateRoomOptions();

    const times = document.createElement('div');
    times.className = 'review-times';
    for (const [field, label] of [['start', 'Начало'], ['end', 'Конец']]) {
      const wrapper = document.createElement('label');
      wrapper.textContent = label;
      const input = document.createElement('input');
      input.type = 'time';
      input.value = lesson[field] == null ? '' : hhmm(lesson[field]);
      input.addEventListener('input', () => {
        const [h, m] = input.value.split(':').map(Number);
        lesson[field] = input.value ? h * 60 + m : null;
      });
      wrapper.appendChild(input);
      times.appendChild(wrapper);
    }
    item.appendChild(times);
    list.appendChild(item);
  });
}

async function saveReview() {
  const lessons = pendingLessons.filter((l) => l.subject.trim()).map((l) => ({
    subject: l.subject.trim(), rooms: l.rooms, choice: l.choice || 0, start: l.start, end: l.end
  }));
  if (!lessons.length) {
    $('ocrMsg').textContent = 'Введи название хотя бы одного урока.';
    return;
  }
  if (lessons.some((l) => l.start != null && l.end != null && l.end <= l.start)) {
    $('ocrMsg').textContent = 'Время конца должно быть позже начала.';
    return;
  }
  await replaceSchedule(lessons);
  pendingLessons = [];
  $('review').hidden = true;
  $('ocrMsg').textContent = 'Сохранено уроков: ' + lessons.length + '.';
}
