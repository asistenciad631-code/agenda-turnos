'use strict';
/* Agenda de Turnos — lógica del navegador (cliente + panel del dueño). */

const $ = (id) => document.getElementById(id);
const fmtGs = (n) => (n > 0 ? 'Gs. ' + Number(n).toLocaleString('es-PY') : 'Sin costo');
const DAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

const PRESETS = {
  barberia: [
    { name: 'Corte de cabello', duration: 30, price: 50000 },
    { name: 'Arreglo de barba', duration: 20, price: 30000 },
    { name: 'Corte + barba', duration: 50, price: 70000 }
  ],
  manicura: [
    { name: 'Manicura', duration: 45, price: 60000 },
    { name: 'Pedicura', duration: 60, price: 80000 },
    { name: 'Esmaltado semipermanente', duration: 60, price: 90000 }
  ],
  odontologia: [
    { name: 'Consulta', duration: 30, price: 100000 },
    { name: 'Limpieza dental', duration: 45, price: 150000 },
    { name: 'Blanqueamiento', duration: 60, price: 300000 },
    { name: 'Control', duration: 20, price: 50000 }
  ],
  kinesiologia: [
    { name: 'Evaluación', duration: 40, price: 100000 },
    { name: 'Sesión de kinesiología', duration: 50, price: 120000 }
  ],
  otro: [
    { name: 'Servicio general', duration: 30, price: 50000 }
  ]
};

let config = null;
let sel = { service: null, date: null, time: null };
let ownerToken = sessionStorage.getItem('ownerToken') || null;
let logoData = undefined; // undefined = sin cambio, null = quitar, string = nuevo logo

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (ownerToken) headers['Authorization'] = 'Bearer ' + ownerToken;
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo salió mal. Probá de nuevo.');
  return data;
}
const todayStr = () => {
  const d = new Date(); const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const niceDate = (s) => new Date(s + 'T12:00:00').toLocaleDateString('es-PY', { weekday: 'long', day: 'numeric', month: 'long' });

// ------------------------------------------------------------- CLIENTE ----
async function loadConfig() {
  config = await api('/api/config');
  $('bizName').textContent = config.businessName;
  document.title = config.businessName + ' · Agenda de Turnos';
  if (config.logo) { $('bizLogo').src = config.logo; $('bizLogo').classList.remove('hidden'); $('bizLogoFallback').classList.add('hidden'); }
  else { $('bizLogo').classList.add('hidden'); $('bizLogoFallback').classList.remove('hidden'); }
  renderServices();
}

function renderServices() {
  const box = $('serviceList'); box.innerHTML = '';
  config.services.forEach((s) => {
    const b = document.createElement('button');
    b.className = 'service';
    b.innerHTML = `<span class="price">${fmtGs(s.price)}</span><strong></strong><br><span class="dur">${s.duration} minutos</span>`;
    b.querySelector('strong').textContent = s.name;
    b.onclick = () => { sel.service = s; goStep2(); };
    box.appendChild(b);
  });
}

function setStep(n) {
  [1, 2, 3].forEach((i) => $('stepDot' + i).classList.toggle('active', i === n));
  $('step1').classList.toggle('hidden', n !== 1);
  $('step2').classList.toggle('hidden', n !== 2);
  $('step3').classList.toggle('hidden', n !== 3);
  $('doneView').classList.add('hidden');
}

function goStep2() {
  setStep(2);
  $('chosenService').textContent = `${sel.service.name} · ${sel.service.duration} min · ${fmtGs(sel.service.price)}`;
  const di = $('dateInput');
  di.min = todayStr();
  if (!di.value) di.value = todayStr();
  sel.date = di.value; sel.time = null;
  loadSlots();
}

async function loadSlots() {
  const grid = $('slotGrid'); grid.innerHTML = ''; $('slotMsg').textContent = '';
  if (!sel.service || !sel.date) return;
  try {
    const r = await api(`/api/availability?date=${sel.date}&serviceId=${encodeURIComponent(sel.service.id)}`);
    if (r.closed) { $('slotMsg').textContent = 'El local está cerrado este día. Elegí otro.'; return; }
    if (!r.slots.length) { $('slotMsg').textContent = 'No hay turnos para este día. Elegí otro.'; return; }
    r.slots.forEach((slot) => {
      const b = document.createElement('button');
      b.textContent = slot.time;
      b.className = 'slot' + (slot.available ? '' : ' off');
      b.disabled = !slot.available;
      if (slot.available) b.onclick = () => {
        sel.time = slot.time;
        grid.querySelectorAll('.slot').forEach((x) => x.classList.remove('selected'));
        b.classList.add('selected');
        goStep3();
      };
      grid.appendChild(b);
    });
  } catch (e) { $('slotMsg').textContent = e.message; }
}

function goStep3() {
  setStep(3);
  $('summary').textContent = `${sel.service.name} · ${niceDate(sel.date)} · ${sel.time} hs`;
  $('bookMsg').textContent = '';
}

$('dateInput').addEventListener('change', (e) => { sel.date = e.target.value; sel.time = null; loadSlots(); });
$('backTo1').onclick = () => setStep(1);
$('backTo2').onclick = () => setStep(2);
$('againBtn').onclick = () => { sel = { service: null, date: null, time: null }; setStep(1); };

$('confirmBtn').onclick = async () => {
  const name = $('clientName').value.trim();
  const phone = $('clientPhone').value.trim();
  if (!name || !phone) { $('bookMsg').textContent = 'Completá tu nombre y tu teléfono.'; return; }
  $('confirmBtn').disabled = true;
  try {
    const r = await api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({ serviceId: sel.service.id, date: sel.date, time: sel.time, clientName: name, phone })
    });
    const b = r.booking;
    [1, 2, 3].forEach((i) => $('stepDot' + i).classList.remove('active'));
    $('step1').classList.add('hidden'); $('step2').classList.add('hidden'); $('step3').classList.add('hidden');
    $('doneView').classList.remove('hidden');
    $('doneSummary').textContent = `${b.serviceName} · ${niceDate(b.date)} · ${b.time} hs · a nombre de ${b.clientName}`;
    if (config.whatsapp) {
      const text = encodeURIComponent(`Hola, soy ${b.clientName}. Acabo de reservar un turno: ${b.serviceName}, el ${b.date} a las ${b.time} hs. ¡Gracias!`);
      $('waBtn').href = `https://wa.me/${config.whatsapp}?text=${text}`;
      $('waBtn').classList.remove('hidden');
    } else {
      $('waBtn').classList.add('hidden');
    }
  } catch (e) {
    $('bookMsg').textContent = e.message;
    if (/ocupado/i.test(e.message)) { setStep(2); loadSlots(); }
  } finally { $('confirmBtn').disabled = false; }
};

// --------------------------------------------------------------- DUEÑO ----
$('ownerLink').onclick = () => {
  $('clientView').classList.add('hidden');
  $('ownerView').classList.remove('hidden');
  $('ownerBizName').textContent = config ? config.businessName : '';
  if (!config.pinConfigured) {
    $('pinTitle').textContent = 'Creá tu PIN de dueño';
    $('pinHelp').textContent = 'Es la primera vez: elegí un PIN de 4 a 8 números para proteger tu panel.';
    $('pinBtn').textContent = 'Crear PIN y entrar';
  } else {
    $('pinTitle').textContent = 'Ingresá tu PIN';
    $('pinHelp').textContent = '';
    $('pinBtn').textContent = 'Entrar';
  }
  if (ownerToken) enterPanel();
};
$('pinBack').onclick = () => { $('ownerView').classList.add('hidden'); $('clientView').classList.remove('hidden'); };

$('pinBtn').onclick = async () => {
  const pin = $('pinInput').value.trim();
  try {
    const path = config.pinConfigured ? '/api/owner/login' : '/api/owner/setup';
    const r = await api(path, { method: 'POST', body: JSON.stringify({ pin }) });
    ownerToken = r.token;
    sessionStorage.setItem('ownerToken', ownerToken);
    config.pinConfigured = true;
    enterPanel();
  } catch (e) { $('pinHelp').textContent = e.message; }
};

$('logoutBtn').onclick = () => {
  ownerToken = null; sessionStorage.removeItem('ownerToken');
  $('panel').classList.add('hidden'); $('pinCard').classList.remove('hidden');
  $('ownerView').classList.add('hidden'); $('clientView').classList.remove('hidden');
};

document.querySelectorAll('.tab').forEach((t) => {
  t.onclick = () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
    t.classList.add('active');
    $('tab-agenda').classList.toggle('hidden', t.dataset.tab !== 'agenda');
    $('tab-config').classList.toggle('hidden', t.dataset.tab !== 'config');
  };
});

async function enterPanel() {
  $('pinCard').classList.add('hidden');
  $('panel').classList.remove('hidden');
  await refreshPanel();
  fillConfigForm();
}

async function refreshPanel() {
  const r = await api('/api/owner/bookings');
  const badge = $('notifBadge');
  badge.textContent = r.unseen; badge.classList.toggle('hidden', r.unseen === 0);

  const nl = $('notifList'); nl.innerHTML = '';
  if (!r.notifications.length) nl.innerHTML = '<p class="dur">Todavía no hay avisos.</p>';
  r.notifications.slice(0, 20).forEach((n) => {
    const d = document.createElement('div');
    d.className = 'notif';
    d.innerHTML = `<div class="row"><span></span><span class="dur">${n.seen ? '' : '● nuevo'}</span></div>`;
    d.querySelector('span').textContent = n.text;
    nl.appendChild(d);
  });

  const bl = $('bookingList'); bl.innerHTML = '';
  const sorted = [...r.bookings].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  if (!sorted.length) bl.innerHTML = '<p class="dur">Todavía no hay reservas.</p>';
  sorted.forEach((b) => {
    const d = document.createElement('div');
    d.className = 'booking';
    d.innerHTML = `
      <div class="row"><strong></strong><span class="status ${b.status}">${b.status}</span></div>
      <div class="dur">${niceDate(b.date)} · ${b.time} hs · ${b.duration} min · Tel: ${b.phone}</div>
      <div style="margin-top:6px">
        <button class="mini" data-act="completada">Completar</button>
        <button class="mini danger" data-act="cancelada">Cancelar</button>
        <button class="mini" data-act="confirmada">Reactivar</button>
      </div>`;
    d.querySelector('strong').textContent = `${b.clientName} — ${b.serviceName}`;
    d.querySelectorAll('.mini').forEach((btn) => {
      btn.onclick = async () => {
        await api(`/api/owner/bookings/${b.id}/status`, { method: 'POST', body: JSON.stringify({ status: btn.dataset.act }) });
        refreshPanel();
      };
    });
    bl.appendChild(d);
  });

  const kl = $('blockList'); kl.innerHTML = '';
  r.blocks.forEach((blk) => {
    const d = document.createElement('div');
    d.className = 'blockitem';
    d.innerHTML = `<div class="row"><span>${niceDate(blk.date)} · ${blk.time} hs · ${blk.duration} min</span><button class="mini danger">Quitar</button></div>`;
    d.querySelector('button').onclick = async () => {
      await api(`/api/owner/blocks/${blk.id}`, { method: 'DELETE' });
      refreshPanel();
    };
    kl.appendChild(d);
  });
}

$('markSeenBtn').onclick = async () => { await api('/api/owner/notifications/seen', { method: 'POST', body: '{}' }); refreshPanel(); };
$('blockBtn').onclick = async () => {
  const date = $('blockDate').value, time = $('blockTime').value, duration = $('blockDuration').value;
  if (!date || !time) { alert('Completá día y hora del bloqueo.'); return; }
  await api('/api/owner/blocks', { method: 'POST', body: JSON.stringify({ date, time, duration }) });
  refreshPanel();
};

// ------------------------------------------------------- CONFIGURACIÓN ----
function fillConfigForm() {
  $('cfgName').value = config.businessName;
  $('cfgWhatsapp').value = config.whatsapp || '';
  $('cfgRubro').value = config.rubro || 'otro';
  logoData = undefined;
  if (config.logo) { $('cfgLogoPreview').src = config.logo; $('cfgLogoPreview').classList.remove('hidden'); }
  renderServiceEditor(config.services);
  renderHoursEditor(config.hours);
}

function renderServiceEditor(services) {
  const box = $('serviceEditor'); box.innerHTML = '';
  services.forEach((s) => addServiceRow(s));
}
function addServiceRow(s = { id: '', name: '', duration: 30, price: 0 }) {
  const row = document.createElement('div');
  row.className = 'svc-row';
  row.dataset.id = s.id || '';
  row.innerHTML = `
    <input class="sv-name" placeholder="Nombre del servicio" value="">
    <input class="sv-dur" type="number" min="5" step="5" title="Duración (min)">
    <input class="sv-price" type="number" min="0" step="1000" title="Precio (Gs.)">
    <button class="mini danger" title="Borrar">✕</button>`;
  row.querySelector('.sv-name').value = s.name;
  row.querySelector('.sv-dur').value = s.duration;
  row.querySelector('.sv-price').value = s.price;
  row.querySelector('button').onclick = () => row.remove();
  $('serviceEditor').appendChild(row);
}
$('addServiceBtn').onclick = () => addServiceRow();

function renderHoursEditor(hours) {
  const box = $('hoursEditor'); box.innerHTML = '';
  // Mostrar de lunes a domingo
  [1, 2, 3, 4, 5, 6, 0].forEach((d) => {
    const h = hours[d] || { open: '09:00', close: '19:00', closed: false };
    const row = document.createElement('div');
    row.className = 'hours-row'; row.dataset.day = d;
    row.innerHTML = `
      <span>${DAY_NAMES[d]}</span>
      <input type="time" class="h-open" value="${h.open}">
      <input type="time" class="h-close" value="${h.close}">
      <label><input type="checkbox" class="h-closed" ${h.closed ? 'checked' : ''}> Cerrado</label>`;
    box.appendChild(row);
  });
}

$('cfgLogo').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    logoData = reader.result;
    $('cfgLogoPreview').src = logoData;
    $('cfgLogoPreview').classList.remove('hidden');
  };
  reader.readAsDataURL(file);
});
$('cfgLogoRemove').onclick = () => { logoData = null; $('cfgLogoPreview').classList.add('hidden'); $('cfgLogo').value = ''; };

$('applyRubroBtn').onclick = () => {
  const rubro = $('cfgRubro').value;
  renderServiceEditor(PRESETS[rubro].map((s) => ({ id: '', ...s })));
  $('cfgMsg').textContent = 'Servicios de ejemplo cargados. Revisalos y tocá "Guardar configuración".';
  $('cfgMsg').className = 'msg ok';
};

$('saveCfgBtn').onclick = async () => {
  const services = [...document.querySelectorAll('.svc-row')].map((row) => ({
    id: row.dataset.id || undefined,
    name: row.querySelector('.sv-name').value,
    duration: row.querySelector('.sv-dur').value,
    price: row.querySelector('.sv-price').value
  })).filter((s) => s.name.trim());
  const hours = {};
  document.querySelectorAll('.hours-row').forEach((row) => {
    hours[row.dataset.day] = {
      open: row.querySelector('.h-open').value,
      close: row.querySelector('.h-close').value,
      closed: row.querySelector('.h-closed').checked
    };
  });
  const body = {
    businessName: $('cfgName').value,
    whatsapp: $('cfgWhatsapp').value,
    rubro: $('cfgRubro').value,
    hours, services
  };
  if (logoData !== undefined) body.logo = logoData;
  try {
    const r = await api('/api/owner/settings', { method: 'POST', body: JSON.stringify(body) });
    config = r.config;
    $('cfgMsg').textContent = '¡Guardado! Los cambios ya se ven en la página de reservas.';
    $('cfgMsg').className = 'msg ok';
    $('ownerBizName').textContent = config.businessName;
    loadConfig();
  } catch (e) {
    $('cfgMsg').textContent = e.message;
    $('cfgMsg').className = 'msg';
  }
};

// ------------------------------------------------------------------ init --
loadConfig().catch((e) => { $('serviceList').innerHTML = '<p class="msg">' + e.message + '</p>'; });
