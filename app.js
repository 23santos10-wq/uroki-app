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
function parseSchedule(text, defaultDay = null) {
  const lessons = [];
  const problems = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  for (const line of lines) {
    const m = line.match(/^([^\s:,-]+)\s*[:\-–—]?\s*(.+)$/);
    if (!m) { problems.push(line); continue; }
    let day = DAY_NAMES[m[1].toLowerCase().replace(/[.:]/g, '')];
    let rest = m[2];
    if (day === undefined) {
      // строки без дня: «Математика, 201, 9:00–9:45» — берём день из выбора
      if (defaultDay == null) { problems.push(line); continue; }
      day = defaultDay;
      rest = line;
    }
    const time = rest.match(/(\d{1,2})[:.](\d{2})\s*[-–—]\s*(\d{1,2})[:.](\d{2})/);
    if (!time) { problems.push(line); continue; }

    const start = Number(time[1]) * 60 + Number(time[2]);
    const end = Number(time[3]) * 60 + Number(time[4]);
    const before = rest.slice(0, time.index).replace(/[,;]\s*$/, '');
    const parts = before.split(',').map((p) => p.trim()).filter(Boolean);
    const rooms = parts.length > 1 ? parseRooms(parts[parts.length - 1]) : [];
    const subject = parts.length > 1 ? parts.slice(0, -1).join(', ') : parts[0] || '';

    lessons.push({ day, subject, rooms, room: rooms[0] || '', choice: 0, start, end });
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
let groupChoice = 0;

function lessonsOfDay(day) {
  return schedule.filter((l) => l.day === day);
}

/* Кабинет. Если у одного урока два кабинета (учителя в разных кабинетах) —
   показываем оба: «301 / 401». Подгруппа действует, когда разные подгруппы
   идут в разные кабинеты и в расписании это отмечено выбором «По-разному». */
function roomText(l) {
  const rooms = l.rooms && l.rooms.length ? l.rooms : (l.room ? [l.room] : []);
  if (!rooms.length) return '';
  if (l.choice === 1 && rooms.length > 1) return rooms[0];
  if (l.choice === 2 && rooms.length > 1) return rooms[1];
  return rooms.join(' / ');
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
      (roomText(current) ? `<span class="meta-room">каб. ${esc(roomText(current))}</span>` : '');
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
      (roomText(upcoming) ? `<span class="meta-room">каб. ${esc(roomText(upcoming))}</span>` : '');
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
        (roomText(first) ? `<span class="meta-room">каб. ${esc(roomText(first))}</span>` : '');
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
        `<span class="l-room">${roomText(l) ? 'каб. ' + esc(roomText(l)) : ''}</span>` +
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
  const chosenDay = Number($('dayIn').value) || null;
  const { lessons, problems } = parseSchedule(text, chosenDay);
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
          `<span class="l-room">${roomText(l) ? 'каб. ' + esc(roomText(l)) : ''}</span>` +
          `<span class="l-time">${hhmm(l.start)} – ${hhmm(l.end)}</span>`;
        block.appendChild(el);
      }
      root.appendChild(block);
    }
    if (!schedule.length) root.innerHTML = '<p class="empty">Пока пусто.</p>';
    $('tabToday').classList.remove('on');
    $('tabWeek').classList.add('on');
  });

  groupChoice = Number(localStorage.getItem('group') ?? 2);
  $('groupIn').value = String(groupChoice);
  $('groupIn').addEventListener('change', () => {
    groupChoice = Number($('groupIn').value);
    localStorage.setItem('group', String(groupChoice));
    tick();
  });

  $('reviewDay').addEventListener('change', () => {
    const value = $('reviewDay').value;
    if (value === '') return;
    const d = Number(value);
    for (const l of pendingLessons) l.day = d;
    $('reviewList').querySelectorAll('[data-lesson-day]').forEach((sel) => {
      sel.value = value;
      sel.classList.remove('miss');
    });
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
    if (globalThis.Tesseract) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => {
      s.remove();
      reject(new Error('нет сети'));
    };
    document.head.appendChild(s);
  });
}

async function recognizeSchedule(worker, file, day, mode) {
  await worker.setParameters({ tessedit_pageseg_mode: mode });
  const { data } = await worker.recognize(file);
  const words = (data.words || []).filter((w) => w.text.trim()).map((w) => ({
    text: w.text, x: w.bbox.x0, y: w.bbox.y0,
    w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0
  }));
  return wordsToSchedule(words, day);
}

function recognitionScore({ lessons }) {
  // Лишний фрагмент текста не должен перевешивать урок с найденным временем или кабинетом.
  return lessons.reduce((score, lesson) => {
    const knownSubject = detectSubject(lesson.subject) !== null;
    return score + Number(knownSubject) + Number(lesson.day !== null) * 2
      + Number(lesson.start !== null) * 2 + lesson.rooms.length;
  }, 0);
}

async function onPhoto(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;

  const dayValue = $('dayIn').value;
  const day = dayValue === '' ? null : Number(dayValue);
  e.target.disabled = true;
  const bar = $('ocrBar');
  const msg = $('ocrMsg');
  $('review').hidden = true;
  pendingLessons = [];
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
    let result;
    try {
      result = await recognizeSchedule(worker, file, day, Tesseract.PSM.SPARSE_TEXT);
      if (!result.lessons.length || result.lessons.some((l) => l.day === null)) {
        msg.textContent = 'Проверяю расположение строк и столбцов…';
        try {
          const alternative = await recognizeSchedule(worker, file, day, Tesseract.PSM.AUTO);
          if (alternative.lessons.length && (!result.lessons.length || recognitionScore(alternative) > recognitionScore(result))) {
            result = alternative;
          }
        } catch (error) {
          if (!result.lessons.length) throw error;
        }
      }
    } finally {
      await worker.terminate();
    }
    showReview(result);
  } catch (err) {
    msg.textContent = 'Не получилось распознать: ' + (err.message === 'нет сети'
      ? 'нужен интернет при первом запуске распознавания. Вставь текст вручную ниже — это работает всегда.'
      : err.message);
  } finally {
    e.target.disabled = false;
    bar.hidden = true;
    $('pickSub').textContent = 'Распознавание работает на телефоне, без сети';
  }
}

function showReview(result) {
  const msg = $('ocrMsg');
  const list = $('reviewList');
  list.innerHTML = '';
  $('reviewDay').value = '';
  pendingLessons = result.lessons;

  if (!result.lessons.length) {
    msg.textContent = result.warnings[0] || 'Не нашёл уроков на картинке. Попробуй вставить текст вручную ниже.';
    return;
  }

  msg.textContent = result.warnings.length ? result.warnings.join(' ') : '';
  $('reviewTitle').textContent = `Нашёл уроков: ${result.lessons.length}. Проверь и поправь:`;

  for (const l of result.lessons) {
    const row = document.createElement('div');
    row.className = 'review-row';

    const daySel = document.createElement('select');
    daySel.dataset.lessonDay = '';
    daySel.setAttribute('aria-label', 'День урока');
    const emptyDay = document.createElement('option');
    emptyDay.value = '';
    emptyDay.textContent = 'Выбери день';
    daySel.appendChild(emptyDay);
    for (const d of [1, 2, 3, 4, 5, 6, 0]) {
      const o = document.createElement('option');
      o.value = d;
      o.textContent = DAYS[d];
      daySel.appendChild(o);
    }
    daySel.value = l.day === null ? '' : String(l.day);
    daySel.classList.toggle('miss', l.day === null);
    daySel.addEventListener('change', () => {
      l.day = daySel.value === '' ? null : Number(daySel.value);
      daySel.classList.toggle('miss', l.day === null);
      $('reviewDay').value = '';
    });

    const subj = document.createElement('input');
    subj.type = 'text';
    subj.value = l.subject || '';
    subj.placeholder = 'Предмет';
    subj.addEventListener('input', () => (l.subject = subj.value));

    const room = document.createElement('input');
    room.type = 'text';
    room.value = (l.rooms && l.rooms.length ? l.rooms : (l.room ? [l.room] : [])).join('/');
    room.placeholder = 'каб. 12/105';
    room.addEventListener('input', () => {
      l.rooms = parseRooms(room.value);
      l.room = l.rooms[0] || '';
    });

    row.append(daySel, subj, room);
    list.appendChild(row);

    if (l.rooms && l.rooms.length > 1) {
      const choiceRow = document.createElement('div');
      choiceRow.className = 'review-row';
      const ch = document.createElement('select');
      for (const [v, txt] of [['0', 'в двух кабинетах'], ['1', `каб. ${l.rooms[0]}`], ['2', `каб. ${l.rooms[1]}`]]) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = txt;
        if (String(l.choice || 0) === v) o.selected = true;
        ch.appendChild(o);
      }
      ch.addEventListener('change', () => (l.choice = Number(ch.value)));
      const label = document.createElement('span');
      label.className = 'hint';
      label.textContent = 'Где у меня этот урок:';
      choiceRow.append(label, ch);
      choiceRow.style.gridTemplateColumns = '1fr 1fr';
      list.appendChild(choiceRow);
    }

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
  const withSubject = pendingLessons.filter((l) => l.subject.trim());
  if (withSubject.some((l) => l.day == null || l.start == null)) {
    $('ocrMsg').textContent = 'Заполни день и время начала для каждого урока с названием.';
    return;
  }
  const lessons = withSubject
    .map((l) => ({
      day: l.day,
      subject: l.subject.trim(),
      rooms: l.rooms || [],
      room: (l.room || '').trim(),
      choice: l.choice || 0,
      start: l.start,
      end: l.end != null ? l.end : l.start + 45
    }))
    .sort((a, b) => a.day - b.day || a.start - b.start);

  if (!lessons.length) {
    $('ocrMsg').textContent = 'Нужен хотя бы один урок с предметом и временем начала.';
    return;
  }
  await store.save(lessons);
  schedule = lessons;
  pendingLessons = [];
  $('review').hidden = true;
  $('ocrMsg').textContent = `Сохранено уроков: ${lessons.length}.`;
  tick();
}
