/* Распознавание расписания по координатам слов.
   Читаем заполненные строки сверху вниз, добавляем кабинеты и время, если они видны.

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

const TABLE_HEADINGS = /^(пн|пон|понедельник|вт|втор|вторник|ср|среда|чт|четв|четверг|пт|пятн|пятница|сб|суб|суббота|вс|воскр|воскресенье|класс|кабинет|учитель|предмет|время|расписание|урок|уроки)$/;

function isScheduleHeader(text) {
  return TABLE_HEADINGS.test(normWord(text));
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
  const end = m[3] ? Number(m[3]) * 60 + Number(m[4]) : null;
  return end === null || end > start ? { start, end } : null;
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
 * @returns { lessons: [{subject, rooms, start, end}], warnings: [] }
 */
function wordsToSchedule(words) {
  const height = lineHeight(words);
  const lessons = readLessonRows(groupLines(words), height);
  const warnings = lessons.length ? [] : ['На картинке не нашлось уроков. Попробуй более чёткий снимок или вставь текст расписания.'];
  return { lessons, warnings };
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
    if (!t || NOISE_WORDS.test(t) || isScheduleHeader(t)) continue;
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

function readLessonRows(lines, height) {
  const rows = lines.map(({ cy, ws }) => {
    const { time, words } = splitLineTime(ws);
    const cells = [];
    let right = -Infinity;
    let hasText = false;
    for (const word of words) {
      if (isScheduleHeader(word.text)) continue;
      if (!cells.length || (hasText && detectSubject(word.text) && word.x - right > height * 2)) {
        cells.push([]);
        hasText = false;
      }
      cells.at(-1).push(word);
      hasText ||= /\p{L}/u.test(word.text) && !isRoomToken(word.text);
      right = Math.max(right, word.x + word.w);
    }
    const entries = cells.map((cell) => {
      // Маленькое число в начале строки обычно служит номером урока.
      if (/^\d{1,2}$/.test(cell[0].text) && cell.slice(1).some((w) => detectSubject(w.text))) cell.shift();
      return { x: cell[0].x, parsed: parseLessonLine(cell) };
    }).filter(({ parsed }) => parsed);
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
  let previous = [];
  let previousY = -Infinity;
  for (const row of rows) {
    if (row.time || row.cy - previousY > height * 2.5) previous = [];
    const current = [];
    for (const { x, parsed } of row.entries) {
      if (parsed.onlyRooms) {
        const closest = previous.reduce((best, entry) =>
          !best || Math.abs(entry.x - x) < Math.abs(best.x - x) ? entry : best, null);
        if (closest && !closest.lesson.rooms.length) closest.lesson.rooms = parsed.rooms;
        continue;
      }
      const lesson = { subject: parsed.subject, rooms: parsed.rooms, start: row.time?.start ?? null, end: row.time?.end ?? null };
      lessons.push(lesson);
      current.push({ x, lesson });
    }
    if (current.length) {
      previousY = row.cy;
      previous = current;
    }
  }
  return lessons;
}

if (typeof module !== 'undefined') module.exports = { wordsToSchedule, detectSubject, parseTime, groupLines, normWord, parseRooms, isRoomToken, parseLessonLine };
