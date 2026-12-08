/* Уроки — офлайн-приложение расписания.
   Хранение: IndexedDB (если браузер не даёт — в памяти + localStorage). */

const DAYS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const DAY_NAMES = {
  пн: 1, понедельник: 1,
  вт: 2, вторник: 2,
  ср: 3, среда: 3,
  чт: 4, четверг: 4,
  пт: 5, пятница: 5,
  сб: 6, суббота: 6,
  вс: 0, воскресенье: 0
};
const DAY_TITLES = { 1: 'Понедельник', 2: 'Вторник', 3: 'Среда', 4: 'Четверг', 5: 'Пятница', 6: 'Суббота', 0: 'Воскресенье' };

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

// ---------- Разбор текста ----------
/* Формат строки: «Пн: Физика, 105, 9:00–9:45»
   Терпим варианты: Понедельник / пн / ПН, дефис вместо тире, 09:00, пробелы вокруг всего. */
function parseSchedule(text) {
  const lessons = [];
  const problems = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  for (const line of lines) {
    const m = line.match(/^([^\s:,-]+)\s*[:\-–—]?\s*(.+)$/);
    if (!m) { problems.push(line); continue; }
    const day = DAY_NAMES[m[1].toLowerCase().replace(/[.:]/g, '')];
    if (day === undefined) { problems.push(line); continue; }

    const rest = m[2];
    const time = rest.match(/(\d{1,2})[:.](\d{2})\s*[-–—]\s*(\d{1,2})[:.](\d{2})/);
    if (!time) { problems.push(line); continue; }

    const start = Number(time[1]) * 60 + Number(time[2]);
    const end = Number(time[3]) * 60 + Number(time[4]);
    const before = rest.slice(0, time.index).replace(/[,;]\s*$/, '');
    const parts = before.split(',').map((p) => p.trim()).filter(Boolean);
    const room = parts.length > 1 ? parts[parts.length - 1] : '';
    const subject = parts.length > 1 ? parts.slice(0, -1).join(', ') : parts[0] || '';

    lessons.push({ day, subject, room, start, end });
  }

  lessons.sort((a, b) => a.day - b.day || a.start - b.start);
  return { lessons, problems };
}

// ---------- Время ----------
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (mins) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;

function minutesLeft(nowMin, endMin) {
  const d = endMin - nowMin;
  if (d <= 0) return 'закончился';
  const h = Math.floor(d / 60), mm = d % 60;
  return h ? `через ${h} ч ${mm} мин` : `через ${mm} мин`;
}

// ---------- Отрисовка ----------
let schedule = [];
let viewDay = null;

function lessonsOfDay(day) {
  return schedule.filter((l) => l.day === day);
}

function renderNext(now) {
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const today = now.getDay();

  const current = lessonsOfDay(today).find((l) => l.start <= nowMin && nowMin < l.end);
  const upcoming = lessonsOfDay(today).find((l) => l.start > nowMin);

  const rest = $('restCard');
  rest.style.display = 'none';

  if (current) {
    $('nextTitle').textContent = current.subject || 'Без названия';
    $('nextMeta').innerHTML =
      `<span class="meta-time">${hhmm(current.start)} – ${hhmm(current.end)}</span>` +
      (current.room ? `<span class="meta-room">каб. ${esc(current.room)}</span>` : '');
    const c = document.createElement('span');
    c.className = 'countdown';
    c.textContent = `Идёт сейчас · осталось ${minutesLeft(nowMin, current.end).replace('через ', '')}`;
    $('nextMeta').appendChild(c);
    return;
  }

  if (upcoming) {
    $('nextTitle').textContent = upcoming.subject || 'Без названия';
    $('nextMeta').innerHTML =
      `<span class="meta-time">${hhmm(upcoming.start)} – ${hhmm(upcoming.end)}</span>` +
      (upcoming.room ? `<span class="meta-room">каб. ${esc(upcoming.room)}</span>` : '');
    const c = document.createElement('span');
    c.className = 'countdown';
    c.textContent = `Начало ${minutesLeft(nowMin, upcoming.start)}`;
    $('nextMeta').appendChild(c);
    return;
  }

  // Сегодня больше уроков нет — ищем следующий учебный день
  for (let step = 1; step <= 7; step++) {
    const d = (today + step) % 7;
    const list = lessonsOfDay(d);
    if (list.length) {
      const first = list[0];
      $('nextTitle').textContent = first.subject || 'Без названия';
      $('nextMeta').innerHTML =
        `<span class="meta-time">${DAY_TITLES[d]}, ${hhmm(first.start)} – ${hhmm(first.end)}</span>` +
        (first.room ? `<span class="meta-room">каб. ${esc(first.room)}</span>` : '');
      const c = document.createElement('span');
      c.className = 'countdown';
      c.textContent = step === 1 ? 'Завтра' : DAY_TITLES[d];
      $('nextMeta').appendChild(c);
      return;
    }
  }

  $('nextTitle').textContent = 'Уроки на неделю не указаны';
  $('nextMeta').innerHTML = '<span>Добавь расписание ниже.</span>';
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderDays(now) {
  const today = now.getDay();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const show = viewDay !== null ? [viewDay] : [today, (today + 1) % 7, (today + 2) % 7, (today + 3) % 7, (today + 4) % 7, (today + 5) % 7, (today + 6) % 7];
  const root = $('days');
  root.innerHTML = '';

  if (!schedule.length) {
    root.innerHTML = '<p class="empty">Пока пусто. Открой «Загрузить расписание» и вставь текст из чата.</p>';
    return;
  }

  for (const d of show) {
    const list = lessonsOfDay(d);
    if (!list.length) continue;
    const block = document.createElement('div');
    block.className = 'day-block';
    const small = d === today ? '<small>сегодня</small>' : '';
    block.innerHTML = `<h2 class="day-name">${DAY_TITLES[d]} ${small}</h2>`;
    for (const l of list) {
      const isPast = d === today && l.end <= nowMin;
      const isNow = d === today && l.start <= nowMin && nowMin < l.end;
      const el = document.createElement('div');
      el.className = 'lesson' + (isPast ? ' past' : '') + (isNow ? ' now' : '');
      el.innerHTML =
        `<span class="l-title">${esc(l.subject || 'Без названия')}</span>` +
        `<span class="l-room">${l.room ? 'каб. ' + esc(l.room) : ''}</span>` +
        `<span class="l-time">${hhmm(l.start)} – ${hhmm(l.end)}</span>`;
      block.appendChild(el);
    }
    root.appendChild(block);
  }
}

function tick() {
  const now = new Date();
  $('clock').textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  $('today').textContent = DAY_TITLES[now.getDay()] + ', ' + now.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  renderNext(now);
  renderDays(now);
}

// ---------- Импорт ----------
async function importText() {
  const text = $('textIn').value;
  const { lessons, problems } = parseSchedule(text);
  if (!lessons.length) {
    $('msg').textContent = 'Не нашёл ни одного урока. Проверь формат: «Пн: Физика, 105, 9:00–9:45».';
    return;
  }
  schedule = lessons;
  await store.save(schedule);
  $('msg').textContent = `Сохранено уроков: ${lessons.length}.` +
    (problems.length ? ` Не разобрано строк: ${problems.length} — ${problems.slice(0, 2).join(' | ')}` : ' Все строки разобраны.');
  $('textIn').value = '';
  viewDay = null;
  $('tabWeek').textContent = 'Неделя';
  tick();
}

// ---------- Старт ----------
document.addEventListener('DOMContentLoaded', async () => {
  schedule = await store.load();
  tick();
  setInterval(tick, 15000);

  $('btnImport').addEventListener('click', importText);
  $('photoIn').addEventListener('change', onPhoto);
  $('btnClear').addEventListener('click', async () => {
    if (!confirm('Стереть всё расписание?')) return;
    schedule = [];
    await store.save(schedule);
    $('msg').textContent = 'Расписание стёрто.';
    tick();
  });

  $('tabToday').addEventListener('click', () => {
    viewDay = null;
    $('tabToday').classList.add('on');
    $('tabWeek').classList.remove('on');
    $('tabWeek').textContent = 'Неделя';
    tick();
  });
  $('tabWeek').addEventListener('click', () => {
    viewDay = 0; // 0 — показываем все дни, т.е. по сути неделя
    const order = [1, 2, 3, 4, 5, 6, 0];
    const root = $('days');
    root.innerHTML = '';
    const now = new Date();
    for (const d of order) {
      const list = lessonsOfDay(d);
      if (!list.length) continue;
      const block = document.createElement('div');
      block.className = 'day-block';
      block.innerHTML = `<h2 class="day-name">${DAY_TITLES[d]}</h2>`;
      for (const l of list) {
        const el = document.createElement('div');
        el.className = 'lesson';
        el.innerHTML =
          `<span class="l-title">${esc(l.subject || 'Без названия')}</span>` +
          `<span class="l-room">${l.room ? 'каб. ' + esc(l.room) : ''}</span>` +
          `<span class="l-time">${hhmm(l.start)} – ${hhmm(l.end)}</span>`;
        block.appendChild(el);
      }
      root.appendChild(block);
    }
    if (!schedule.length) root.innerHTML = '<p class="empty">Пока пусто.</p>';
    $('tabToday').classList.remove('on');
    $('tabWeek').classList.add('on');
  });

  $('btnSaveReview').addEventListener('click', saveReview);
  $('btnCancelReview').addEventListener('click', () => {
    $('review').hidden = true;
    pendingLessons = [];
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
});

// ---------- Распознавание картинки ----------
/* Tesseract.js подключается с CDN при первом распознавании и потом
   кэшируется service worker-ом — дальше работает без сети.
   Если картинку не удалось прочитать, всегда можно вставить текст вручную. */
const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
let pendingLessons = [];

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if ([...document.scripts].some((s) => s.src === src)) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('нет сети'));
    document.head.appendChild(s);
  });
}

async function onPhoto(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;

  const bar = $('ocrBar');
  const msg = $('ocrMsg');
  $('review').hidden = true;
  bar.hidden = false;
  bar.value = 0;
  msg.textContent = 'Готовлю распознавание…';
  $('pickSub').textContent = 'Можно пользоваться телефоном — это займёт до минуты';

  try {
    await loadScript(TESSERACT_URL);
    msg.textContent = 'Читаю картинку…';
    const worker = await Tesseract.createWorker('rus+eng', 1, {
      logger: (m) => {
        if (m.status === 'recognizing text') bar.value = Math.round(m.progress * 100);
      }
    });
    const { data } = await worker.recognize(file);
    await worker.terminate();

    const words = (data.words || []).map((w) => ({
      text: w.text, x: w.bbox.x0, y: w.bbox.y0,
      w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0
    }));
    showReview(wordsToSchedule(words));
  } catch (err) {
    msg.textContent = 'Не получилось распознать: ' + (err.message === 'нет сети'
      ? 'нужен интернет при первом запуске распознавания. Вставь текст вручную ниже — это работает всегда.'
      : err.message);
  } finally {
    bar.hidden = true;
    $('pickSub').textContent = 'Распознавание работает на телефоне, без сети';
  }
}

function showReview(result) {
  const msg = $('ocrMsg');
  const list = $('reviewList');
  list.innerHTML = '';
  pendingLessons = result.lessons;

  if (!result.lessons.length) {
    msg.textContent = (result.warnings[0] || 'Не нашёл уроков на картинке.') + ' Попробуй вставить текст вручную ниже.';
    return;
  }

  msg.textContent = result.warnings.length ? result.warnings.join(' ') : '';
  $('reviewTitle').textContent = `Нашёл уроков: ${result.lessons.length}. Проверь и поправь:`;

  for (const l of result.lessons) {
    const row = document.createElement('div');
    row.className = 'review-row';

    const daySel = document.createElement('select');
    for (const d of [1, 2, 3, 4, 5, 6, 0]) {
      const o = document.createElement('option');
      o.value = d;
      o.textContent = DAYS[d];
      if (d === l.day) o.selected = true;
      daySel.appendChild(o);
    }
    daySel.addEventListener('change', () => (l.day = Number(daySel.value)));

    const subj = document.createElement('input');
    subj.type = 'text';
    subj.value = l.subject || '';
    subj.placeholder = 'Предмет';
    subj.addEventListener('input', () => (l.subject = subj.value));

    const room = document.createElement('input');
    room.type = 'text';
    room.value = l.room || '';
    room.placeholder = 'каб.';
    room.addEventListener('input', () => (l.room = room.value));

    row.append(daySel, subj, room);
    list.appendChild(row);

    const timeRow = document.createElement('div');
    timeRow.className = 'review-row';
    const t1 = document.createElement('input');
    t1.type = 'time';
    t1.value = l.start != null ? hhmm(l.start) : '';
    if (l.start == null) t1.classList.add('miss');
    t1.addEventListener('input', () => (l.start = t1.value ? parseHM(t1.value) : null));
    const t2 = document.createElement('input');
    t2.type = 'time';
    t2.value = l.end != null ? hhmm(l.end) : '';
    if (l.end == null) t2.classList.add('miss');
    t2.addEventListener('input', () => (l.end = t2.value ? parseHM(t2.value) : null));
    const t3 = document.createElement('span');
    t3.className = 'hint';
    t3.textContent = 'начало / конец';
    timeRow.append(t1, t2, t3);
    list.appendChild(timeRow);
  }
  $('review').hidden = false;
}

function parseHM(s) {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
}

async function saveReview() {
  const lessons = pendingLessons
    .filter((l) => l.subject && l.start != null)
    .map((l) => ({
      day: l.day,
      subject: l.subject.trim(),
      room: (l.room || '').trim(),
      start: l.start,
      end: l.end != null ? l.end : l.start + 45
    }))
    .sort((a, b) => a.day - b.day || a.start - b.start);

  if (!lessons.length) {
    $('ocrMsg').textContent = 'Нужен хотя бы один урок с предметом и временем начала.';
    return;
  }
  schedule = lessons;
  await store.save(schedule);
  pendingLessons = [];
  $('review').hidden = true;
  $('ocrMsg').textContent = `Сохранено уроков: ${lessons.length}.`;
  tick();
}
