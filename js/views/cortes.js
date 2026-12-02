// Corte de inventario: conteo físico a una fecha de corte. Las diferencias contra el sistema
// quedan registradas como bajas (vencido, dañado, dañado en transporte, faltante, otro) o sobrantes,
// salen o entran al inventario a esa fecha y se ven como pérdidas en el balance.
import { q, get, can, todayStr, currentUnit, userName } from '../store.js';
import {
  registrarCorte, anularCorte, productosModulo, stockHasta, costoPromedio, TIPOS_BAJA, tipoCorteNombre, ORIGENES, r3,
} from '../domain.js';
import {
  esc, money, fdate, fdt, qty, toast, attempt, modal, askMotivo, exportCSV, printDoc, emptyRow, estadoBadge, kpi,
} from '../ui.js';

const NOMBRE = { cantina: 'CANTINA', coal: 'COAL' };

export function cortes(_p, el, modulo) {
  const render = () => {
    const rows = q('cortes', c => c.modulo === modulo).sort((a, b) => (b.fecha + b.creado_en).localeCompare(a.fecha + a.creado_en));
    const activos = rows.filter(c => c.estado === 'activo');
    const anio = todayStr().slice(0, 4);
    const delAnio = activos.filter(c => c.fecha.startsWith(anio));
    el.innerHTML = `
      <div class="card" style="margin-bottom:14px">
        <div class="row"><div><b>Corte de inventario — ${NOMBRE[modulo]}</b>
          <div class="small muted">Cuente lo que hay físicamente a la fecha de corte. Lo que falte se registra como <b>baja</b> con su motivo
          (vencido, dañado, dañado en transporte, faltante) y lo que sobre como <b>sobrante</b>. El inventario queda igual al conteo
          y las bajas aparecen como pérdida en el balance. Puede contar todo o solo los productos con novedad.</div></div>
          <span class="spacer"></span>
          <a class="btn" href="#/${modulo}/inventario">Ver inventario</a>
          ${can('ajustes') ? '<button class="primary" id="nuevo">+ Nuevo corte</button>' : ''}</div>
        ${can('ajustes') ? '' : '<p class="small muted" style="margin:8px 0 0">Registrar un corte requiere el permiso "Ajustes de inventario".</p>'}
      </div>
      <div class="grid grid-3" style="margin-bottom:14px">
        ${kpi('Último corte', activos[0] ? fdate(activos[0].fecha) : '—', activos[0] ? `Nº ${activos[0].numero}` : 'Aún no hay cortes')}
        ${kpi(`Bajas ${anio}`, money(delAnio.reduce((s, c) => s + c.total_bajas, 0)), `${delAnio.length} corte(s) en el año`)}
        ${kpi(`Sobrantes ${anio}`, money(delAnio.reduce((s, c) => s + c.total_sobrantes, 0)))}
      </div>
      <div class="card"><div class="table-wrap"><table>
        <thead><tr><th>Nº</th><th>Fecha de corte</th><th class="num">Contados</th><th>Bajas por motivo</th><th class="num">Bajas</th><th class="num">Sobrantes</th><th>Registró</th><th></th></tr></thead>
        <tbody>${rows.map(c => `<tr class="clickable ${c.estado === 'anulado' ? 'anulado' : ''}" data-id="${c.id}">
          <td>${c.numero}</td><td>${fdate(c.fecha)}</td><td class="num">${c.items.length}</td>
          <td class="small">${Object.entries(c.bajas || {}).map(([t, v]) => `${esc(tipoCorteNombre(t))} ${money(v)}`).join(' · ') || '<span class="muted">Sin bajas</span>'}</td>
          <td class="num neg">${money(c.total_bajas)}</td><td class="num">${money(c.total_sobrantes)}</td>
          <td class="small">${esc(userName(c.creado_por))}</td><td>${estadoBadge(c.estado)}</td></tr>`).join('') || emptyRow(8, 'Aún no hay cortes de inventario')}</tbody>
      </table></div></div>`;
    el.querySelector('#nuevo')?.addEventListener('click', () => corteForm(modulo, c => { render(); detalle(c, render); }));
    el.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => detalle(get('cortes', tr.dataset.id), render));
  };
  render();
}

// ---------------- Registrar un corte ----------------
function lineasBase(modulo, fecha) {
  const out = [];
  productosModulo(modulo).forEach(p => {
    out.push({ p, origen: 'convencional' });
    if (modulo === 'coal' && q('movimientos', m => m.producto_id === p.id && m.origen === 'operacional' && m.estado === 'activo').length) {
      out.push({ p, origen: 'operacional' });
    }
  });
  return out.map(l => ({ ...l, clave: `${l.p.id}|${l.origen}`, sistema: stockHasta(l.p.id, l.origen, fecha), costo: costoPromedio(l.p.id, l.origen) }));
}

function corteForm(modulo, done) {
  const hoy = todayStr();
  let fecha = hoy;
  let lineas = lineasBase(modulo, fecha);
  const opts = `<option value="">— Motivo —</option>${Object.entries(TIPOS_BAJA).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}`;
  modal({
    title: `Nuevo corte de inventario — ${NOMBRE[modulo]}`, wide: true,
    body: `
      <div class="row" style="gap:12px;align-items:flex-end;flex-wrap:wrap">
        <label class="field" style="margin:0"><span>Fecha de corte</span><input type="date" id="fecha" value="${hoy}" max="${hoy}"></label>
        <label class="field" style="margin:0;flex:1;min-width:180px"><span>Buscar producto</span><input type="search" id="buscar" placeholder="Nombre"></label>
        <label class="row small" style="gap:6px;margin-bottom:8px"><input type="checkbox" id="solo-dif"> Solo con diferencia</label>
        <button type="button" id="copiar" class="sm">Copiar existencias del sistema</button>
      </div>
      <p class="small muted">Escriba la cantidad contada. Los productos que deje en blanco no entran en el corte.
        "Copiar existencias" llena los vacíos con lo que dice el sistema, para que solo corrija lo que no cuadra.</p>
      <div class="table-wrap"><table class="corte-tabla">
        <thead><tr><th>Producto</th><th class="num">Sistema</th><th class="num">Contado</th><th class="num">Diferencia</th><th>Motivo</th><th>Nota</th></tr></thead>
        <tbody id="lineas"></tbody></table></div>
      <label class="field"><span>Observaciones del corte (opcional)</span><textarea id="notas" rows="2" placeholder="Ej.: conteo realizado por el responsable de la cantina y el oficial de servicio"></textarea></label>
      <div class="row" id="totales" style="gap:18px"></div>`,
    foot: `<button data-close>Cancelar</button><button class="primary" id="guardar">Registrar corte</button>`,
    onMount: (m, api) => {
      const tb = m.querySelector('#lineas');
      const pintar = () => {
        tb.innerHTML = lineas.map(l => `<tr data-k="${l.clave}">
          <td><b>${esc(l.p.nombre)}</b> <span class="small muted">${esc(l.p.unidad_medida)}</span>${modulo === 'coal' ? `<br><span class="badge">${ORIGENES[l.origen]}</span>` : ''}</td>
          <td class="num" data-sis><span class="solo-movil small muted">Sistema </span>${qty(l.sistema)}</td>
          <td class="num"><input type="number" inputmode="decimal" min="0" step="any" data-cont style="width:90px;text-align:right"></td>
          <td class="num" data-dif></td>
          <td><select data-tipo disabled>${opts}</select></td>
          <td><input type="text" data-nota placeholder="Detalle" style="min-width:120px"></td></tr>`).join('') || emptyRow(6, 'No hay productos activos');
        tb.querySelectorAll('input,select').forEach(i => i.addEventListener('input', recalcular));
        recalcular();
      };
      const leer = () => [...tb.querySelectorAll('tr[data-k]')].map(tr => {
        const l = lineas.find(x => x.clave === tr.dataset.k);
        return { l, tr, contado: tr.querySelector('[data-cont]').value, tipo: tr.querySelector('[data-tipo]').value, nota: tr.querySelector('[data-nota]').value };
      });
      const recalcular = () => {
        const txt = m.querySelector('#buscar').value.trim().toLowerCase();
        const soloDif = m.querySelector('#solo-dif').checked;
        let bajas = 0, sobr = 0, contados = 0;
        leer().forEach(({ l, tr, contado }) => {
          const td = tr.querySelector('[data-dif]'), sel = tr.querySelector('[data-tipo]');
          const dif = contado === '' ? null : r3(+contado - l.sistema);
          if (contado !== '') contados++;
          td.innerHTML = dif == null ? '' : dif === 0 ? '<span class="muted">0</span>'
            : `<b class="${dif < 0 ? 'neg' : 'pos'}">${dif > 0 ? '+' : ''}${qty(dif)}</b><br><span class="small muted">${money(dif * l.costo)}</span>`;
          sel.disabled = !(dif < 0);
          if (sel.disabled) sel.value = '';
          tr.classList.toggle('falta-motivo', dif < 0 && !sel.value);
          tr.classList.toggle('con-dif', !!dif);
          if (dif < 0) bajas += -dif * l.costo; else if (dif > 0) sobr += dif * l.costo;
          tr.style.display = (!txt || l.p.nombre.toLowerCase().includes(txt)) && (!soloDif || dif) ? '' : 'none';
        });
        m.querySelector('#totales').innerHTML = `<span>Contados: <b>${contados}</b></span>
          <span>Bajas: <b class="neg">${money(bajas)}</b></span><span>Sobrantes: <b>${money(sobr)}</b></span>`;
      };
      m.querySelector('#buscar').oninput = recalcular;
      m.querySelector('#solo-dif').onchange = recalcular;
      m.querySelector('#fecha').onchange = e => {
        const f = e.target.value;
        if (!f || f > hoy) { e.target.value = fecha; return toast('La fecha de corte no puede ser futura.', true); }
        const antes = Object.fromEntries(leer().map(x => [x.l.clave, x]));
        fecha = f;
        lineas = lineasBase(modulo, fecha);
        pintar();
        leer().forEach(({ l, tr }) => {
          const a = antes[l.clave];
          if (!a) return;
          tr.querySelector('[data-cont]').value = a.contado;
          tr.querySelector('[data-nota]').value = a.nota;
        });
        recalcular();
        leer().forEach(({ l, tr }) => { const a = antes[l.clave]; const s = tr.querySelector('[data-tipo]'); if (a && !s.disabled) s.value = a.tipo; });
        recalcular();
      };
      m.querySelector('#copiar').onclick = () => {
        leer().forEach(({ l, tr, contado }) => { if (contado === '') tr.querySelector('[data-cont]').value = l.sistema; });
        recalcular();
      };
      m.querySelector('#guardar').onclick = () => {
        const datos = leer().filter(x => x.contado !== '');
        const sinMotivo = datos.filter(x => r3(+x.contado - x.l.sistema) < 0 && !x.tipo);
        if (sinMotivo.length) return toast(`Indique el motivo de la baja de ${sinMotivo.map(x => x.l.p.nombre).join(', ')}.`, true);
        const c = attempt(() => registrarCorte({
          modulo, fecha, notas: m.querySelector('#notas').value,
          lineas: datos.map(x => ({ producto_id: x.l.p.id, origen: x.l.origen, contado: x.contado, tipo: x.tipo, nota: x.nota })),
        }));
        if (c) { toast(`Corte Nº ${c.numero} registrado; inventario actualizado`); api.close(); done(c); }
      };
      pintar();
    },
  });
}

// ---------------- Detalle, acta y anulación ----------------
function detalle(c, done) {
  const api = modal({
    title: `Corte de inventario Nº ${c.numero} — ${NOMBRE[c.modulo]}`, wide: true,
    body: `
      <p>Fecha de corte <b>${fdate(c.fecha)}</b> · ${c.items.length} producto(s) contados · ${estadoBadge(c.estado)}</p>
      ${tablaItems(c)}
      ${resumenHTML(c)}
      ${c.notas ? `<p><b>Observaciones:</b> ${esc(c.notas)}</p>` : ''}
      <p class="small muted">Registrado por ${esc(userName(c.creado_por))} · ${fdt(c.creado_en)}${c.estado === 'anulado' ? ` · <b class="neg">Anulado: ${esc(c.motivo)}</b>` : ''}</p>`,
    foot: `<button id="csv">Exportar Excel</button><button id="imp">Imprimir acta</button>
      ${c.estado === 'activo' && can('anular') ? '<button class="danger" id="anular">Anular corte</button>' : ''}<button data-close>Cerrar</button>`,
    onMount: m => {
      m.querySelector('#imp').onclick = () => printDoc(acta(c));
      m.querySelector('#csv').onclick = () => exportCSV(`corte_${c.modulo}_${c.numero}_${c.fecha}`, [
        ['Corte Nº', 'Fecha de corte', 'Producto', 'Unidad', 'Origen', 'Sistema', 'Contado', 'Diferencia', 'Motivo', 'Nota', 'Costo unitario', 'Valor diferencia', 'Estado'],
        ...c.items.map(i => [c.numero, fdate(c.fecha), i.nombre, i.unidad_medida, ORIGENES[i.origen], i.sistema, i.contado, i.diferencia,
          tipoCorteNombre(i.tipo), i.nota, i.costo, i.valor, c.estado]),
      ]);
      m.querySelector('#anular')?.addEventListener('click', async () => {
        const motivo = await askMotivo('Anular corte de inventario');
        if (motivo && attempt(() => (anularCorte(c.id, motivo), true))) { toast('Corte anulado; el inventario volvió a como estaba'); api.close(); done(); }
      });
    },
  });
}

function tablaItems(c) {
  const coal = c.modulo === 'coal';
  return `<div class="table-wrap"><table>
    <thead><tr><th>Producto</th>${coal ? '<th>Origen</th>' : ''}<th class="num">Sistema</th><th class="num">Contado</th><th class="num">Diferencia</th><th>Motivo</th><th class="num">Valor</th></tr></thead>
    <tbody>${c.items.map(i => `<tr><td>${esc(i.nombre)} <span class="small muted">${esc(i.unidad_medida)}</span>${i.nota ? `<br><span class="small muted">${esc(i.nota)}</span>` : ''}</td>
      ${coal ? `<td>${ORIGENES[i.origen]}</td>` : ''}<td class="num">${qty(i.sistema)}</td><td class="num">${qty(i.contado)}</td>
      <td class="num">${i.diferencia ? `<b class="${i.diferencia < 0 ? 'neg' : 'pos'}">${i.diferencia > 0 ? '+' : ''}${qty(i.diferencia)}</b>` : '0'}</td>
      <td>${esc(tipoCorteNombre(i.tipo)) || '<span class="muted">Cuadra</span>'}</td><td class="num">${i.valor ? money(i.valor) : ''}</td></tr>`).join('')}</tbody>
  </table></div>`;
}

function resumenHTML(c) {
  return `<table style="max-width:420px;margin-top:10px"><tbody>
    ${Object.entries(c.bajas || {}).map(([t, v]) => `<tr><td>Bajas — ${esc(tipoCorteNombre(t))}</td><td class="num">${money(v)}</td></tr>`).join('')}
    <tr class="total"><td>Total bajas (pérdida)</td><td class="num">${money(c.total_bajas)}</td></tr>
    <tr><td>Sobrantes</td><td class="num">${money(c.total_sobrantes)}</td></tr>
    <tr class="total"><td>Efecto neto en el inventario</td><td class="num">${money(c.total_sobrantes - c.total_bajas)}</td></tr>
  </tbody></table>`;
}

function acta(c) {
  const un = currentUnit();
  return `<div class="doc-head"><h1>${esc(un.nombre)}</h1><b>ACTA DE CORTE DE INVENTARIO Nº ${c.numero} — ${NOMBRE[c.modulo]}</b><br>
    Fecha de corte: ${fdate(c.fecha)}${c.estado === 'anulado' ? ` · <b>ANULADA: ${esc(c.motivo)}</b>` : ''}<br>
    <span class="small">Registrada por ${esc(userName(c.creado_por))} el ${fdt(c.creado_en)} · Generada ${fdt(new Date().toISOString())}</span></div>
    <p>Se realizó el conteo físico de los productos relacionados y se compararon con las existencias del sistema a la fecha de corte.
    Las diferencias se registran como bajas o sobrantes y el inventario queda igual a lo contado.</p>
    <h2>Conteo</h2>${tablaItems(c)}
    <h2>Resumen</h2>${resumenHTML(c)}
    ${c.notas ? `<p><b>Observaciones:</b> ${esc(c.notas)}</p>` : ''}
    <div class="firmas"><div>Responsable del inventario</div><div>Realizó el conteo</div><div>Aprobó</div></div>`;
}
