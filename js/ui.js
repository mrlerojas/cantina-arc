// Utilidades de interfaz compartidas.
import { todayStr, addDays } from './store.js';
import { fmtQty, ORIGENES } from './domain.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = n => (n < 0 ? '-$' : '$') + Math.abs(Math.round(Number(n) || 0)).toLocaleString('es-CO');
export const fdate = s => (s ? s.split('-').reverse().join('/') : '');
export const fdt = iso => {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' + d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
};
export const qty = fmtQty;
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function toast(msg, bad = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.textContent = msg;
  document.getElementById('toast-root').appendChild(t);
  setTimeout(() => t.remove(), bad ? 4500 : 2600);
}

export function clearToasts() {
  document.getElementById('toast-root').innerHTML = '';
}

// Ejecuta una acción mostrando el error como aviso en lugar de romper la vista.
export function attempt(fn) {
  try { return fn(); } catch (e) { console.error(e); toast(e.message || String(e), true); return undefined; }
}

export function modal({ title, body, foot = '', wide = false, onMount }) {
  const root = document.getElementById('modal-root');
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-head"><h2>${title}</h2><button class="ghost icon-btn" data-close aria-label="Cerrar">✕</button></div>
      <div class="modal-body">${body}</div>
      ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
    </div>`;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  back.addEventListener('click', e => { if (e.target === back || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  root.appendChild(back);
  const el = back.querySelector('.modal');
  const api = { el, close };
  onMount && onMount(el, api);
  const first = el.querySelector('input:not([type=hidden]):not([readonly]), select, textarea');
  if (first && window.matchMedia('(min-width: 700px)').matches) first.focus();
  return api;
}

export function askMotivo(titulo = 'Motivo de la anulación') {
  return new Promise(resolve => {
    modal({
      title: titulo,
      body: `<label class="field"><span>Motivo (queda registrado en auditoría)</span><textarea id="motivo" required></textarea></label>`,
      foot: `<button data-close>Cancelar</button><button class="primary danger-fill" id="ok">Confirmar</button>`,
      onMount: (el, m) => {
        el.querySelector('#ok').onclick = () => {
          const v = el.querySelector('#motivo').value.trim();
          if (!v) return toast('Debe indicar un motivo.', true);
          m.close(); resolve(v);
        };
        el.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => resolve(null)));
      },
    });
  });
}

export function printDoc(html) {
  const area = document.getElementById('print-area');
  area.innerHTML = `<div class="doc">${html}</div>`;
  setTimeout(() => window.print(), 50);
}

// CSV con separador ';' y BOM para que Excel en español lo abra correctamente.
export function exportCSV(filename, rows) {
  const cell = v => {
    if (typeof v === 'number') return String(Math.round(v * 1000) / 1000).replace('.', ',');
    const s = String(v ?? '');
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '﻿' + rows.map(r => r.map(cell).join(';')).join('\r\n');
  download(filename.endsWith('.csv') ? filename : filename + '.csv', csv, 'text/csv;charset=utf-8');
}

export function download(filename, content, type = 'application/octet-stream') {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

// ---------- Selector de periodo ----------
export function periodo(tipo, base = todayStr()) {
  const [y, m, d] = base.split('-').map(Number);
  if (tipo === 'hoy') return [base, base];
  if (tipo === 'semana') {
    const w = (new Date(y, m - 1, d).getDay() + 6) % 7; // lunes = 0
    return [addDays(base, -w), addDays(base, 6 - w)];
  }
  if (tipo === 'mes') {
    const last = new Date(y, m, 0).getDate();
    return [`${y}-${String(m).padStart(2, '0')}-01`, `${y}-${String(m).padStart(2, '0')}-${last}`];
  }
  return [base, base];
}

export function rangeBar(st) {
  const b = (k, l) => `<button class="${st.tipo === k ? 'on' : ''}" data-rango="${k}">${l}</button>`;
  return `
    <div class="row">
      <div class="seg">${b('hoy', 'Día')}${b('semana', 'Semana')}${b('mes', 'Mes')}${b('rango', 'Rango')}</div>
      <input type="date" id="rg-d1" value="${st.d1}" style="width:auto">
      <span class="muted">a</span>
      <input type="date" id="rg-d2" value="${st.d2}" style="width:auto">
    </div>`;
}

export function bindRange(root, st, rerender) {
  root.querySelectorAll('[data-rango]').forEach(btn => btn.onclick = () => {
    st.tipo = btn.dataset.rango;
    if (st.tipo !== 'rango') [st.d1, st.d2] = periodo(st.tipo, todayStr());
    rerender();
  });
  const d1 = root.querySelector('#rg-d1'), d2 = root.querySelector('#rg-d2');
  const ch = () => {
    st.tipo = 'rango'; st.d1 = d1.value || st.d1; st.d2 = d2.value || st.d2;
    if (st.d2 < st.d1) st.d2 = st.d1;
    rerender();
  };
  d1.onchange = ch; d2.onchange = ch;
}

// ---------- Editor de líneas (compras, recetas, consumos, operacionales) ----------
// cols: { precio: 'Precio unitario', origen: true, stock: 'convencional' }
export function lineEditor(container, { productos, rows = [], cols = {}, onChange }) {
  const state = rows.length ? rows.map(r => ({ ...r })) : [{ producto_id: '', cantidad: '', precio: '', origen: 'convencional' }];
  // Selector de producto con búsqueda: se escribe parte del nombre (sin importar tildes ni el orden de las palabras).
  const etiqueta = p => p ? `${p.nombre} (${p.unidad_medida})` : '';
  const porId = id => productos.find(p => p.id === id);
  const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const render = () => {
    container.innerHTML = `
      <div class="table-wrap"><table class="lines">
        <thead><tr><th>Producto</th><th style="width:110px">Cantidad</th>
          ${cols.precio ? `<th style="width:130px">${cols.precio}</th>` : ''}
          ${cols.recepcion ? '<th style="width:110px">Recibida</th><th style="min-width:150px">Novedad</th>' : ''}
          ${cols.origen ? '<th style="width:140px">Origen</th>' : ''}
          ${cols.precio ? '<th class="num">Subtotal</th>' : ''}
          ${cols.info ? '<th class="num">Disponible</th>' : ''}
          <th></th></tr></thead>
        <tbody>${state.map((r, i) => `
          <tr data-i="${i}">
            <td class="combo"><input data-buscar autocomplete="off" placeholder="Escriba para buscar…" value="${esc(etiqueta(porId(r.producto_id)))}"></td>
            <td><input type="number" step="any" min="0" inputmode="decimal" data-k="cantidad" value="${r.cantidad}"></td>
            ${cols.precio ? `<td><input type="number" step="any" min="0" inputmode="decimal" data-k="precio" value="${r.precio}"></td>` : ''}
            ${cols.recepcion ? `<td><input type="number" step="any" min="0" inputmode="decimal" data-k="recibida" value="${r.recibida ?? ''}" placeholder="= facturada"></td>
              <td><input data-k="novedad" value="${esc(r.novedad || '')}" placeholder="Faltante, avería…"></td>` : ''}
            ${cols.origen ? `<td><select data-k="origen">${Object.entries(ORIGENES).map(([k, v]) => `<option value="${k}" ${r.origen === k ? 'selected' : ''}>${v}</option>`).join('')}</select></td>` : ''}
            ${cols.precio ? `<td class="num" data-sub>${money((+r.cantidad || 0) * (+r.precio || 0))}</td>` : ''}
            ${cols.info ? `<td class="num small muted" data-info>${r.producto_id ? cols.info(r) : ''}</td>` : ''}
            <td><button class="ghost sm" data-del title="Quitar">✕</button></td>
          </tr>`).join('')}</tbody>
        ${cols.precio ? `<tfoot><tr class="total"><td colspan="${2 + (cols.precio ? 1 : 0) + (cols.recepcion ? 2 : 0) + (cols.origen ? 1 : 0)}">Total</td><td class="num" data-total>${money(total())}</td><td></td></tr></tfoot>` : ''}
      </table></div>
      <div class="row" style="margin-top:8px"><button class="sm" data-add>+ Agregar producto</button>
        ${cols.crear ? '<button class="sm" data-crear>✚ Crear producto nuevo</button>' : ''}</div>`;
    container.querySelector('[data-crear]')?.addEventListener('click', () => cols.crear());
    container.querySelector('[data-add]').onclick = () => { state.push({ producto_id: '', cantidad: '', precio: '', origen: 'convencional' }); render(); };
    container.querySelectorAll('tr[data-i]').forEach(tr => {
      const i = +tr.dataset.i;
      tr.querySelector('[data-del]').onclick = () => { state.splice(i, 1); if (!state.length) state.push({ producto_id: '', cantidad: '', precio: '', origen: 'convencional' }); render(); };
      const refrescar = () => {
        const sub = tr.querySelector('[data-sub]');
        if (sub) sub.textContent = money((+state[i].cantidad || 0) * (+state[i].precio || 0));
        const inf = tr.querySelector('[data-info]');
        if (inf) inf.textContent = state[i].producto_id ? cols.info(state[i]) : '';
        const t = container.querySelector('[data-total]');
        if (t) t.textContent = money(total());
        onChange && onChange(state);
      };
      const elegir = id => {
        state[i].producto_id = id;
        if (id && cols.defaultPrecio && !state[i].precio) {
          state[i].precio = cols.defaultPrecio(id) || '';
          const pi = tr.querySelector('[data-k=precio]'); if (pi) pi.value = state[i].precio;
        }
        refrescar();
      };
      tr.querySelectorAll('[data-k]').forEach(inp => {
        const ev = inp.tagName === 'SELECT' ? 'change' : 'input';
        inp.addEventListener(ev, () => { state[i][inp.dataset.k] = inp.value; refrescar(); });
      });
      buscador(tr.querySelector('[data-buscar]'), {
        opciones: texto => {
          const pal = norm(texto).split(/\s+/).filter(Boolean);
          return productos.filter(p => { const n = norm(etiqueta(p)); return pal.every(w => n.includes(w)); }).slice(0, 40);
        },
        etiqueta, actual: () => porId(state[i].producto_id),
        alElegir: p => { elegir(p ? p.id : ''); if (p) tr.querySelector('[data-k=cantidad]')?.focus(); },
      });
    });
  };
  const total = () => state.reduce((s, r) => s + (+r.cantidad || 0) * (+r.precio || 0), 0);
  render();
  // Añade a la lista un producto recién creado y lo deja seleccionado en una fila
  // (la primera que esté vacía, o una nueva).
  const agregar = (p, precio = '', cantidad = '') => {
    if (!productos.some(x => x.id === p.id)) { productos.push(p); productos.sort((a, b) => a.nombre.localeCompare(b.nombre)); }
    let fila = state.find(r => !r.producto_id);
    if (!fila) { fila = { producto_id: '', cantidad: '', precio: '', origen: 'convencional' }; state.push(fila); }
    fila.producto_id = p.id;
    if (precio) fila.precio = precio;
    if (cantidad) fila.cantidad = cantidad;
    render();
    onChange && onChange(state);
    const tr = container.querySelector(`tr[data-i="${state.indexOf(fila)}"]`);
    tr?.querySelector('[data-k=cantidad]')?.focus();
  };
  return { get: () => state.filter(r => r.producto_id), total, agregar, set: rows => { state.splice(0, state.length, ...rows); render(); onChange && onChange(state); } };
}

// Lista desplegable que filtra mientras se escribe. Se dibuja fija en pantalla para que
// no la recorte la tabla con desplazamiento ni la ventana modal.
function buscador(inp, { opciones, etiqueta, actual, alElegir }) {
  let lista = null, items = [], activo = 0;
  const cerrar = () => { lista?.remove(); lista = null; window.removeEventListener('scroll', reubicar, true); };
  const reubicar = e => {
    if (!lista) return;
    if (e && lista.contains(e.target)) return;
    const r = inp.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) return cerrar();
    const abajo = innerHeight - r.bottom, alto = Math.min(260, Math.max(abajo, r.top) - 12);
    Object.assign(lista.style, { left: r.left + 'px', width: Math.max(r.width, 240) + 'px', maxHeight: alto + 'px' });
    if (abajo >= Math.min(260, r.top)) { lista.style.top = r.bottom + 2 + 'px'; lista.style.bottom = ''; }
    else { lista.style.bottom = innerHeight - r.top + 2 + 'px'; lista.style.top = ''; }
  };
  const pintar = () => {
    lista.innerHTML = items.length
      ? items.map((p, k) => `<div class="combo-op ${k === activo ? 'on' : ''}" data-k="${k}">${esc(etiqueta(p))}</div>`).join('')
      : '<div class="combo-vacio">Sin coincidencias</div>';
    lista.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  const abrir = () => {
    const texto = inp.value === etiqueta(actual()) ? '' : inp.value;
    items = opciones(texto); activo = 0;
    if (!lista) {
      lista = document.createElement('div'); lista.className = 'combo-lista';
      lista.addEventListener('pointerdown', e => {
        e.preventDefault();
        const op = e.target.closest('[data-k]'); if (!op) return;
        const p = items[+op.dataset.k]; inp.value = etiqueta(p); cerrar(); alElegir(p);
      });
      document.body.appendChild(lista);
      window.addEventListener('scroll', reubicar, true);
    }
    pintar(); reubicar();
  };
  inp.addEventListener('focus', () => { inp.select(); abrir(); });
  inp.addEventListener('input', abrir);
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); if (!lista) return abrir();
      activo = (activo + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(items.length, 1); pintar();
    } else if (e.key === 'Enter') {
      if (!lista) return; e.preventDefault();
      const p = items[activo]; if (!p) return;
      inp.value = etiqueta(p); cerrar(); alElegir(p);
    } else if (e.key === 'Escape' && lista) { e.stopPropagation(); inp.value = etiqueta(actual()); cerrar(); }
  });
  inp.addEventListener('blur', () => {
    cerrar();
    if (!inp.value.trim()) { if (actual()) alElegir(null); return; }
    // Si escribió y no eligió: si hay una sola coincidencia se toma; si no, vuelve al producto anterior.
    if (inp.value !== etiqueta(actual())) {
      const r = opciones(inp.value);
      if (r.length === 1) { inp.value = etiqueta(r[0]); alElegir(r[0]); } else inp.value = etiqueta(actual());
    }
  });
}

// Redimensiona una foto a JPEG de 320px para no llenar el almacenamiento local.
export function readImage(file, size = 320) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, size / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.78));
    };
    img.onerror = reject;
    img.src = url;
  });
}

export function thumb(p) {
  if (p?.foto && p.foto.startsWith('data:')) return `<img src="${p.foto}" alt="">`;
  return esc(p?.foto || '📦');
}

export function emptyRow(cols, msg = 'Sin registros') {
  return `<tr><td colspan="${cols}" class="empty">${msg}</td></tr>`;
}

export function estadoBadge(e) {
  if (e === 'activo') return '<span class="badge ok">Activo</span>';
  if (e === 'anulado') return '<span class="badge bad">Anulado</span>';
  if (e === 'historico') return '<span class="badge">Histórico</span>';
  if (e === 'eliminado') return '<span class="badge bad">Eliminado</span>';
  return `<span class="badge">${esc(e)}</span>`;
}

export function kpi(label, value, sub = '') {
  return `<div class="card kpi"><div class="label">${label}</div><div class="value">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
}

// ---------- Huellas (SHA-256 / PBKDF2) para el libro de ingreso ----------
const _b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const _deB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const nuevaSal = () => _b64(crypto.getRandomValues(new Uint8Array(16)));
export async function sha256Hex(texto) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export async function huellaPin(pin, sal) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(pin)), 'PBKDF2', false, ['deriveBits']);
  return _b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: _deB64(sal), iterations: 120000 }, k, 256));
}

// Recuadro para firmar con el dedo o el mouse. El trazo se guarda como un camino SVG pequeño
// (coordenadas en un lienzo de 300 × 120), que se puede mostrar e imprimir sin perder calidad.
export function padFirma(contenedor) {
  contenedor.innerHTML = `<div class="firma-pad"><canvas></canvas><span class="firma-guia">Firme aquí</span></div>
    <button type="button" class="ghost sm" data-borrar-firma>Borrar firma</button>`;
  const cv = contenedor.querySelector('canvas'), guia = contenedor.querySelector('.firma-guia');
  const W = 300, H = 120;
  let trazos = [], actual = null;
  const ajustar = () => {
    const r = cv.getBoundingClientRect();
    cv.width = Math.max(1, Math.round(r.width * devicePixelRatio)); cv.height = Math.max(1, Math.round(r.height * devicePixelRatio));
    dibujar();
  };
  const dibujar = () => {
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.lineWidth = 2.2 * cv.width / W; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#14264a';
    const sx = cv.width / W, sy = cv.height / H;
    trazos.forEach(t => { ctx.beginPath(); t.forEach(([x, y], i) => (i ? ctx.lineTo(x * sx, y * sy) : ctx.moveTo(x * sx, y * sy))); if (t.length === 1) ctx.lineTo(t[0][0] * sx + 0.1, t[0][1] * sy); ctx.stroke(); });
    guia.hidden = trazos.length > 0;
  };
  const punto = e => { const r = cv.getBoundingClientRect(); return [Math.round(((e.clientX - r.left) / r.width) * W), Math.round(((e.clientY - r.top) / r.height) * H)]; };
  cv.addEventListener('pointerdown', e => { e.preventDefault(); cv.setPointerCapture(e.pointerId); actual = [punto(e)]; trazos.push(actual); dibujar(); });
  cv.addEventListener('pointermove', e => {
    if (!actual) return;
    const p = punto(e), u = actual[actual.length - 1];
    if (Math.abs(p[0] - u[0]) + Math.abs(p[1] - u[1]) >= 2) { actual.push(p); dibujar(); }
  });
  const fin = () => { actual = null; };
  cv.addEventListener('pointerup', fin); cv.addEventListener('pointercancel', fin);
  contenedor.querySelector('[data-borrar-firma]').onclick = () => { trazos = []; dibujar(); };
  new ResizeObserver(ajustar).observe(cv);
  return {
    vacia: () => trazos.reduce((s, t) => s + t.length, 0) < 6,
    svgPath: () => trazos.map(t => 'M' + t.map(([x, y]) => `${x} ${y}`).join('L')).join(''),
  };
}

export const svgFirma = (path, alto = 48) => path
  ? `<svg class="firma-svg" viewBox="0 0 300 120" style="height:${alto}px" aria-label="Firma"><path d="${esc(path)}" fill="none" stroke="#14264a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  : '';
