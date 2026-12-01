// Libro de ingreso de víveres (COAL). Reemplaza el libro físico de la guardia: quien está de
// guardia verifica la factura contra lo que llega, anota lo recibido y las novedades, y firma
// con el dedo. Al firmar, lo recibido entra al inventario. Un solo registro: el ingreso ES la compra.
import { q, get, can, todayStr, currentUnit, userName } from '../store.js';
import {
  registrarCompra, anularCompra, productosModulo, contenidoSello, guardarFirmante, cambiarEstadoFirmante, tarifas,
} from '../domain.js';
import {
  esc, money, fdate, fdt, qty, toast, attempt, modal, askMotivo, exportCSV, printDoc, rangeBar, bindRange, periodo,
  lineEditor, emptyRow, estadoBadge, kpi, sha256Hex, huellaPin, nuevaSal, padFirma, svgFirma,
} from '../ui.js';
import { productoForm, proveedorForm, ultimoPrecio } from './common.js';

const st = { tipo: 'mes', d1: periodo('mes')[0], d2: periodo('mes')[1] };
const nombreFirmante = f => [f.grado, f.nombre].filter(Boolean).join(' ');
// Descripción corta del dispositivo desde el que se registra (p. ej. "Android · Chrome").
function dispositivo() {
  const ua = navigator.userAgent;
  const so = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iPod/i.test(ua) ? 'iPhone/iPad' : /Mac OS X/i.test(ua) ? 'Mac' : /Windows/i.test(ua) ? 'Windows' : 'Otro';
  const nav = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
  const app = matchMedia('(display-mode: standalone)').matches || navigator.standalone ? ' (app instalada)' : '';
  return `${so} · ${nav}${app}`;
}
const ahoraLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

// ¿El sello sigue coincidiendo con el contenido del registro?
async function selloValido(c) {
  if (!c.recepcion) return null;
  const txt = contenidoSello({ fecha: c.fecha, proveedor_id: c.proveedor_id, documento: c.documento, items: c.items, firmante_id: c.recepcion.firmante_id, fecha_hora: c.recepcion.fecha_hora, firma: c.recepcion.firma });
  return (await sha256Hex(txt)) === c.recepcion.sello;
}

export function libro(_p, el) {
  const render = () => {
    const firmantes = q('firmantes').sort((a, b) => nombreFirmante(a).localeCompare(nombreFirmante(b)));
    const activos = firmantes.filter(f => f.estado === 'activo');
    const rows = q('compras', c => c.modulo === 'coal' && c.fecha >= st.d1 && c.fecha <= st.d2)
      .sort((a, b) => (b.recepcion?.fecha_hora || b.fecha + b.creado_en).localeCompare(a.recepcion?.fecha_hora || a.fecha + a.creado_en));
    const firmados = rows.filter(c => c.recepcion && c.estado === 'activo');
    const conNovedad = firmados.filter(c => c.items.some(i => i.novedad));
    const exige = tarifas().reglas.recepcion_guardia;
    const puede = can('coal.recibir');

    el.innerHTML = `
      <div class="card" style="margin-bottom:14px">
        <div class="row">${rangeBar(st)}<span class="spacer"></span>
          <button id="csv">Exportar Excel</button><button id="imp">Imprimir libro</button>
          ${puede ? `<button class="primary" id="nuevo" ${activos.length ? '' : 'disabled'}>+ Registrar ingreso</button>` : ''}</div>
        <p class="small muted" style="margin:8px 0 0">${exige
          ? 'Las compras de víveres <b>solo</b> entran al inventario cuando la guardia las registra aquí y firma.'
          : 'Registro opcional: la regla "Exigir firma de la guardia" está apagada en <a href="#/coal/tarifas">Tarifas y reglas</a>, así que también se pueden registrar compras sin firma.'}
          ${puede && !activos.length ? '<br><b class="neg">No hay firmantes activos: el administrador debe registrarlos abajo.</b>' : ''}</p>
      </div>
      <div class="grid grid-3" style="margin-bottom:14px">
        ${kpi('Ingresos firmados', String(firmados.length), `${money(firmados.reduce((s, c) => s + (c.total_recibido ?? c.total), 0))} recibidos`)}
        ${kpi('Con novedad', String(conNovedad.length), 'Faltantes, averías u otras diferencias')}
        ${kpi('Sin firma de recepción', String(rows.filter(c => !c.recepcion && c.estado === 'activo').length), 'Compras registradas sin el libro')}
      </div>
      <div class="card"><div class="table-wrap"><table>
        <thead><tr><th>Nº</th><th>Recibido</th><th>Proveedor</th><th>Factura</th><th>Víveres</th><th class="num">Valor recibido</th><th>Recibió</th><th>Firma</th><th>Sello</th><th></th></tr></thead>
        <tbody>${rows.map(c => `<tr class="clickable ${c.estado === 'anulado' ? 'anulado' : ''}" data-id="${c.id}">
          <td>${c.numero}</td>
          <td class="small" style="white-space:nowrap">${c.recepcion ? fdt(c.recepcion.fecha_hora) : fdate(c.fecha)}</td>
          <td>${esc(get('proveedores', c.proveedor_id)?.nombre || '—')}</td><td>${esc(c.documento || '—')}</td>
          <td class="small">${esc(c.items.map(i => `${qty(i.recibida ?? i.cantidad)} ${i.nombre}`).join(', ')).slice(0, 90)}
            ${c.items.some(i => i.novedad) ? '<br><span class="badge warn">Con novedad</span>' : ''}</td>
          <td class="num"><b>${money(c.total_recibido ?? c.total)}</b></td>
          <td class="small">${c.recepcion ? `${esc(c.recepcion.firmante)}<br><span class="muted">Cuenta: ${esc(userName(c.creado_por))}</span>` : '<span class="muted">Sin firma</span>'}</td>
          <td>${c.recepcion ? svgFirma(c.recepcion.firma, 34) : ''}</td>
          <td data-sello="${c.id}">${c.recepcion ? '<span class="small muted">…</span>' : '—'}</td>
          <td>${estadoBadge(c.estado)}</td></tr>`).join('') || emptyRow(10)}</tbody>
      </table></div></div>
      ${can('admin') ? firmantesHTML(firmantes) : ''}`;

    bindRange(el, st, render);
    el.querySelector('#nuevo')?.addEventListener('click', () => ingresoForm(render));
    el.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => detalle(get('compras', tr.dataset.id), render));
    el.querySelector('#csv').onclick = () => exportCSV(`libro_ingreso_viveres_${st.d1}_${st.d2}`, [
      ['Nº', 'Fecha factura', 'Recibido (fecha y hora)', 'Proveedor', 'Factura', 'Víver', 'Unidad', 'Facturado', 'Recibido', 'Precio unitario', 'Valor recibido', 'Novedad', 'Recibió', 'Cuenta que registró', 'Dispositivo', 'Estado'],
      ...rows.flatMap(c => c.items.map(i => [c.numero, fdate(c.fecha), c.recepcion ? fdt(c.recepcion.fecha_hora) : '', get('proveedores', c.proveedor_id)?.nombre || '', c.documento,
        i.nombre, i.unidad_medida, i.cantidad, i.recibida ?? i.cantidad, i.precio, (i.recibida ?? i.cantidad) * i.precio, i.novedad || '', c.recepcion?.firmante || '', userName(c.creado_por), c.recepcion?.dispositivo || '', c.estado])),
    ]);
    el.querySelector('#imp').onclick = () => printDoc(libroImpreso(rows));
    if (can('admin')) bindFirmantes(el, render);

    // Verificación de los sellos (asíncrona)
    rows.filter(c => c.recepcion).forEach(async c => {
      const ok = await selloValido(c);
      const td = el.querySelector(`[data-sello="${c.id}"]`);
      if (td) td.innerHTML = ok ? '<span class="badge ok" title="El registro no ha cambiado desde que se firmó">✔ Íntegro</span>' : '<span class="badge bad" title="El registro cambió después de firmarse">⚠ Alterado</span>';
    });
  };
  render();
}

// ---------------- Registrar un ingreso (la guardia) ----------------
function ingresoForm(done) {
  const provs = q('proveedores', p => p.estado === 'activo').sort((a, b) => a.nombre.localeCompare(b.nombre));
  const firmantes = q('firmantes', f => f.estado === 'activo').sort((a, b) => nombreFirmante(a).localeCompare(nombreFirmante(b)));
  let editor, pad;
  modal({
    title: 'Registrar ingreso de víveres',
    wide: true,
    body: `
      <div class="form-grid">
        <label class="field"><span>Fecha de la factura</span><input type="date" id="fecha" value="${todayStr()}"></label>
        <label class="field"><span>Recibido (fecha y hora)</span><input type="datetime-local" id="fh" value="${ahoraLocal()}"></label>
        <label class="field"><span>Proveedor</span><div class="row"><select id="prov" style="flex:1"><option value="">Sin proveedor</option>${provs.map(p => `<option value="${p.id}">${esc(p.nombre)}</option>`).join('')}</select><button type="button" id="np">+</button></div></label>
        <label class="field"><span>Número de factura</span><input id="doc" required></label>
      </div>
      <h3 style="margin:14px 0 4px">Víveres</h3>
      <p class="small muted" style="margin:0 0 6px">Escriba lo que dice la factura. En <b>Recibida</b> anote lo que realmente llegó (vacío = igual a lo facturado); si es distinto, explique en <b>Novedad</b>. Al inventario entra lo recibido.</p>
      <div id="lines"></div>
      <div class="total-recibido small" id="tot"></div>
      <h3 style="margin:16px 0 6px">Firma de quien recibe</h3>
      <div class="form-grid">
        <label class="field"><span>Recibe (de guardia)</span><select id="firmante"><option value="">Seleccione…</option>${firmantes.map(f => `<option value="${f.id}">${esc(nombreFirmante(f))}</option>`).join('')}</select></label>
        <label class="field"><span>PIN personal</span><input type="password" id="pin" inputmode="numeric" autocomplete="off"></label>
        <div class="full" id="pad"></div>
      </div>
      <p class="small muted">Al firmar, el registro queda sellado: si después alguien cambia cantidades, precios o la firma, el libro lo mostrará como alterado.</p>`,
    foot: `<button data-close>Cancelar</button><button class="primary lg" id="ok">Firmar y registrar ingreso</button>`,
    onMount: (m, api) => {
      const prov = m.querySelector('#prov');
      const pintarTotal = () => {
        const filas = editor.get();
        const fac = filas.reduce((s, r) => s + (+r.cantidad || 0) * (+r.precio || 0), 0);
        const rec = filas.reduce((s, r) => s + (r.recibida === '' || r.recibida === undefined ? +r.cantidad || 0 : +r.recibida || 0) * (+r.precio || 0), 0);
        m.querySelector('#tot').innerHTML = fac ? `Facturado ${money(fac)} · <b>Recibido ${money(rec)}</b>${rec !== fac ? ` · <span class="neg">Diferencia ${money(fac - rec)}</span>` : ''}` : '';
      };
      editor = lineEditor(m.querySelector('#lines'), {
        productos: productosModulo('coal'),
        onChange: pintarTotal,
        cols: {
          precio: 'Precio unitario', recepcion: true, defaultPrecio: pid => ultimoPrecio(pid, prov.value),
          crear: () => productoForm(null, 'coal', (np, costo) => { if (np) editor.agregar(np, costo); }, { enCompra: true }),
        },
      });
      pad = padFirma(m.querySelector('#pad'));
      m.querySelector('#np').onclick = () => proveedorForm(null, p => { prov.insertAdjacentHTML('beforeend', `<option value="${p.id}">${esc(p.nombre)}</option>`); prov.value = p.id; });
      m.querySelector('#ok').onclick = async e => {
        const b = e.target;
        if (b.disabled) return;
        const doc = m.querySelector('#doc').value.trim();
        const fid = m.querySelector('#firmante').value;
        const pin = m.querySelector('#pin').value;
        const fh = m.querySelector('#fh').value;
        if (!doc) return toast('Indique el número de la factura.', true);
        if (!editor.get().some(r => +r.cantidad > 0)) return toast('Agregue los víveres de la factura.', true);
        if (!fid) return toast('Seleccione quién recibe.', true);
        if (!pin) return toast('Escriba el PIN de quien recibe.', true);
        if (pad.vacia()) return toast('Falta la firma: firme en el recuadro con el dedo.', true);
        if (!fh) return toast('Indique la fecha y hora de recepción.', true);
        b.disabled = true;
        try {
          const f = get('firmantes', fid);
          if (await huellaPin(pin, f.pin_sal) !== f.pin_huella) { toast('PIN incorrecto.', true); return; }
          const datos = {
            modulo: 'coal', proveedor_id: prov.value || null, fecha: m.querySelector('#fecha').value || todayStr(), documento: doc,
            items: editor.get().filter(r => +r.cantidad > 0),
          };
          const recepcion = { firmante_id: fid, fecha_hora: new Date(fh).toISOString(), firma: pad.svgPath(), dispositivo: dispositivo() };
          recepcion.sello = await sha256Hex(contenidoSello({ ...datos, ...recepcion }));
          const c = attempt(() => registrarCompra({ ...datos, recepcion }));
          if (!c) return;
          api.close(); toast(`Ingreso #${c.numero} firmado; víveres cargados al inventario`); done();
        } finally { b.disabled = false; }
      };
    },
  });
}

// ---------------- Detalle de un ingreso ----------------
function detalle(c, done) {
  const pr = get('proveedores', c.proveedor_id);
  const api = modal({
    title: `${c.recepcion ? 'Ingreso' : 'Compra'} #${c.numero}`,
    wide: true,
    body: `
      <p>${esc(pr?.nombre || 'Sin proveedor')} · Factura <b>${esc(c.documento || '—')}</b> del ${fdate(c.fecha)}</p>
      <div class="table-wrap"><table><thead><tr><th>Víver</th><th class="num">Facturado</th><th class="num">Recibido</th><th class="num">Precio</th><th class="num">Valor recibido</th><th>Novedad</th></tr></thead>
      <tbody>${c.items.map(i => `<tr><td>${esc(i.nombre)}</td><td class="num">${qty(i.cantidad)} ${esc(i.unidad_medida)}</td>
        <td class="num ${(i.recibida ?? i.cantidad) !== i.cantidad ? 'neg' : ''}"><b>${qty(i.recibida ?? i.cantidad)}</b></td><td class="num">${money(i.precio)}</td>
        <td class="num">${money((i.recibida ?? i.cantidad) * i.precio)}</td><td class="small">${esc(i.novedad || '')}</td></tr>`).join('')}
        <tr class="total"><td colspan="4">Total facturado ${money(c.total)} · recibido</td><td class="num">${money(c.total_recibido ?? c.total)}</td><td></td></tr></tbody></table></div>
      ${c.recepcion ? `<div class="firma-detalle"><div>Recibió: <b>${esc(c.recepcion.firmante)}</b><br><span class="small muted">${fdt(c.recepcion.fecha_hora)}</span>
        <br><span class="small muted">Registrado desde la cuenta <b>${esc(userName(c.creado_por))}</b>${c.recepcion.dispositivo ? ` · ${esc(c.recepcion.dispositivo)}` : ''}</span></div>
        ${svgFirma(c.recepcion.firma, 90)}<div class="small" id="sello-det">Verificando sello…</div></div>` : '<p class="small muted">Esta compra se registró sin firma de recepción.</p>'}
      <p class="small muted">Registrado en la app por ${esc(userName(c.creado_por))} · ${fdt(c.creado_en)}${c.estado === 'anulado' ? ` · <b class="neg">Anulado: ${esc(c.motivo)}</b>` : ''}</p>`,
    foot: `<button id="imp">Imprimir</button>${c.estado === 'activo' && can('anular') ? '<button class="danger" id="anular">Anular</button>' : ''}<button class="primary" data-close>Cerrar</button>`,
    onMount: m => {
      m.querySelector('#imp').onclick = () => printDoc(libroImpreso([c]));
      m.querySelector('#anular')?.addEventListener('click', async () => {
        const motivo = await askMotivo('Anular ingreso');
        if (motivo && attempt(() => (anularCompra(c.id, motivo), true))) { toast('Ingreso anulado; inventario restituido'); api.close(); done(); }
      });
      if (c.recepcion) selloValido(c).then(ok => {
        const d = m.querySelector('#sello-det');
        if (d) d.innerHTML = ok ? `<span class="badge ok">✔ Íntegro</span> <span class="muted">El registro no ha cambiado desde que se firmó.</span>`
          : `<span class="badge bad">⚠ Alterado</span> <span class="neg">El registro cambió después de firmarse.</span>`;
      });
    },
  });
}

// ---------------- Formato impreso del libro ----------------
function libroImpreso(rows) {
  const un = currentUnit();
  return `<div class="doc-head"><h1>${esc(un.nombre)}</h1><b>LIBRO DE INGRESO DE VÍVERES — COAL</b><br>
    ${rows.length > 1 ? `Periodo: ${fdate(st.d1)} al ${fdate(st.d2)}` : ''}<br><span class="small">Generado ${fdt(new Date().toISOString())}</span></div>
    ${rows.map(c => `<div class="libro-reg">
      <div><b>Nº ${c.numero}</b> · Recibido ${c.recepcion ? fdt(c.recepcion.fecha_hora) : fdate(c.fecha)} · ${esc(get('proveedores', c.proveedor_id)?.nombre || 'Sin proveedor')} · Factura ${esc(c.documento || '—')} del ${fdate(c.fecha)}${c.estado === 'anulado' ? ` · <b>ANULADO: ${esc(c.motivo)}</b>` : ''}</div>
      <table><thead><tr><th>Víver</th><th>Facturado</th><th>Recibido</th><th>Novedad</th></tr></thead>
      <tbody>${c.items.map(i => `<tr><td>${esc(i.nombre)}</td><td>${qty(i.cantidad)} ${esc(i.unidad_medida)}</td><td>${qty(i.recibida ?? i.cantidad)} ${esc(i.unidad_medida)}</td><td>${esc(i.novedad || '')}</td></tr>`).join('')}</tbody></table>
      <div class="libro-firma">${c.recepcion ? `${svgFirma(c.recepcion.firma, 50)}<div>${esc(c.recepcion.firmante)}<br><span class="small">Recibió · cuenta ${esc(userName(c.creado_por))}${c.recepcion.dispositivo ? ' · ' + esc(c.recepcion.dispositivo) : ''} · sello ${esc(c.recepcion.sello.slice(0, 12))}</span></div>` : '<i>Sin firma de recepción</i>'}</div>
    </div>`).join('') || '<p>Sin registros en el periodo.</p>'}`;
}

// ---------------- Firmantes (solo el administrador) ----------------
function firmantesHTML(firmantes) {
  return `<div class="card"><div class="card-head"><div><h3>Firmantes de guardia</h3>
    <div class="small muted">Personal que puede recibir y firmar el ingreso de víveres. No necesitan cuenta en la app: cada uno firma con su PIN personal.</div></div>
    <button class="primary" id="nuevo-firmante">+ Agregar firmante</button></div>
    <div class="table-wrap"><table><thead><tr><th>Firmante</th><th>Estado</th><th></th></tr></thead>
    <tbody>${firmantes.map(f => `<tr class="${f.estado === 'activo' ? '' : 'anulado'}"><td>${esc(nombreFirmante(f))}</td><td>${f.estado === 'activo' ? '<span class="badge ok">Activo</span>' : '<span class="badge">Inactivo</span>'}</td>
      <td style="white-space:nowrap"><button class="sm" data-editar-f="${f.id}">Editar / cambiar PIN</button> <button class="sm ghost" data-estado-f="${f.id}">${f.estado === 'activo' ? 'Desactivar' : 'Activar'}</button></td></tr>`).join('') || emptyRow(3, 'Aún no hay firmantes')}</tbody></table></div></div>`;
}

function bindFirmantes(el, render) {
  el.querySelector('#nuevo-firmante').onclick = () => firmanteForm(null, render);
  el.querySelectorAll('[data-editar-f]').forEach(b => b.onclick = () => firmanteForm(get('firmantes', b.dataset.editarF), render));
  el.querySelectorAll('[data-estado-f]').forEach(b => b.onclick = () => { if (attempt(() => (cambiarEstadoFirmante(b.dataset.estadoF), true))) render(); });
}

function firmanteForm(f, done) {
  modal({
    title: f ? 'Editar firmante' : 'Agregar firmante',
    body: `<form id="ff" class="form-grid">
      <label class="field"><span>Grado</span><input name="grado" value="${esc(f?.grado || '')}" placeholder="MA2, S1, TK…"></label>
      <label class="field"><span>Apellido y nombre</span><input name="nombre" required value="${esc(f?.nombre || '')}"></label>
      <label class="field"><span>${f ? 'Nuevo PIN (vacío = conservar)' : 'PIN personal'}</span><input name="pin" type="password" inputmode="numeric" minlength="4" ${f ? '' : 'required'} autocomplete="new-password"></label>
      <label class="field"><span>Repita el PIN</span><input name="pin2" type="password" inputmode="numeric" autocomplete="new-password"></label>
      <p class="small muted full" style="margin:0">El PIN lo conoce solo quien firma (mínimo 4 dígitos). La app no lo guarda: guarda una huella para comprobarlo.</p>
    </form>`,
    foot: '<button data-close>Cancelar</button><button class="primary" id="ok">Guardar</button>',
    onMount: (m, api) => m.querySelector('#ok').onclick = async e => {
      const fm = m.querySelector('#ff');
      if (!fm.reportValidity()) return;
      if (fm.pin.value && !/^[0-9]{4,}$/.test(fm.pin.value)) return toast('El PIN debe tener al menos 4 dígitos.', true);
      if (fm.pin.value !== fm.pin2.value) return toast('Los dos PIN no coinciden.', true);
      e.target.disabled = true;
      let datos = { id: f?.id || null, grado: fm.grado.value, nombre: fm.nombre.value };
      if (fm.pin.value) { const sal = nuevaSal(); datos = { ...datos, pin_sal: sal, pin_huella: await huellaPin(fm.pin.value, sal) }; }
      e.target.disabled = false;
      if (!attempt(() => guardarFirmante(datos))) return;
      api.close(); toast('Firmante guardado'); done();
    },
  });
}
