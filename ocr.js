/* Распознавание расписания с картинки-сетки.
   Слова приходят список��м с координатами. Мы раскладываем их по три:
   строка-шапка с днями, «предмет + кабинет» по парам строк, время
   по строкам расписания уроков.

   Файл не знает про OCR (Tesseract или что-то ещё) — ему нужен только
   список слов вида { text, x, y, w, h }. */

const DAY_KEYS = [
  [[/(п|пт|по)н/, ], 1, 'Пн'],
  [[/(в|вт|вто)т?/, ], 2, 'Вт'],
  [[/(с|ср|сре)р/, /\(ср/, /сред/], 3, 'Ср'],
  [[/(ч|чт|чет)/, /четв/], 4, 'Чт'],
  [[/(п|пт|пят)/, /пятн/], 5, 'Пт'],
  [[/(с|сб|суб)/, /субб/], 6, 'Сб'],
];

/** Нормализуем слово: ё→е, убираем точки/запятые, латинские буквы, похожие на кириллицу. */
function normWord(s) {
  return String(s)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[.,:;'"«»()\-–—]/g, '')
    .replace(/[a@]/g, 'а')
    .replace(/[cс]/g, 'с')
    .replace(/o/g, 'о')
    .replace(/[eе]/g, 'е')
    .replace(/y/g, 'у')
    .replace(/x/g, 'х')
    .replace(/p/g, 'р')
    .replace(/h/g, 'н')
    .replace(/k/g, 'к')
    .replace(/m/g, 'м')
    .replace(/t/g, 'т')
    .replace(/b/g, 'ь')
    .replace(/u/g, 'и')
    .replace(/\s+/g, '');
}

/** Ищем день: только целое слово «пн», «понедельник», «ср» и т.п.
 *  «8а», «Англ», «История» днём не считаются. */
const DAY_EXACT = {
  'пн': 1, 'пон': 1, 'понедельник': 1,
  'вт': 2, 'вторник': 2,
  'ср': 3, 'среда': 3,
  'чт': 4, 'четверг': 4,
  'пт': 5, 'пятница': 5,
  'сб': 6, 'суббота': 6,
  'вс': 0, 'воскресенье': 0,
};
const DAY_SHORT = { 0: 'Вс', 1: 'Пн', 2: 'Вт', 3: 'Ср', 4: 'Чт', 5: 'Пт', 6: 'Сб' };

function detectDay(text) {
  const n = normWord(text);
  const day = DAY_EXACT[n];
  return day === undefined ? null : { day, short: DAY_SHORT[day] };
}

const SUBJECT_HINTS = {
  'физик': 'Физика', 'физ': 'Физика', 'мат': 'Математика', 'алг': 'Алгебра', 'геом': 'Геометрия',
  'рус': 'Русский язык', 'лит': 'Литература', 'англ': 'Английский', 'нем': 'Немецкий',
  'фран': 'Французский', 'истор': 'История', 'ист': 'История', 'общ': 'Обществознание',
  'биол': 'Биология', 'геогр': 'География', 'гео': 'География', 'хим': 'Химия', 'инф': 'Информатика',
  'физк': 'Физкультура', 'физра': 'Физкультура', 'техн': 'Технология', 'обж': 'ОБЖ',
  'муз': 'Музыка', 'изо': 'ИЗО', 'астрон': 'Астрономия',
  'разговор': 'Разговоры о важном', 'черчен': 'Черчение', 'родн': 'Родной язык',
};

/** Угадываем предмет по началу слова. Возвращает «нормализованное» имя или null. */
function detectSubject(text) {
  const n = normWord(text).replace(/[^а-я]/g, '');
  if (n.length < 2) return null;
  let best = null;
  for (const [key, name] of Object.entries(SUBJECT_HINTS)) {
    if (n.startsWith(key) && (!best || key.length > best.len)) best = { name, len: key.length };
  }
  return best ? best.name : null;
}

/* Слова, которые в выгрузке — служебные, а не предмет и не кабинет. */
const NOISE_WORDS = /^(весь|класс|класса|каб\.?|к\.|учитель|teacher|подгр\.?|подгруппа)$/i;

/* «Баранов Е.Н.:1», «Котович С.Е.:2» — учитель с номером подгруппы. */
const TEACHER_TOKEN = /^[А-ЯЁ][а-яё]+\s*[А-ЯЁ]\.\s*[А-ЯЁ]?\.[:：]?\d?$/;

function isTeacherToken(text) {
  return TEACHER_TOKEN.test(String(text).trim()) || /^[А-ЯЁ][а-яё]+[:：]\d$/.test(String(text).trim());
}

/** Строка вида «Информ» без кабинета — это часть предмета. */
function looksLikeSubjectStart(text) {
  return /^[А-ЯЁа-яё]/.test(String(text).trim()) && !NOISE_WORDS.test(String(text).trim());
}

/** Кабинеты из строки: «105», «12/105», «12 и 105», «12, 105», «каб. 12, 105». */
function parseRooms(text) {
  const t = String(text).replace(/^каб\.?\s*/i, '');
  const parts = t.split(/[\/\\,;иИ+&]|\s+/).map((x) => x.trim()).filter(Boolean);
  const rooms = [];
  for (const part of parts) {
    const m = part.match(/^(\d{1,4})([а-яa-z]?)$/i);
    if (m) rooms.push(m[1] + m[2].toLowerCase());
  }
  return rooms;
}

function isRoomToken(text) {
  return /^(каб\.?\s*)?\d{1,4}[а-яa-z]?(\s*[\/\\,;иИ+&]\s*\d{1,4}[а-яa-z]?)*$/i.test(String(text).trim());
}

/** Строка расписания вида «9:00–9:45» / «9.00-9.45» / «09:00». */
function parseTime(text) {
  const m = String(text).match(/(\d{1,2})[:.](\d{2})\s*[-–—]?\s*(\d{1,2})?[:.]?(\d{2})?/);
  if (!m) return null;
  const start = Number(m[1]) * 60 + Number(m[2]);
  if (start > 24 * 60) return null;
  const end = m[3] ? Number(m[3]) * 60 + Number(m[4]) : start + 45;
  return { start, end };
}

/** Группируем слова в строки по вертикали. */
function groupLines(words, yTol = 14) {
  const ws = [...words].sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2));
  const lines = [];
  for (const w of ws) {
    const cy = w.y + w.h / 2;
    let target = null;
    let best = Infinity;
    for (const ln of lines) {
      const d = Math.abs(ln.cy - cy);
      if (d <= yTol && d < best) { best = d; target = ln; }
    }
    if (target) {
      target.ws.push(w);
      target.cy = target.ws.reduce((s, x) => s + x.y + x.h / 2, 0) / target.ws.length;
    } else {
      lines.push({ cy, ws: [w] });
    }
  }
  return lines.sort((a, b) => a.cy - b.cy);
}

/**
 * Главная функция: из списка слов строит расписание.
 * @param words [{text,x,y,w,h}]
 * @returns { lessons: [{day, subject, room, start, end, raw}], rows: [[cell...]], warnings: [] }
 */
function wordsToSchedule(words, defaultDay = null) {
  const warnings = [];
  const lines = groupLines(words);

  // --- Шапка с днями: линия, где больше всего слов с днями ---
  let header = null;
  for (const ln of lines) {
    const hits = ln.ws.filter((w) => detectDay(w.text));
    if (!header || hits.length > header.hits) header = { line: ln, hits };
  }

  if (!header || header.hits.length < 2) {
    // Шапки с днями нет — часто расписание приходит без дня.
    // Если день задан (выбор в интерфейсе), все уроки пишем на него.
    if (defaultDay != null) return singleDayList(words, defaultDay, warnings);
    return fromColumns(words, warnings);
  }

  // Столбцы по дням: берём центр каждого слова-дня из шапки
  const dayCols = header.hits
    .map((w) => ({ day: detectDay(w.text).day, short: detectDay(w.text).short, x: w.x + w.w / 2 }))
    .sort((a, b) => a.x - b.x);
  const dayByCol = (x) => {
    let best = null, bestD = Infinity;
    for (const c of dayCols) {
      const d = Math.abs(c.x - x);
      if (d < bestD) { bestD = d; best = c; }
    }
    // допускаем, что слово стоит в соседнем столбце только если далеко от границ
    const halfGap = dayCols.length > 1 ? Math.min(...dayCols.slice(1).map((c, i) => c.x - dayCols[i].x)) / 2 : 200;
    return bestD <= halfGap * 1.1 ? best : null;
  };

  // Все слова ниже шапки, кроме самих дней-дублей
  const body = words.filter((w) => w.y > header.line.cy + 4 && !detectDay(w.text));

  // Группируем в строки; строка = набор ячеек по дням
  const bodyLines = groupLines(body);

  // Строки сетки: каждая строка — { cells: Map(day -> [words]), times: [...] }
  const rows = [];
  for (const ln of bodyLines) {
    const cells = new Map();
    const times = ln.ws.map((w) => parseTime(w.text)).filter(Boolean);
    for (const w of ln.ws) {
      if (parseTime(w.text)) continue;
      const col = dayByCol(w.x + w.w / 2);
      if (!col) continue;
      if (!cells.has(col.day)) cells.set(col.day, []);
      cells.get(col.day).push(w);
    }
    if (!cells.size) continue;
    rows.push({ cells, times, cy: ln.cy });
  }

  // Склейка ячеек: если в ячейке нет кабинета (цифры), а в следующей строке
  // того же дня есть — это продолжение того же урока (время в левой колонке).
  // Кабинеты могут стоять строкой ниже (индекс «Физика₄₀₄» на картинке).
  const dayOrder = dayCols.map((d) => d.day);
  const merged = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const cells = new Map();
    for (const [day, ws] of r.cells) cells.set(day, [...ws]);
    const times = r.times.slice();
    const next = rows[i + 1];
    if (next) {
      for (const day of dayOrder) {
        const cur = cells.get(day);
        if (!cur) continue;
        const hasRoom = cur.some((w) => isRoomToken(w.text) || /^\d{1,4}[а-яa-z]?$/i.test(w.text));
        const nx = next.cells.get(day);
        const nxHasRoom = nx && nx.some((w) => isRoomToken(w.text) || /^\d{1,4}[а-яa-z]?$/i.test(w.text));
        if (!hasRoom && nxHasRoom) {
          cells.set(day, [...cur, ...nx]);
          next.cells.delete(day);
          if (next.times.length && !times.length) times.push(...next.times);
        }
      }
    }
    merged.push({ cells, times });
  }

  const lessons = [];
  for (const r of merged) {
    for (const [day, wordsInCell] of r.cells) {
      const parsed = parseLessonLine(wordsInCell);
      if (!parsed || !parsed.subject) continue;
      const t = r.times.length ? r.times[0] : null;
      lessons.push({
        day,
        subject: parsed.subject,
        rooms: parsed.rooms,
        room: parsed.rooms[0] || '',
        start: t ? t.start : null,
        end: t ? t.end : null,
        raw: wordsInCell.map((w) => w.text).join(' '),
        fromGrid: true
      });
    }
  }

  lessons.sort((a, b) => a.day - b.day || (a.start ?? 9999) - (b.start ?? 9999));
  if (!lessons.length) warnings.push('В сетке не нашлось уроков — проверь, что видны дни и кабинеты.');
  if (lessons.length && lessons.some((l) => l.start === null)) {
    warnings.push('У части уроков не нашлось времени — допиши его вручную на экране проверки.');
  }
  return { lessons, warnings };
}

/** Расписание без шапки: все строки пишем на один день.
 *  Поддерживает и «предмет + кабинет в одной строке», и «предмет», «кабинет» в соседних строках. */
/** Разбирает одну строку урока (все слова строки, уже без времени).
 *  Понимает:
 *   «Физика 404» — предмет + кабинет (индекс рядом с названием);
 *   «Информ Баранов Е.Н.:1 Кумшанко Е.:2 / 301 401» — предмет, учителя подгрупп, кабинеты;
 *   «Англ Котович С.Е.:2 207 Весь класс» — предмет, учитель, кабинет.
 *  Возвращает { subject, rooms, teachers } или null. */
function parseLessonLine(wordsInLine) {
  const ws = [...wordsInLine].sort((a, b) => a.x - b.x);
  const teachers = [];
  const rooms = [];
  const subjectParts = [];
  const looseNumbers = [];

  let teacherMode = false; // после первого учителя «Фамилия И.О.» идут его/чужие токены
  for (const w of ws) {
    const t = String(w.text).trim();
    if (!t || NOISE_WORDS.test(t)) continue;
    if (t === '/' || t === '|' || t === '\\') continue;

    if (isTeacherToken(t)) {
      teacherMode = true;
      teachers.push(t.replace(/[:：]\d$/, '').trim());
      continue;
    }
    if (teacherMode && /^[А-ЯЁ][а-яё]+$/.test(t)) {
      // вторая фамилия без инициалов: «Кумшанко»
      teachers.push(t);
      continue;
    }

    // «Баранов Е.Н.:1» может прийти разбитым: «Баранов», «Е.Н.:1»
    if (/^[А-ЯЁ]\.\s*[А-ЯЁ]?\.?:?\d?$/.test(t) && subjectParts.length) {
      const prev = subjectParts.pop();
      teachers.push(prev.replace(/[:：]\d$/, '') + ' ' + t.replace(/[:：]\d$/, '').trim());
      continue;
    }

    if (isRoomToken(t)) { rooms.push(...parseRooms(t)); continue; }

    // Отдельные числа — «301» из «/ 301 401» или индекс кабинета под предметом
    if (/^\d{1,4}[а-яa-z]?$/i.test(t)) { looseNumbers.push(t); continue; }

    subjectParts.push(t);
  }

  // Числа в конце строки — это кабинеты, если уже есть учителя или разделитель
  if (looseNumbers.length) rooms.push(...looseNumbers);

  let subjectText = subjectParts.join(' ').replace(/\s+/g, ' ').trim();
  const subject = detectSubject(subjectText) || subjectText;

  const onlyRooms = !subjectText && rooms.length > 0;
  if (!subject && !rooms.length) return null;
  return { subject, rooms, teachers, onlyRooms };
}

/** Расписание без шапки-дней (как школьная выгрузка «8а»): все уроки — на один день.
 *  Работает в двух вариантах:
 *   — время и предмет в одной строке (картинка с колонкой «Время»);
 *   — время отдельными строками/колонкой, кабинет может стоять строкой ниже. */
function singleDayList(words, day, warnings) {
  const lines = groupLines(words);

  // Строки со временем — опорные точки
  const timeLines = [];
  for (const ln of lines) {
    const t = ln.ws.map((w) => parseTime(w.text)).find(Boolean);
    if (t) timeLines.push({ cy: ln.cy, start: t.start, end: t.end });
  }

  const hasInlineTime = lines.some((ln) =>
    ln.ws.some((w) => parseTime(w.text)) && ln.ws.some((w) => !parseTime(w.text))
  );

  const lessons = [];
  let pending = null; // строка-предмет, ждущая кабинет

  const attachTime = (cy) => {
    let best = null, bestD = Infinity;
    for (const t of timeLines) {
      const d = Math.abs(t.cy - cy);
      if (d < bestD) { bestD = d; best = t; }
    }
    return bestD <= 90 ? best : null;
  };

  for (const ln of lines) {
    const ws = ln.ws.filter((w) => !parseTime(w.text));
    if (!ws.length) continue;

    const parsed = parseLessonLine(ws);
    if (!parsed) continue;

    const onlyRooms = parsed.onlyRooms;
    if (onlyRooms) {
      if (pending) {
        pending.rooms = parsed.rooms;
        pending.teachers = parsed.teachers.length ? parsed.teachers : pending.teachers;
        const t = attachTime(pending.cy);
        lessons.push(makeLesson(day, pending.subject, pending.rooms, pending.cy, t));
        pending = null;
      } else if (lessons.length) {
        // кабинет пришёл строкой позже, а предмет уже сохранён без кабинета
        const last = lessons[lessons.length - 1];
        if (!last.rooms.length) {
          last.rooms = parsed.rooms;
          last.room = parsed.rooms[0] || '';
        }
      }
      continue;
    }

    // Всё, что не похоже на предмет, пропускаем
    if (!parsed.subject && !parsed.rooms.length) continue;

    if (!parsed.rooms.length && !hasInlineTime) {
      // предмет без кабинета — возможно, кабинет в следующей строке
      pending = parsed;
      pending.cy = ln.cy;
      continue;
    }

    const t = attachTime(ln.cy);
    lessons.push(makeLesson(day, parsed.subject, parsed.rooms, ln.cy, t));
    pending = null;
  }

  if (pending) {
    const t = attachTime(pending.cy);
    lessons.push(makeLesson(day, pending.subject, pending.rooms || [], pending.cy, t));
  }

  if (lessons.length && lessons.every((l) => l.start == null)) {
    warnings.push('На картинке не нашлось времени — впиши его на экране проверки.');
  }
  if (!lessons.length) warnings.push('Не нашёл уроков — проверь картинку или вставь текст.');
  return { lessons, warnings };
}

function makeLesson(day, subject, rooms, cy, time) {
  return {
    day,
    subject,
    rooms,
    room: rooms[0] || '',
    start: time ? time.start : null,
    end: time ? time.end : null,
    raw: subject + (rooms.length ? ' ' + rooms.join('/') : ''),
    fromGrid: true
  };
}

function fromColumns(words, warnings) {
  warnings.push('Не нашёл строку с днями. Если расписание расположено строками (Пн: …), вставь текст вручную.');
  return { lessons: [], warnings };
}

if (typeof module !== 'undefined') module.exports = { wordsToSchedule, detectDay, detectSubject, parseTime, groupLines, normWord, parseRooms, isRoomToken, parseLessonLine, singleDayList };
