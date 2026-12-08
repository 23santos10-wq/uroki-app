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

/** Ищем день в слове. Возвращает { day, short, matchLen } или null. */
function detectDay(text) {
  const n = normWord(text);
  if (n.length < 2) return null;
  const found = [];

  // 1) точное начало: «понедельник», «пон», «пн», «вторник», «вт», «ср», «чт», «пт», «сб»
  for (const [patterns, day, short] of DAY_KEYS) {
    for (const p of patterns) {
      const m = n.match(p);
      if (m && m.index === 0) {
        const known = ['понедельник', 'пон', 'пн', 'вторник', 'вт', 'среда', 'ср', 'четверг', 'чт', 'пятница', 'пт', 'суббота', 'сб'];
        const isKnown = known.some((k) => n.startsWith(k) && k.length >= 2 && m[0].length >= 2 && k.startsWith(m[0]));
        found.push({ day, short, matchLen: m[0].length, exact: n.startsWith(known.find((k) => k.length >= 2 && k.startsWith(m[0])) || '') });
      }
    }
  }
  if (!found.length) return null;
  found.sort((a, b) => (b.exact - a.exact) || (b.matchLen - a.matchLen));
  return { day: found[0].day, short: found[0].short };
}

const SUBJECT_HINTS = {
  'физ': 'Физика', 'мат': 'Математика', 'алг': 'Алгебра', 'геом': 'Геометрия',
  'рус': 'Русский язык', 'лит': 'Литература', 'англ': 'Английский', 'нем': 'Немецкий',
  'фран': 'Французский', 'ист': 'История', 'общ': 'Обществознание', 'біол': 'Биология',
  'биол': 'Биология', 'гео': 'География', 'хим': 'Химия', 'инф': 'Информатика',
  'физк': 'Физкультура', 'физра': 'Физкультура', 'техн': 'Технология', 'обж': 'ОБЖ',
  'муз': 'Музыка', 'изо': 'ИЗО', 'астрон': 'Астрономия',
};

/** Угадываем предмет по началу слова. Возвращает «нормализованное» имя или null. */
function detectSubject(text) {
  const n = normWord(text).replace(/[^а-я]/g, '');
  if (n.length < 2) return null;
  for (const [key, name] of Object.entries(SUBJECT_HINTS)) {
    if (n.startsWith(key) || (key.length >= 4 && n.slice(0, 5) === key.slice(0, 5))) return name;
  }
  return null;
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
function wordsToSchedule(words) {
  const warnings = [];
  const lines = groupLines(words);

  // --- Шапка с днями: линия, где больше всего слов с днями ---
  let header = null;
  for (const ln of lines) {
    const hits = ln.ws.filter((w) => detectDay(w.text));
    if (!header || hits.length > header.hits) header = { line: ln, hits };
  }

  if (!header || header.hits.length < 2) {
    // шапки не нашли — пробуем по всему столбцу первого слова (вертикальный формат)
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
        const hasRoom = cur.some((w) => /^\d{1,4}[а-я]?$/i.test(w.text));
        const nx = next.cells.get(day);
        const nxHasRoom = nx && nx.some((w) => /^\d{1,4}[а-я]?$/i.test(w.text));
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
      const roomWord = wordsInCell.find((w) => /^\d{1,4}[а-я]?$/i.test(w.text));
      const subjectWords = wordsInCell.filter((w) => !/^\d{1,4}[а-я]?$/i.test(w.text));
      if (!subjectWords.length) continue;
      const raw = wordsInCell.map((w) => w.text).join(' ');
      const t = r.times.length ? r.times : null;
      lessons.push({
        day,
        subject: detectSubject(subjectWords[0].text) || subjectWords.map((w) => w.text).join(' '),
        room: roomWord ? roomWord.text.replace(/^каб\.?/i, '') : '',
        start: t ? t[0].start : null,
        end: t ? t[0].end : null,
        raw,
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

function fromColumns(words, warnings) {
  warnings.push('Не нашёл строку с днями. Если расписание расположено строками (Пн: …), вставь текст вручную.');
  return { lessons: [], warnings };
}

if (typeof module !== 'undefined') module.exports = { wordsToSchedule, detectDay, detectSubject, parseTime, groupLines, normWord, DAY_KEYS };
