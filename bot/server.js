/* Бот для MAX: принимает сообщение с расписанием из чата класса
   и отдаёт его приложению в готовом виде.

   ⚠️ МЕСТА, КОТОРЫЕ НУЖНО СВЕРИТЬ С ДОКУМЕНТАЦИЕЙ MAX ДЛЯ РАЗРАБОТЧИКОВ.
   Токен у меня из документации недоступен, поэтому точные пути и поля
   вынесены в блок CONFIG с пометкой. Нашёл их — просто подставь.

   Запуск:  MAX_BOT_TOKEN=... node server.js
*/

const http = require('http');

const CONFIG = {
  port: Number(process.env.PORT || 8080),
  token: process.env.MAX_BOT_TOKEN || '',
  // ⚠️ СВЕРИТЬ: базовый адрес API ботов MAX и способ передачи токена.
  apiBase: process.env.MAX_API_BASE || 'https://api.max.ru/bot',
  // ⚠️ СВЕРИТЬ: путь для получения входящих сообщений (long polling
  //    или webhook — смотри в dev.max.ru «Bot API»).
  updatesPath: '/updates',
  // ⚠️ СВЕРИТЬ: поле, по которому в ответе читается список сообщений.
  //    Ниже сделана «мягкая» распаковка: работает и с { updates }, и с { messages }.
};

const DAY_NAMES = {
  пн: 1, понедельник: 1, вт: 2, вторник: 2, ср: 3, среда: 3,
  чт: 4, четверг: 4, пт: 5, пятница: 5, сб: 6, суббота: 6, вс: 0, воскресенье: 0
};

/** Разбор строки «Пн: Физика, 105, 9:00–9:45» — ровно как в приложении app.js. */
function parseSchedule(text) {
  const lessons = [];
  const problems = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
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
    const subject = parts.length > 1 ? parts.slice(0, -1).join(', ') : (parts[0] || '');
    lessons.push({ day, subject, room, start, end });
  }
  lessons.sort((a, b) => a.day - b.day || a.start - b.start);
  return { lessons, problems };
}

/** Текущее расписание в памяти. После перезапуска сервер снова ждёт сообщение. */
let latest = { lessons: [], problems: [], at: null };

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type'
  });
  res.end(JSON.stringify(body));
}

// ---------- Проверка токена ----------
if (!CONFIG.token) {
  console.error('Нет MAX_BOT_TOKEN. Запусти так: MAX_BOT_TOKEN=твой_токен node server.js');
  process.exit(1);
}

// ---------- Long polling входящих ----------
let marker = null; // отметка последнего прочитанного сообщения — свериться с документацией

async function poll() {
  try {
    // ⚠️ СВЕРИТЬ: параметры long polling в API MAX (отметка, таймаут, лимит).
    const params = new URLSearchParams({ access_token: CONFIG.token });
    if (marker) params.set('marker', marker);
    const r = await fetch(`${CONFIG.apiBase}${CONFIG.updatesPath}?${params}`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();

    marker = data.marker || marker;
    const updates = data.updates || data.messages || [];
    for (const u of updates) await handleUpdate(u);
  } catch (e) {
    console.error('poll:', e.message);
  } finally {
    setTimeout(poll, 1000);
  }
}

async function handleUpdate(u) {
  // ⚠️ СВЕРИТЬ: где лежит текст сообщения и кто отправил / в какой чат.
  //    Ниже — попытка покрыть типовые формы ответа: { message: {...} } и плоский объект.
  const msg = u.message || u;
  const text = msg.text || (msg.body && msg.body.text) || '';
  if (!text || text.startsWith('/')) return;

  const { lessons, problems } = parseSchedule(text);
  if (!lessons.length) return; // не расписание — молча пропускаем

  latest = { lessons, problems, at: new Date().toISOString() };

  // Подтверждение в чат — необязательно; лучше молчать, чтобы не спамить класс.
  // await sendMessage(msg.chat_id || msg.recipient?.chat_id, `Расписание разобрано: ${lessons.length} уроков.`);
}

async function sendMessage(chatId, text) {
  // ⚠️ СВЕРИТЬ: метод отправки сообщения и имя поля чата.
  const params = new URLSearchParams({ access_token: CONFIG.token });
  await fetch(`${CONFIG.apiBase}${CONFIG.updatesPath.replace('updates', 'messages')}?${params}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text })
  });
}

// ---------- HTTP: приём расписания от приложения ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');

  if (req.method === 'OPTIONS') return sendJson(res, 204, {});

  // Приложение забирает расписание: GET /schedule
  if (req.method === 'GET' && url.pathname === '/schedule') {
    return sendJson(res, 200, latest);
  }

  // Ручная вставка из чата: POST /schedule  { text: "Пн: ..." }
  if (req.method === 'POST' && url.pathname === '/schedule') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      try {
        const { text } = JSON.parse(body || '{}');
        const parsed = parseSchedule(String(text || ''));
        if (!parsed.lessons.length) {
          return sendJson(res, 400, { error: 'Не нашёл уроков. Формат: «Пн: Физика, 105, 9:00–9:45»', ...parsed });
        }
        latest = { ...parsed, at: new Date().toISOString() };
        sendJson(res, 200, latest);
      } catch {
        sendJson(res, 400, { error: 'Ожидался JSON: {"text": "..."}' });
      }
    });
    return;
  }

  // Проверка живости: GET /health
  if (url.pathname === '/health') {
    return sendJson(res, 200, { ok: true, hasSchedule: latest.lessons.length > 0 });
  }

  sendJson(res, 404, { error: 'not found' });
});

server.listen(CONFIG.port, () => {
  console.log(`Бот-сервер на порту ${CONFIG.port}`);
  console.log('API для приложения: GET /schedule, POST /schedule {"text":"..."}');
  poll();
});
