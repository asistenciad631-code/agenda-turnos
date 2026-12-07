'use strict';
/*
 * Agenda de Turnos — servidor independiente.
 * Node.js SOLO con biblioteca estándar (sin dependencias npm).
 * Arranque: node server.js   (respeta process.env.PORT)
 * Datos: archivo data.json local (o process.env.DATA_FILE).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 3 * 1024 * 1024; // 3 MB (alcanza para un logo en data URI)

// ---------------------------------------------------------------- datos ----
function defaultHours() {
  // índice 0 = domingo ... 6 = sábado (igual que Date.getDay())
  const h = {};
  for (let d = 0; d < 7; d++) {
    h[d] = d === 0
      ? { open: '09:00', close: '19:00', closed: true }
      : { open: '09:00', close: '19:00', closed: false };
  }
  return h;
}

function defaultData() {
  return {
    pinHash: null,
    pinSalt: null,
    settings: {
      businessName: 'Mi local',
      logo: null, // data URI o null
      rubro: 'barberia',
      whatsapp: '', // solo dígitos, con código de país (ej. 595981123456)
      slotStep: 30, // minutos entre turnos ofrecidos
      hours: defaultHours()
    },
    services: [
      { id: 's1', name: 'Corte de cabello', duration: 30, price: 50000 },
      { id: 's2', name: 'Arreglo de barba', duration: 20, price: 30000 },
      { id: 's3', name: 'Corte + barba', duration: 50, price: 70000 }
    ],
    bookings: [],      // {id, serviceId, serviceName, date, time, duration, clientName, phone, status, createdAt}
    blocks: [],        // {id, date, time, duration, note}
    notifications: []  // {id, text, createdAt, seen}
  };
}

function loadData() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const base = defaultData();
    return { ...base, ...parsed, settings: { ...base.settings, ...(parsed.settings || {}) } };
  } catch (e) {
    return defaultData();
  }
}

let data = loadData();
function saveData() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
}

// ------------------------------------------------------------- utilidades ----
function toMin(t) {
  const [a, b] = String(t).split(':').map(Number);
  return a * 60 + b;
}
function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}
function weekdayOf(dateStr) {
  return new Date(dateStr + 'T12:00:00').getDay();
}
function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function hashPin(pin, salt) {
  return crypto.createHash('sha256').update(salt + ':' + pin).digest('hex');
}
function uid() {
  return crypto.randomBytes(8).toString('hex');
}

// Sesiones del dueño en memoria: token -> vencimiento
const sessions = new Map();
function newSession() {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, Date.now() + 12 * 60 * 60 * 1000);
  return token;
}
function isOwner(req) {
  const token = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '') || req.headers['x-owner-token'];
  if (!token) return false;
  const exp = sessions.get(token);
  if (!exp || exp < Date.now()) { sessions.delete(token); return false; }
  return true;
}

// ¿El intervalo [startMin, startMin+duration) está libre ese día?
function slotFree(date, startMin, duration) {
  const endMin = startMin + duration;
  for (const b of data.bookings) {
    if (b.date !== date || b.status === 'cancelada') continue;
    const bs = toMin(b.time);
    if (overlaps(startMin, endMin, bs, bs + b.duration)) return false;
  }
  for (const bl of data.blocks) {
    if (bl.date !== date) continue;
    const bs = toMin(bl.time);
    if (overlaps(startMin, endMin, bs, bs + bl.duration)) return false;
  }
  return true;
}

function publicConfig() {
  const s = data.settings;
  return {
    businessName: s.businessName,
    logo: s.logo,
    rubro: s.rubro,
    whatsapp: s.whatsapp,
    slotStep: s.slotStep,
    hours: s.hours,
    services: data.services,
    pinConfigured: !!data.pinHash
  };
}

// ------------------------------------------------------------------ HTTP ----
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('Cuerpo demasiado grande')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch (e) { reject(new Error('JSON inválido')); }
    });
    req.on('error', reject);
  });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8' };
function serveStatic(req, res) {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('Prohibido'); return; }
  fs.readFile(filePath, (err, content) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('No encontrado'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    // ---------------------------------------------------------- públicas --
    if (req.method === 'GET' && p === '/api/config') {
      return sendJson(res, 200, publicConfig());
    }

    if (req.method === 'GET' && p === '/api/availability') {
      const date = url.searchParams.get('date');
      const serviceId = url.searchParams.get('serviceId');
      const service = data.services.find((s) => s.id === serviceId);
      if (!date || !service) return sendJson(res, 400, { error: 'Faltan datos: fecha y servicio.' });
      const day = data.settings.hours[weekdayOf(date)];
      if (!day || day.closed) return sendJson(res, 200, { closed: true, slots: [] });
      const open = toMin(day.open), close = toMin(day.close), step = data.settings.slotStep || 30;
      const slots = [];
      for (let t = open; t + service.duration <= close; t += step) {
        const hh = String(Math.floor(t / 60)).padStart(2, '0');
        const mm = String(t % 60).padStart(2, '0');
        slots.push({ time: `${hh}:${mm}`, available: slotFree(date, t, service.duration) });
      }
      return sendJson(res, 200, { closed: false, slots });
    }

    if (req.method === 'POST' && p === '/api/bookings') {
      const body = await readBody(req);
      const service = data.services.find((s) => s.id === body.serviceId);
      const clientName = String(body.clientName || '').trim();
      const phone = String(body.phone || '').trim();
      const date = String(body.date || '');
      const time = String(body.time || '');
      if (!service || !clientName || !phone || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
        return sendJson(res, 400, { error: 'Completá servicio, día, hora, tu nombre y tu teléfono.' });
      }
      if (date < todayStr()) return sendJson(res, 400, { error: 'Esa fecha ya pasó. Elegí otro día.' });
      const day = data.settings.hours[weekdayOf(date)];
      if (!day || day.closed) return sendJson(res, 400, { error: 'El local está cerrado ese día.' });
      const startMin = toMin(time);
      if (startMin < toMin(day.open) || startMin + service.duration > toMin(day.close)) {
        return sendJson(res, 400, { error: 'Ese horario está fuera del horario de atención.' });
      }
      // Validación anti-solape DEL LADO DEL SERVIDOR:
      if (!slotFree(date, startMin, service.duration)) {
        return sendJson(res, 409, { error: 'Ese horario ya está ocupado. Elegí otro turno.' });
      }
      const booking = {
        id: uid(), serviceId: service.id, serviceName: service.name,
        date, time, duration: service.duration,
        clientName, phone, status: 'confirmada', createdAt: new Date().toISOString()
      };
      data.bookings.push(booking);
      data.notifications.unshift({
        id: uid(),
        text: `Nueva reserva: ${clientName} — ${service.name} — ${date} ${time}`,
        createdAt: booking.createdAt, seen: false
      });
      saveData();
      return sendJson(res, 201, { ok: true, booking });
    }

    // ------------------------------------------------------------- dueño --
    if (req.method === 'POST' && p === '/api/owner/setup') {
      if (data.pinHash) return sendJson(res, 400, { error: 'El PIN ya fue creado. Ingresá con tu PIN.' });
      const body = await readBody(req);
      const pin = String(body.pin || '');
      if (!/^\d{4,8}$/.test(pin)) return sendJson(res, 400, { error: 'El PIN debe tener entre 4 y 8 números.' });
      data.pinSalt = crypto.randomBytes(8).toString('hex');
      data.pinHash = hashPin(pin, data.pinSalt);
      saveData();
      return sendJson(res, 201, { ok: true, token: newSession() });
    }

    if (req.method === 'POST' && p === '/api/owner/login') {
      if (!data.pinHash) return sendJson(res, 400, { error: 'Todavía no hay PIN. Creá el PIN del dueño primero.', needsSetup: true });
      const body = await readBody(req);
      const pin = String(body.pin || '');
      if (hashPin(pin, data.pinSalt) !== data.pinHash) {
        return sendJson(res, 401, { error: 'PIN incorrecto.' });
      }
      return sendJson(res, 200, { ok: true, token: newSession() });
    }

    if (p.startsWith('/api/owner/')) {
      if (!isOwner(req)) return sendJson(res, 401, { error: 'Sesión del dueño requerida. Ingresá con tu PIN.' });

      if (req.method === 'GET' && p === '/api/owner/bookings') {
        const unseen = data.notifications.filter((n) => !n.seen).length;
        return sendJson(res, 200, { bookings: data.bookings, blocks: data.blocks, notifications: data.notifications, unseen });
      }
      if (req.method === 'POST' && p === '/api/owner/notifications/seen') {
        data.notifications.forEach((n) => { n.seen = true; });
        saveData();
        return sendJson(res, 200, { ok: true });
      }
      const mStatus = p.match(/^\/api\/owner\/bookings\/([a-z0-9]+)\/status$/);
      if (req.method === 'POST' && mStatus) {
        const body = await readBody(req);
        const b = data.bookings.find((x) => x.id === mStatus[1]);
        if (!b) return sendJson(res, 404, { error: 'Reserva no encontrada.' });
        if (!['confirmada', 'completada', 'cancelada'].includes(body.status)) {
          return sendJson(res, 400, { error: 'Estado inválido.' });
        }
        b.status = body.status;
        saveData();
        return sendJson(res, 200, { ok: true, booking: b });
      }
      if (req.method === 'POST' && p === '/api/owner/blocks') {
        const body = await readBody(req);
        const date = String(body.date || ''), time = String(body.time || '');
        const duration = parseInt(body.duration, 10) || 60;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
          return sendJson(res, 400, { error: 'Completá día y hora del bloqueo.' });
        }
        const block = { id: uid(), date, time, duration, note: String(body.note || 'Bloqueado por el dueño') };
        data.blocks.push(block);
        saveData();
        return sendJson(res, 201, { ok: true, block });
      }
      const mBlock = p.match(/^\/api\/owner\/blocks\/([a-z0-9]+)$/);
      if (req.method === 'DELETE' && mBlock) {
        data.blocks = data.blocks.filter((x) => x.id !== mBlock[1]);
        saveData();
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'POST' && p === '/api/owner/settings') {
        const body = await readBody(req);
        const s = data.settings;
        if (typeof body.businessName === 'string' && body.businessName.trim()) s.businessName = body.businessName.trim();
        if (body.logo === null || (typeof body.logo === 'string' && body.logo.startsWith('data:image/'))) s.logo = body.logo;
        if (typeof body.rubro === 'string') s.rubro = body.rubro;
        if (typeof body.whatsapp === 'string') s.whatsapp = body.whatsapp.replace(/[^\d]/g, '');
        if (body.hours && typeof body.hours === 'object') {
          for (let d = 0; d < 7; d++) {
            const h = body.hours[d];
            if (h && /^\d{2}:\d{2}$/.test(h.open || '') && /^\d{2}:\d{2}$/.test(h.close || '')) {
              s.hours[d] = { open: h.open, close: h.close, closed: !!h.closed };
            }
          }
        }
        if (Array.isArray(body.services)) {
          const clean = [];
          for (const sv of body.services) {
            const name = String(sv.name || '').trim();
            const duration = parseInt(sv.duration, 10);
            const price = parseInt(sv.price, 10);
            if (name && duration > 0) clean.push({ id: String(sv.id || uid()), name, duration, price: isNaN(price) ? 0 : price });
          }
          if (!clean.length) return sendJson(res, 400, { error: 'Debe quedar al menos un servicio.' });
          data.services = clean;
        }
        saveData();
        return sendJson(res, 200, { ok: true, config: publicConfig() });
      }
      return sendJson(res, 404, { error: 'Ruta del panel no encontrada.' });
    }

    if (p.startsWith('/api/')) return sendJson(res, 404, { error: 'Ruta no encontrada.' });
    return serveStatic(req, res);
  } catch (e) {
    return sendJson(res, 500, { error: 'Error del servidor: ' + e.message });
  }
});

server.listen(PORT, () => {
  console.log(`Agenda de Turnos escuchando en http://localhost:${PORT}`);
});
