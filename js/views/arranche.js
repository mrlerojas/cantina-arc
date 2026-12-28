// Arranche por persona (COAL): quién comió cada día y cuánto le corresponde pagar.
// Vista de mes (como la planilla CONTROL ARRANCHE) y vista de día (cómoda en el celular).
import { q, can, currentUnit, todayStr, addDays } from '../store.js';
import {
  personalCoal, guardarPersona, arrancheDia, marcarArranche, aportesArranche, cobroArranche, tarifasArranche, tarifaPersona,
  nombrePersona, marcaModalidad, eliminarPersona, diasConMarca, llenarArranche, esFinDeSemana, MARCAS, tiposPersonal, nombreTipo as nombreTipoRaw, ordenTipo, cuentaComo, MODALIDADES,
  esAusencia, novedadActual, novedadEn, saltarAlLlenar, marcasPersona, modalidadEn,
} from '../domain.js';
import { esc, money, fdate, toast, attempt, modal, exportCSV, printDoc, emptyRow, kpi } from '../ui.js';

// Los nombres de grupo los escribe la unidad: se escapan al mostrarlos.
const nombreTipo = t => esc(nombreTipoRaw(t));

const CICLO = ['', 'C', 'M', 'A'];
const DIAS = ['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá'];

// Periodo de arranche: del 25 de un mes al 24 del siguiente (se puede cambiar).
export function periodoArranche(base = todayStr()) {
  const [y, m, d] = base.split('-').map(Number);
  const ini = new Date(y, m - 1 - (d < 25 ? 1 : 0), 25);
  const f = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const fin = new Date(ini.getFullYear(), ini.getMonth() + 1, 24);
  return [f(ini), f(fin)];
}

const st = { vista: matchMedia('(max-width: 760px)').matches ? 'dia' : 'mes', fecha: todayStr(), d1: null, d2: null, verRetirados: false };

export function arranche(params, el) {
  if (!st.d1) [st.d1, st.d2] = periodoArranche();
  if (params.f) { st.fecha = params.f; st.vista = 'dia'; if (params.f < st.d1 || params.f > st.d2) [st.d1, st.d2] = periodoArranche(params.f); }
  const opera = can('coal.operar');

  // Un toque en una casilla. En un día de permiso, vacaciones o comisión se pide confirmación.
  const marcarAMano = (f, pid, m) => {
    const p = personalCoal({ eliminados: true }).find(x => x.id === pid);
    const nov = m && novedadEn(p, f);
    if (nov && !confirm(`${nombrePersona(p)} está en ${nov.modalidad} desde el ${fdate(nov.desde)}.\n\n¿Marcarle ${MARCAS[m].toLowerCase()} (${m}) el ${fdate(f)} igual? Quedará en la auditoría.`)) return;
    if (attempt(() => marcarArranche(f, { [pid]: m }, { forzar: !!nov }))) render();
  };

  const render = () => {
    const scroll = el.querySelector('.arr-wrap')?.scrollLeft;
    const dias = []; for (let f = st.d1; f <= st.d2 && dias.length < 62; f = addDays(f, 1)) dias.push(f);
    const cobro = cobroArranche(st.d1, st.d2);
    // Activos, más los retirados que arrancharon en el periodo (para no perder sus días).
    const conMarca = new Set(cobro.map(c => c.persona.id));
    // Activos, más retirados y eliminados que arrancharon en el periodo (sus días anteriores se conservan).
    const pers = personalCoal({ eliminados: true }).filter(p => p.estado === 'activo' || conMarca.has(p.id));
    const total = cobro.reduce((s, c) => s + c.valor, 0);
    const porCuenta = { tripulacion: 0, militares: 0, civiles: 0 }; cobro.forEach(c => { porCuenta[cuentaComo(c.persona.tipo)] += c.valor; });

    el.innerHTML = `
      <div class="card" style="margin-bottom:14px"><div class="row">
        <div class="seg"><button data-vista="mes" class="${st.vista === 'mes' ? 'on' : ''}">Mes</button><button data-vista="dia" class="${st.vista === 'dia' ? 'on' : ''}">Día</button></div>
        <label class="field"><span>Periodo desde</span><input type="date" id="d1" value="${st.d1}"></label>
        <label class="field"><span>hasta</span><input type="date" id="d2" value="${st.d2}"></label>
        <span class="spacer"></span>
        ${opera ? '<button id="agregar" class="primary">➕ Agregar persona</button><button id="llenarvarios">📅 Llenar varios días</button>' : ''}
        <button id="personal">👥 Personal (${pers.filter(p => p.estado === 'activo').length})</button>
        <button id="cobro">💵 Cobro por persona</button>
        ${can('admin') || opera ? '<a class="btn" href="#/coal/importar">📥 Importar Excel</a>' : ''}
      </div></div>
      <div class="grid grid-4" style="margin-bottom:14px">
        ${kpi('Total arranche del periodo', money(total), `${cobro.length} personas con marcas`)}
        ${kpi('Tripulación', money(porCuenta.tripulacion))}
        ${kpi('Militares', money(porCuenta.militares), 'Externos, aspirantes y grupos que se suman aquí')}
        ${kpi('Civiles', money(porCuenta.civiles))}
      </div>
      ${!pers.length ? `<div class="card"><p>No hay personal en la lista de arranche.</p>
        <div class="row">${opera ? '<button class="primary" id="agregar0">➕ Agregar persona</button>' : ''}<a class="btn" href="#/coal/importar">📥 Importar desde la planilla de Excel</a></div></div>`
        : st.vista === 'mes' ? mesHTML(pers, dias, cobro) : diaHTML(pers)}`;

    const wrap = el.querySelector('.arr-wrap'); if (wrap && scroll) wrap.scrollLeft = scroll;
    el.querySelectorAll('[data-vista]').forEach(b => b.onclick = () => { st.vista = b.dataset.vista; render(); });
    el.querySelector('#d1').onchange = e => { st.d1 = e.target.value || st.d1; if (st.d2 < st.d1) st.d2 = addDays(st.d1, 30); render(); };
    el.querySelector('#d2').onchange = e => { st.d2 = e.target.value < st.d1 ? st.d1 : e.target.value; render(); };
    el.querySelector('#personal').onclick = () => listaPersonal(render);
    el.querySelector('#cobro').onclick = () => cobroModal(cobro, total);
    el.querySelector('#agregar0')?.addEventListener('click', () => personaForm(null, render));
    el.querySelector('#agregar')?.addEventListener('click', () => personaForm(null, render));
    el.querySelector('#llenarvarios')?.addEventListener('click', () => llenarModal(null, render));
    el.querySelectorAll('[data-llenar]').forEach(b => b.onclick = () => llenarModal(b.dataset.llenar, render));
    el.querySelectorAll('[data-persona]').forEach(a => a.onclick = e => { e.preventDefault(); personaForm(personalCoal({ eliminados: true }).find(p => p.id === a.dataset.persona), render); });

    // Celdas del mes: cada toque pasa a la siguiente marca (vacío → C → M → A → vacío).
    el.querySelectorAll('[data-cel]').forEach(b => b.onclick = () => {
      if (!opera) return toast('Solo quien opera COAL puede marcar el arranche.', true);
      const [pid, f] = b.dataset.cel.split('|');
      const sig = CICLO[(CICLO.indexOf(b.dataset.m) + 1) % CICLO.length];
      marcarAMano(f, pid, sig);
    });
    el.querySelectorAll('[data-irdia]').forEach(b => b.onclick = () => { st.fecha = b.dataset.irdia; st.vista = 'dia'; render(); });

    // Vista de día
    if (st.vista === 'dia' && pers.length) {
      const setF = f => { st.fecha = f; if (f < st.d1 || f > st.d2) [st.d1, st.d2] = periodoArranche(f); render(); };
      el.querySelector('#fecha').onchange = e => e.target.value && setF(e.target.value);
      el.querySelector('#prev').onclick = () => setF(addDays(st.fecha, -1));
      el.querySelector('#next').onclick = () => setF(addDays(st.fecha, 1));
      el.querySelector('#hoy').onclick = () => setF(todayStr());
      el.querySelectorAll('[data-marca]').forEach(b => b.onclick = () => {
        if (!opera) return;
        const [pid, m] = b.dataset.marca.split('|');
        const actual = arrancheDia(st.fecha)?.marcas?.[pid] || '';
        marcarAMano(st.fecha, pid, actual === m ? '' : m);
      });
      el.querySelector('#llenar')?.addEventListener('click', () => {
        const ya = arrancheDia(st.fecha)?.marcas || {};
        const cambios = {};
        pers.filter(p => p.estado === 'activo' && !saltarAlLlenar(p, st.fecha)).forEach(p => { const m = marcaModalidad(modalidadEn(p, st.fecha)); if (m && !ya[p.id]) cambios[p.id] = m; });
        if (!Object.keys(cambios).length) return toast('No hay nadie más para marcar según su modalidad.');
        if (attempt(() => marcarArranche(st.fecha, cambios))) { toast(`${Object.keys(cambios).length} personas marcadas; ajuste las novedades.`); render(); }
      });
      el.querySelector('#copiar')?.addEventListener('click', () => {
        const ant = arrancheDia(addDays(st.fecha, -1))?.marcas || {};
        // No se copia a quien ese día está de permiso, vacaciones o comisión.
        const activos = new Set(pers.filter(p => p.estado === 'activo' && !saltarAlLlenar(p, st.fecha)).map(p => p.id));
        const cambios = Object.fromEntries(Object.entries(ant).filter(([pid]) => activos.has(pid)));
        if (!Object.keys(cambios).length) return toast('El día anterior no tiene marcas.', true);
        if (attempt(() => marcarArranche(st.fecha, cambios))) { toast('Marcas copiadas del día anterior.'); render(); }
      });
      el.querySelector('#limpiar')?.addEventListener('click', () => {
        const ya = arrancheDia(st.fecha)?.marcas || {};
        if (!Object.keys(ya).length || !confirm(`¿Quitar todas las marcas del ${fdate(st.fecha)}?`)) return;
        if (attempt(() => marcarArranche(st.fecha, Object.fromEntries(Object.keys(ya).map(k => [k, '']))))) render();
      });
    }
  };

  function mesHTML(pers, dias, cobro) {
    const marcas = Object.fromEntries(dias.map(f => [f, arrancheDia(f)?.marcas || {}]));
    const porP = Object.fromEntries(cobro.map(c => [c.persona.id, c]));
    const tipos = Object.keys(tiposPersonal()).filter(tp => pers.some(p => p.tipo === tp));
    const cab = dias.map(f => { const d = new Date(f + 'T12:00'); const w = d.getDay(); return `<th class="arr-d ${w === 0 || w === 6 ? 'fds' : ''}" data-irdia="${f}" title="Ver el día ${fdate(f)}">${DIAS[w]}<br>${d.getDate()}</th>`; }).join('');
    const filas = tipos.map(tp => `<tr class="arr-grupo"><td colspan="${dias.length + 5}">${nombreTipo(tp)}</td></tr>` + pers.filter(p => p.tipo === tp).map(p => {
      const c = porP[p.id];
      return `<tr><td class="arr-n"><a href="#" data-persona="${p.id}">${esc(nombrePersona(p))}</a><div class="small muted">${p.estado === 'activo' ? esc(p.modalidad || '') + desdeTxt(p) : p.estado === 'eliminado' ? 'ELIMINADO' : 'RETIRADO'}${opera && p.estado === 'activo' ? ` <button class="ghost sm arr-todo" data-llenar="${p.id}" title="Marcar todo el periodo">📅 todo el mes</button>` : ''}</div></td>
        ${dias.map(f => { const m = marcas[f][p.id] || ''; const nov = !m && novedadEn(p, f); return `<td class="arr-c"><button data-cel="${p.id}|${f}" data-m="${m}" class="mk mk-${m || 'x'}${nov ? ' mk-nov' : ''}" ${nov ? `title="${esc(nov.modalidad)}"` : ''}>${m || (nov ? nov.modalidad[0] : '·')}</button></td>`; }).join('')}
        <td class="num">${c?.C || ''}</td><td class="num">${c?.M || ''}</td><td class="num">${c?.A || ''}</td><td class="num"><b>${c ? money(c.valor) : ''}</b></td></tr>`;
    }).join('')).join('');
    const pie = dias.map(f => { const a = aportesArranche(f); return `<td class="num small">${a ? a.personas : ''}</td>`; }).join('');
    const pieV = dias.map(f => { const a = aportesArranche(f); return `<td class="num small">${a ? Math.round(a.total / 1000) + 'k' : ''}</td>`; }).join('');
    return `<div class="card"><p class="small muted" style="margin-top:0">Toque una casilla para cambiar la marca: <b>C</b> completo · <b>M</b> medio · <b>A</b> una comida · vacío no arranchó. Toque el día para verlo en lista.</p>
      <div class="table-wrap arr-wrap"><table class="arr-tabla">
        <thead><tr><th class="arr-n">Personal</th>${cab}<th class="num">C</th><th class="num">M</th><th class="num">A</th><th class="num">Valor</th></tr></thead>
        <tbody>${filas}</tbody>
        <tfoot><tr><td class="arr-n">Personas</td>${pie}<td colspan="4"></td></tr><tr><td class="arr-n">Valor del día</td>${pieV}<td colspan="3"></td><td class="num"><b>${money(cobro.reduce((s, c) => s + c.valor, 0))}</b></td></tr></tfoot>
      </table></div></div>`;
  }

  function diaHTML(pers) {
    const f = st.fecha;
    const marcas = arrancheDia(f)?.marcas || {};
    const a = aportesArranche(f);
    const ta = tarifasArranche();
    const tipos = Object.keys(tiposPersonal()).filter(tp => pers.some(p => p.tipo === tp));
    return `<div class="card">
      <div class="row" style="margin-bottom:10px">
        <button id="prev" class="icon-btn">‹</button><input type="date" id="fecha" value="${f}" style="width:auto"><button id="next" class="icon-btn">›</button>
        <button id="hoy" class="sm">Hoy</button>
        <span class="muted">${new Date(f + 'T12:00').toLocaleDateString('es-CO', { weekday: 'long' })}</span>
        <span class="spacer"></span>
        <b>${a ? `${a.personas} personas · ${money(a.total)}` : 'Sin marcas'}</b>
      </div>
      ${opera ? `<div class="row" style="margin-bottom:10px">
        <button id="llenar" class="primary sm">Llenar según modalidad</button><button id="copiar" class="sm">Copiar día anterior</button><button id="limpiar" class="sm ghost">Quitar marcas</button>
        <a class="btn sm" href="#/coal/dia?f=${f}">Registro diario →</a></div>` : ''}
      ${tipos.map(tp => `<h3 style="margin:14px 0 6px">${nombreTipo(tp)}</h3><div class="arr-lista">
        ${pers.filter(p => p.tipo === tp).map(p => { const m = marcas[p.id] || ''; return `<div class="arr-item ${m ? 'on' : ''}">
          <div><a href="#" data-persona="${p.id}">${esc(nombrePersona(p))}</a><div class="small muted">${esc(p.modalidad || '')}${desdeTxt(p)}${m ? ' · ' + money(tarifaPersona(p, m, ta)) : ''}</div></div>
          <div class="seg">${Object.keys(MARCAS).map(k => `<button data-marca="${p.id}|${k}" class="${m === k ? 'on' : ''}" title="${MARCAS[k]}" ${opera ? '' : 'disabled'}>${k}</button>`).join('')}</div>
        </div>`; }).join('')}</div>`).join('')}
    </div>`;
  }

  render();
}

// ---------------- Personal ----------------
function listaPersonal(done) {
  const opera = can('coal.operar');
  const ta = tarifasArranche();
  const pintar = m => {
    const todos = personalCoal({ todos: true });
    m.querySelector('.modal-body').innerHTML = `
      ${opera ? '<div class="row" style="margin-bottom:10px"><button class="primary sm" id="nuevo">➕ Agregar persona</button></div>' : ''}
      <div class="table-wrap"><table><thead><tr><th>Nombre</th><th>Categoría</th><th>Modalidad</th><th class="num">C / M / A</th><th>Estado</th></tr></thead>
      <tbody>${todos.map(p => `<tr class="${p.estado === 'activo' ? '' : 'anulado'}"><td><a href="#" data-ed="${p.id}">${esc(nombrePersona(p))}</a></td><td>${nombreTipo(p.tipo)}</td><td>${esc(p.modalidad)}</td>
        <td class="num small">${Object.keys(MARCAS).map(k => money(tarifaPersona(p, k, ta)) + (p.tarifas?.[k] != null ? '*' : '')).join(' / ')}</td><td>${p.estado === 'activo' ? 'Activo' : 'Retirado'}</td></tr>`).join('') || emptyRow(5)}</tbody></table></div>
      <p class="small muted">* tarifa propia de la persona. Las demás salen de <a href="#/coal/tarifas">Tarifas y reglas</a>. Retire a quien ya no arranche: sus días anteriores se conservan.</p>`;
    m.querySelector('#nuevo')?.addEventListener('click', () => personaForm(null, () => { pintar(m); done(); }));
    m.querySelectorAll('[data-ed]').forEach(a => a.onclick = e => { e.preventDefault(); personaForm(todos.find(p => p.id === a.dataset.ed), () => { pintar(m); done(); }); });
  };
  modal({ title: 'Personal del arranche', body: '', wide: true, onMount: m => pintar(m) });
}

// "desde el 20/12" junto a la modalidad de quien está de permiso, vacaciones o comisión.
const desdeTxt = p => {
  const a = novedadActual(p); if (!a) return '';
  return ` desde ${fdate(a.desde).slice(0, 5)}` + (a.hasta ? ` hasta ${fdate(a.hasta).slice(0, 5)}${a.hasta < todayStr() ? ` (terminó; ya ${esc(a.vuelve || 'COMPLETO')})` : `, luego ${esc(a.vuelve || 'COMPLETO')}`}` : '');
};

function personaForm(p, done) {
  const opera = can('coal.operar');
  const dis = opera ? '' : 'disabled';
  modal({
    title: p ? 'Editar persona' : 'Agregar persona',
    body: `<form id="pf" class="stack"><div class="form-grid">
      <label class="field"><span>Grado</span><input name="grado" value="${esc(p?.grado || '')}" ${dis}></label>
      <label class="field"><span>Apellidos y nombres</span><input name="nombre" value="${esc(p?.nombre || '')}" required ${dis}></label>
      <label class="field"><span>Categoría</span><select name="tipo" ${dis}>${Object.entries(tiposPersonal()).map(([k, l]) => `<option value="${k}" ${p?.tipo === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <label class="field"><span>Modalidad</span><select name="modalidad" ${dis}>${[...new Set([...MODALIDADES, p?.modalidad].filter(Boolean))].map(m => `<option ${p?.modalidad === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>
      <div class="full" id="nov"></div>
      ${Object.entries(MARCAS).map(([k, l]) => `<label class="field"><span>Tarifa propia ${l.toLowerCase()} (${k})</span><input type="number" min="0" name="t_${k}" value="${p?.tarifas?.[k] ?? ''}" placeholder="La de su categoría" ${dis}></label>`).join('')}
      <label class="field"><span>Estado</span><select name="estado" ${dis}><option value="activo">Activo</option><option value="retirado" ${p?.estado === 'retirado' ? 'selected' : ''}>Retirado (ya no arrancha)</option>${p?.estado === 'eliminado' ? '<option value="eliminado" selected>Eliminado (se conservan sus días anteriores)</option>' : ''}</select></label>
    </div></form>`,
    foot: opera ? `${p && p.estado !== 'eliminado' ? '<button class="danger" id="eliminar" style="margin-right:auto">🗑 Eliminar</button>' : ''}<button data-close>Cancelar</button><button class="primary" id="ok">Guardar</button>` : '<button data-close>Cerrar</button>',
    onMount: m => {
      // Novedad: desde qué fecha deja de arranchar (o desde cuándo vuelve).
      const f0 = m.querySelector('#pf'); const nov = m.querySelector('#nov');
      const abierta = novedadActual(p);
      const pintarNov = () => {
        const mod = f0.modalidad.value;
        if (esAusencia(mod)) {
          const misma = abierta && abierta.modalidad === mod;
          const v = f0.novedad_desde?.value || (misma ? abierta.desde : todayStr());
          const h = f0.novedad_hasta ? f0.novedad_hasta.value : (misma ? abierta.hasta || '' : '');
          const vu = f0.vuelve?.value || abierta?.vuelve || (p && !esAusencia(p.modalidad) ? p.modalidad : 'COMPLETO');
          const qs = p ? marcasPersona(p.id, v, h || null) : [];
          nov.innerHTML = `<div class="card" style="background:var(--navy-soft);border:0;margin:0"><div class="form-grid">
            <label class="field"><span>En ${esc(mod)} desde</span><input type="date" name="novedad_desde" value="${v}" ${dis}></label>
            <label class="field"><span>Término (último día, opcional)</span><input type="date" name="novedad_hasta" value="${h}" min="${v}" ${dis}></label>
            <label class="field"><span>Al terminar vuelve a</span><select name="vuelve" ${dis}>${['COMPLETO', 'MEDIO'].map(x => `<option ${x === vu ? 'selected' : ''}>${x}</option>`).join('')}</select></label></div>
            <p class="small" style="margin:6px 0 0">${h ? `Del ${fdate(v)} al ${fdate(h)} no se le marca ni se le cobra arranche; desde el ${fdate(addDays(h, 1))} vuelve a ${esc(vu)} y sus días se pueden marcar normalmente.` : 'Desde ese día no se le marca ni se le cobra arranche, hasta que se ponga el término o se cambie su modalidad.'}${qs.length ? ` <b>Se le quitarán ${qs.length} marca(s) ya puestas (${money(qs.reduce((s, x) => s + x.valor, 0))})</b>: ${qs.map(x => `${fdate(x.fecha).slice(0, 5)} ${x.marca}`).join(', ')}.` : ''}</p></div>`;
          nov.querySelectorAll('input, select').forEach(i => { i.onchange = pintarNov; });
        } else if (abierta && (!abierta.hasta || abierta.hasta >= todayStr())) {
          nov.innerHTML = `<div class="card" style="background:var(--navy-soft);border:0;margin:0">
            <label class="field"><span>Vuelve a arranchar desde</span><input type="date" name="regreso" value="${f0.regreso?.value || todayStr()}" ${dis}></label>
            <p class="small muted" style="margin:6px 0 0">Estuvo en ${esc(abierta.modalidad)} desde el ${fdate(abierta.desde)}. Los días anteriores al regreso siguen sin cobro.</p></div>`;
        } else nov.innerHTML = '';
      };
      f0.modalidad.addEventListener('change', pintarNov); pintarNov();
      m.querySelector('#eliminar')?.addEventListener('click', () => {
        const n = diasConMarca(p.id), fut = diasConMarca(p.id, { futuros: true });
        if (!confirm(`¿Eliminar a ${nombrePersona(p)} de la lista de arranche?\n\nSus días anteriores (${n - fut}) se conservan en el cobro, los partes y el balance.` + (fut ? `\nSe quitarán sus marcas de ${fut} día(s) posteriores a hoy.` : ''))) return;
        if (attempt(() => (eliminarPersona(p.id), true))) { m.querySelector('[data-close]').click(); toast('Persona eliminada'); done(); }
      });
      m.querySelector('#ok')?.addEventListener('click', () => {
      const f = m.querySelector('#pf');
      if (f.novedad_desde && p) {
        const qs = marcasPersona(p.id, f.novedad_desde.value, f.novedad_hasta.value || null);
        if (qs.length && !confirm(`${nombrePersona(p)} pasa a ${f.modalidad.value} desde el ${fdate(f.novedad_desde.value)}.\n\nSe le quitarán ${qs.length} marca(s) de arranche por ${money(qs.reduce((s, x) => s + x.valor, 0))}. ¿Continuar?`)) return;
      }
      const r = attempt(() => guardarPersona({
        id: p?.id, grado: f.grado.value, nombre: f.nombre.value, tipo: f.tipo.value, modalidad: f.modalidad.value, estado: f.estado.value, orden: p?.orden,
        tarifas: Object.fromEntries(Object.keys(MARCAS).map(k => [k, f['t_' + k].value])),
        novedad_desde: f.novedad_desde?.value, novedad_hasta: f.novedad_hasta?.value, vuelve: f.vuelve?.value, regreso: f.regreso?.value,
      }));
      if (r) { m.querySelector('[data-close]').click(); toast(r.quitadas ? `Persona guardada; se quitaron ${r.quitadas} marca(s) por ${money(r.valorQuitado)}` : 'Persona guardada'); done(); }
      });
    },
  });
}

// ---------------- Llenar varios días ----------------
// Copia un tipo de arranche a todo el periodo (o a las fechas elegidas), para todos o para una persona.
function llenarModal(personaId, done) {
  const pers = personalCoal();
  const p = personaId ? pers.find(x => x.id === personaId) : null;
  const marcaP = p ? marcaModalidad(p.modalidad) : '';
  modal({
    title: p ? `Marcar varios días — ${esc(nombrePersona(p))}` : 'Llenar varios días',
    body: `<form id="lf" class="stack"><div class="form-grid">
      <label class="field"><span>Personal</span><select name="quien">
        <option value="">Todo el personal activo (${pers.length})</option>
        ${pers.map(x => `<option value="${x.id}" ${x.id === personaId ? 'selected' : ''}>${esc(nombrePersona(x))} — ${esc(x.modalidad)}</option>`).join('')}</select></label>
      <label class="field"><span>Marca</span><select name="marca">
        <option value="modalidad" ${p && !marcaP ? '' : 'selected'}>Según su modalidad (COMPLETO → C, MEDIO → M)</option>
        ${Object.entries(MARCAS).map(([k, l]) => `<option value="${k}" ${p && !marcaP && k === 'C' ? 'selected' : ''}>${k} — ${l}</option>`).join('')}
        <option value="">Quitar las marcas</option></select></label>
      <label class="field"><span>Desde</span><input type="date" name="desde" value="${st.d1}"></label>
      <label class="field"><span>Hasta</span><input type="date" name="hasta" value="${st.d2}"></label>
    </div>
    <label class="check"><input type="checkbox" name="fds"> Incluir sábados y domingos</label>
    <label class="check"><input type="checkbox" name="sobre"> Reemplazar las marcas que ya existan (si no, solo se llenan las casillas vacías)</label>
    <p class="small muted" id="resumen" style="margin:0"></p></form>`,
    foot: '<button data-close>Cancelar</button><button class="primary" id="ok">Aplicar</button>',
    onMount: m => {
      const f = m.querySelector('#lf');
      const leer = () => ({ desde: f.desde.value, hasta: f.hasta.value, personas: f.quien.value ? [f.quien.value] : null, marca: f.marca.value, finesDeSemana: f.fds.checked, sobrescribir: f.sobre.checked });
      const resumen = () => {
        const x = leer(); let n = 0;
        for (let d = x.desde; d && x.hasta && d <= x.hasta && n < 93; d = addDays(d, 1)) if (x.finesDeSemana || !esFinDeSemana(d)) n++;
        m.querySelector('#resumen').textContent = `${n} día(s) · ${x.personas ? '1 persona' : `${pers.length} personas`} · quienes estén en PERMISO, VACACIONES, COMISIÓN o NO ARRANCHA no se marcan.`;
      };
      f.oninput = resumen; resumen();
      m.querySelector('#ok').onclick = () => {
        const x = leer();
        if (x.marca === '' && !confirm('¿Quitar las marcas de esos días?')) return;
        const r = attempt(() => llenarArranche({ ...x, sobrescribir: x.marca === '' ? true : x.sobrescribir }));
        if (r) { m.querySelector('[data-close]').click(); toast(r.marcas ? `${r.marcas} casillas marcadas en ${r.dias} día(s).` : 'No había casillas por cambiar.'); done(); }
      };
    },
  });
}

// ---------------- Cobro por persona ----------------
function cobroModal(cobro, total) {
  const filas = [...cobro].sort((a, b) => ordenTipo(a.persona.tipo) - ordenTipo(b.persona.tipo) || (a.persona.orden ?? 9999) - (b.persona.orden ?? 9999));
  const tabla = `<table><thead><tr><th>Nombre</th><th>Categoría</th><th class="num">C</th><th class="num">M</th><th class="num">A</th><th class="num">Valor</th></tr></thead><tbody>
    ${filas.map(c => `<tr><td>${esc(nombrePersona(c.persona))}</td><td>${nombreTipo(c.persona.tipo)}</td><td class="num">${c.C}</td><td class="num">${c.M}</td><td class="num">${c.A}</td><td class="num">${money(c.valor)}</td></tr>`).join('') || emptyRow(6)}
    <tr class="total"><td colspan="5">Total</td><td class="num">${money(total)}</td></tr></tbody></table>`;
  modal({
    title: `Cobro por persona · ${fdate(st.d1)} a ${fdate(st.d2)}`, wide: true,
    body: `<div class="table-wrap">${tabla}</div>`,
    foot: '<button id="csv">Exportar Excel</button><button class="primary" id="pdf">Imprimir / PDF</button>',
    onMount: m => {
      m.querySelector('#csv').onclick = () => exportCSV(`cobro_arranche_${st.d1}_${st.d2}`, [['Grado', 'Nombre', 'Categoría', 'Completo', 'Medio', 'Una comida', 'Valor'],
        ...filas.map(c => [c.persona.grado || '', c.persona.nombre, nombreTipoRaw(c.persona.tipo), c.C, c.M, c.A, c.valor]), ['', 'TOTAL', '', '', '', '', total]]);
      m.querySelector('#pdf').onclick = () => printDoc(`<div class="doc-head"><h1>${esc(currentUnit().nombre)}</h1><b>CONTROL DE ARRANCHE — COBRO POR PERSONA</b><br>Periodo: ${fdate(st.d1)} al ${fdate(st.d2)}</div>${tabla}
        <div class="firmas"><div>Elaboró<br>Logístico COAL</div><div>Revisó<br>Segundo Comandante</div><div>Aprobó<br>Comandante</div></div>`);
    },
  });
}
