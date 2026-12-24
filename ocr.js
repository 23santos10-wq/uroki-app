/* Распознавание расписания с картинки-сетки.
   Слова приходят списком с координатами. Мы раскладываем их по таблице:
   строка-шапка с днями, «предмет + кабинет» по парам строк, время
   по строкам расписания уроков.

   Файл не знает про OCR (Tesseract или что-то ещё) — ему нужен только
   список слов вида { text, x, y, w, h }. */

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
  'вт': 2, 'втор': 2, 'вторник': 2,
  'ср': 3, 'среда': 3,
  'чт': 4, 'четв': 4, 'четверг': 4,
  'пт': 5, 'пятн': 5, 'пятница': 5,
  'сб': 6, 'суб': 6, 'суббота': 6,
  'вс': 0, 'воскр': 0, 'воскресенье': 0,
};
const DAY_SHORT = { 0: 'Вс', 1: 'Пн', 2: 'Вт', 3: 'Ср', 4: 'Чт', 5: 'Пт', 6: 'Сб' };

function detectDay(text) {
  const n = normWord(text);
  if (!Object.hasOwn(DAY_EXACT, n)) return null;
  const day = DAY_EXACT[n];
  return { day, short: DAY_SHORT[day] };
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
const NOISE_WORDS = /^(весь|класс|класса|каб\.?|кабинет|к\.|учитель|teacher|подгр\.?|подгруппа|предмет|время|расписание|урок|№)$/i;

/* «Баранов Е.Н.:1», «Котович С.Е.:2» — учитель с номером подгруппы. */
const TEACHER_TOKEN = /^[А-ЯЁ][а-яё]+\s*[А-ЯЁ]\.(?:\s*[А-ЯЁ]\.)?(?:[:：]\d)?$/;
// Инициалы отдельным словом, включая искажения точек и номера подгруппы при OCR.
const TEACHER_INITIALS = /^[А-ЯЁ]\.(?:\s*[А-ЯЁ])?[."!:\-–—：]*\d?$/;

function isTeacherToken(text) {
  return TEACHER_TOKEN.test(String(text).trim()) || /^[А-ЯЁ][а-яё]+[:：]\d$/.test(String(text).trim());
}

/** Кабинеты из строки: «105», «12/105», «12 и 105», «12, 105», «каб. 12, 105». */
function parseRooms(text) {
  const t = String(text).replace(/^каб\.?\s*/i, '');
  const parts = t.split(/[\/\\,;+&]|(?<=\d)и(?=\d)|\s+/i);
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
  const m = String(text).trim().match(/^(\d{1,2})\s*[:.]\s*([0-5]\d)(?:\s*[-–—−]?\s*(\d{1,2})\s*[:.]\s*([0-5]\d))?$/);
  if (!m) return null;
  if (Number(m[1]) > 23 || Number(m[3]) > 23) return null;
  const start = Number(m[1]) * 60 + Number(m[2]);
  const end = m[3] ? Number(m[3]) * 60 + Number(m[4]) : Math.min(start + 45, 1439);
  return end > start ? { start, end } : null;
}

function splitLineTime(words) {
  const sorted = [...words].sort((a, b) => a.x - b.x);
  const remaining = [];
  let time = null;
  for (let i = 0; i < sorted.length; i++) {
    let text = sorted[i].text;
    let match = null;
    for (let j = i + 1; j < Math.min(i + 3, sorted.length); j++) {
      const prev = sorted[j - 1];
      const next = sorted[j];
      if (next.x - prev.x - prev.w > Math.max(prev.h, next.h) * 1.5) break;
      text += ' ' + next.text;
      match = /[-–—−]/.test(text) ? parseTime(text) : null;
      if (match) {
        i = j;
        break;
      }
    }
    match ??= parseTime(sorted[i].text);
    if (match) time ??= match;
    else remaining.push(sorted[i]);
  }
  return { time, words: remaining };
}

function lineHeight(words) {
  const heights = words.map((w) => w.h).filter((h) => h > 0).sort((a, b) => a - b);
  return heights[Math.floor(heights.length / 2)] || 14;
}

/** Группируем слова в строки по вертикали. */
function groupLines(words, yTol = lineHeight(words) * 0.6) {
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
 * @returns { lessons: [{day, subject, room, start, end, raw}], warnings: [] }
 */
function wordsToSchedule(words, defaultDay = null) {
  const warnings = [];
  const lines = groupLines(words);

  // --- Шапка с днями: линия, где больше всего слов с днями ---
  let header = null;
  for (const ln of lines) {
    const hits = new Map();
    for (const word of ln.ws) {
      const day = detectDay(word.text);
      if (day && !hits.has(day.day)) hits.set(day.day, word);
    }
    if (!header || hits.size > header.hits.size) header = { line: ln, hits };
  }

  const height = lineHeight(words);
  let lessons = [];
  if (header?.hits.size >= 2) {
    // Столбцы по дням: берём центр каждого слова-дня из шапки.
    const dayCols = Array.from(header.hits, ([day, w]) => ({ day, x: w.x + w.w / 2 }))
      .sort((a, b) => a.x - b.x);
    const first = dayCols[0].x;
    const last = dayCols.at(-1).x;
    const left = first - (dayCols[1].x - first) / 2;
    const right = last + (last - dayCols.at(-2).x) / 2;
    const body = lines.slice(lines.indexOf(header.line) + 1);
    lessons = readLessonRows(body, (w) => {
      const x = w.x + w.w / 2;
      if (x < left || x > right) return undefined;
      return dayCols.find((col, i) => i === dayCols.length - 1 || x <= (col.x + dayCols[i + 1].x) / 2).day;
    }, height);
    lessons.sort((a, b) => a.day - b.day || (a.start ?? 9999) - (b.start ?? 9999));
  }
  if (!lessons.length) lessons = readDaySections(lines, defaultDay, height);
  if (!lessons.length) warnings.push('На картинке не нашлось уроков. Попробуй более чёткий снимок или вставь текст расписания.');
  if (lessons.some((l) => l.day === null)) warnings.push('Выбери день для уроков, у которых он остался пустым.');
  if (lessons.some((l) => l.start === null)) warnings.push('Заполни пропущенное время начала уроков.');
  return { lessons, warnings };
}

// День может быть заголовком блока или первым словом строки с уроком.
function readDaySections(lines, defaultDay, height) {
  const sections = [{ day: defaultDay, lines: [] }];
  for (const line of lines) {
    const words = [...line.ws].sort((a, b) => a.x - b.x);
    const day = detectDay(words[0].text);
    if (day) {
      sections.push({ day: day.day, lines: [] });
      words.shift();
    }
    if (words.length) sections.at(-1).lines.push({ cy: line.cy, ws: words });
  }
  return sections.flatMap((section) => readLessonRows(section.lines, () => section.day, height));
}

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

  let teacherMode = false; // после первого учителя «Фамилия И.О.» идут его/чужие токены
  for (let i = 0; i < ws.length; i++) {
    const t = String(ws[i].text).trim();
    if (!t || NOISE_WORDS.test(t)) continue;
    if (/^[\/\\|]+$/.test(t)) continue;

    if (isTeacherToken(t)) {
      teacherMode = true;
      teachers.push(t.replace(/[:：]\d$/, '').trim());
      continue;
    }
    const next = ws[i + 1]?.text.trim();
    if (/^[А-ЯЁ][а-яё]+$/.test(t) && TEACHER_INITIALS.test(next ?? '')) {
      teachers.push(t + ' ' + next.replace(/[:：]\d$/, ''));
      teacherMode = true;
      i++;
      continue;
    }
    if (teacherMode && /^[А-ЯЁ][а-яё]+$/.test(t)) {
      // вторая фамилия без инициалов: «Кумшанко»
      teachers.push(t);
      continue;
    }

    if (isRoomToken(t)) { rooms.push(...parseRooms(t)); continue; }
    // В некоторых таблицах кабинет напечатан мелким шрифтом сразу за предметом.
    const attachedRoom = t.normalize('NFKC').match(/^(.+?)[.,]?(\d{2,4}[а-яa-z]?)$/i);
    if (attachedRoom && detectSubject(attachedRoom[1])) {
      subjectParts.push(attachedRoom[1]);
      rooms.push(...parseRooms(attachedRoom[2]));
      continue;
    }
    if (!/\p{L}/u.test(t)) continue;

    subjectParts.push(t);
  }

  const subjectText = subjectParts.join(' ').replace(/\s+/g, ' ').trim();
  const subject = detectSubject(subjectText) || subjectText;

  const onlyRooms = !subjectText && rooms.length > 0;
  if (!subject && !rooms.length) return null;
  return { subject, rooms, teachers, onlyRooms };
}

function readLessonRows(lines, dayForWord, height) {
  const rows = lines.map(({ cy, ws }) => {
    const { time, words } = splitLineTime(ws);
    const cells = new Map();
    for (const word of words) {
      const day = dayForWord(word);
      if (day === undefined) continue;
      if (!cells.has(day)) cells.set(day, []);
      cells.get(day).push(word);
    }
    const entries = Array.from(cells, ([day, cell]) => ({
      day, parsed: parseLessonLine(cell), raw: cell.map((word) => word.text).join(' ')
    })).filter(({ parsed }) => parsed);
    return { cy, time, entries, hasSubject: entries.some(({ parsed }) => parsed.subject) };
  });

  // Время иногда стоит выше или ниже предметов в той же строке таблицы.
  for (const [i, row] of rows.entries()) {
    if (!row.time || row.hasSubject) continue;
    const neighbors = [rows[i - 1], rows[i + 1]].filter((other) =>
      other?.hasSubject && !other.time && Math.abs(other.cy - row.cy) <= height * 2
    );
    neighbors.sort((a, b) => Math.abs(a.cy - row.cy) - Math.abs(b.cy - row.cy));
    if (neighbors.length) {
      neighbors[0].time = row.time;
      row.time = null;
    }
  }

  const lessons = [];
  const previous = new Map();
  for (const row of rows) {
    if (row.time) previous.clear();
    for (const { day, parsed, raw } of row.entries) {
      if (parsed.onlyRooms) {
        const last = previous.get(day);
        if (last && !last.lesson.rooms.length && row.cy - last.cy <= height * 2.5) {
          last.lesson.rooms = parsed.rooms;
          last.lesson.room = parsed.rooms[0];
          last.lesson.raw += ' ' + raw;
        }
        continue;
      }
      const lesson = makeLesson(day, parsed.subject, parsed.rooms, row.time, raw);
      lessons.push(lesson);
      previous.set(day, { cy: row.cy, lesson });
    }
  }
  return lessons;
}

function makeLesson(day, subject, rooms, time, raw) {
  return {
    day,
    subject,
    rooms,
    room: rooms[0] || '',
    start: time ? time.start : null,
    end: time ? time.end : null,
    raw,
    fromGrid: true
  };
}

if (typeof module !== 'undefined') module.exports = { wordsToSchedule, detectDay, detectSubject, parseTime, groupLines, normWord, parseRooms, isRoomToken, parseLessonLine };
