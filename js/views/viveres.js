// Víveres de COAL repetidos: sugerencias y unión de varios en uno solo.
import { q } from '../store.js';
import { posiblesDuplicados, unirViveres, factorUnidad, stock, costoPromedio, r3 } from '../domain.js';
import { esc, money, qty, toast, attempt, modal, emptyRow } from '../ui.js';

const viveres = () => q('productos', p => p.modulo === 'coal' && p.estado === 'activo').sort((a, b) => a.nombre.localeCompare(b.nombre));
const existencia = p => stock(p.id, 'convencional') + stock(p.id, 'operacional');
const precio = p => costoPromedio(p.id, 'convencional') || costoPromedio(p.id, 'operacional');

export function duplicadosModal(done) {
  const { iguales, parecidos } = posiblesDuplicados();
  const grupos = [...iguales.map(g => ({ g, igual: true })), ...parecidos.map(g => ({ g, igual: false }))];
  const tabla = (igual, vacio) => `<table><tbody>${grupos.map((x, i) => x.igual !== igual ? '' : `<tr>
      <td>${x.g.map(p => `<b>${esc(p.nombre)}</b> <span class="small muted">${qty(existencia(p))} ${esc(p.unidad_medida)} · ${money(precio(p))}</span>`).join('<br>')}</td>
      <td class="num"><button class="sm" data-g="${i}">Unir…</button></td></tr>`).join('') || emptyRow(2, vacio)}</tbody></table>`;
  modal({
    title: 'Víveres repetidos', wide: true,
    body: `<h3 style="margin:0 0 6px">El mismo víver (${iguales.length})</h3>${tabla(true, 'No hay víveres repetidos.')}
      <h3 style="margin:18px 0 4px">Parecidos, para revisar (${parecidos.length})</h3>
      <p class="small muted" style="margin:0 0 6px">Pueden ser productos distintos: una solo los que de verdad sean lo mismo.</p>${tabla(false, 'No hay nombres parecidos.')}`,
    foot: '<button id="otros">Elegir otros víveres…</button><span class="spacer"></span><button data-close>Cerrar</button>',
    onMount: (m, api) => {
      const abrir = (g, igual) => { api.close(); unirModal(g, igual, () => { done(); duplicadosModal(done); }); };
      m.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { const x = grupos[+b.dataset.g]; abrir(x.g, x.igual); });
      m.querySelector('#otros').onclick = () => abrir([], true);
    },
  });
}

function unirModal(grupo, marcados, done) {
  // El que se conserva: por defecto el que tiene el nombre más corto.
  const lista = [...grupo].sort((a, b) => a.nombre.length - b.nombre.length);
  const st = { destino: lista[0]?.id || '', filas: lista.slice(1).map(p => ({ id: p.id, on: marcados, factor: null })) };
  const p = id => viveres().find(x => x.id === id);
  const factor = f => f.factor ?? factorUnidad(p(f.id)?.unidad_medida, p(st.destino)?.unidad_medida) ?? '';
  modal({
    title: 'Unir víveres', wide: true, body: '<div id="u"></div>',
    foot: '<button data-close>Cancelar</button><button class="primary" id="ok">Unir</button>',
    onMount: (m, api) => {
      const u = m.querySelector('#u');
      const resumen = () => {
        const d = p(st.destino); const fs = st.filas.filter(f => f.on && p(f.id));
        const listo = d && fs.length && fs.every(f => +factor(f) > 0);
        m.querySelector('#ok').disabled = !listo;
        if (!listo) { u.querySelector('#res').innerHTML = `<span class="muted">${d && fs.length ? 'Escriba la equivalencia de cada unidad.' : 'Elija el víver que se conserva y los que se unen a él.'}</span>`; return; }
        let c = existencia(d);
        // Precio: promedio ponderado por cantidad, como queda después de unir.
        fs.forEach(f => { c += existencia(p(f.id)) * +factor(f); });
        u.querySelector('#res').innerHTML = `Queda <b>${esc(d.nombre)}</b> con <b>${qty(r3(c))} ${esc(d.unidad_medida)}</b>. El precio será el promedio de todas las compras.`;
      };
      const pintar = () => {
        const todos = viveres(); const d = p(st.destino);
        const op = (sel, excl) => `<option value="">Elegir…</option>` + todos.filter(x => !excl.includes(x.id) || x.id === sel).map(x => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x.nombre)} (${esc(x.unidad_medida)})</option>`).join('');
        const usados = [st.destino, ...st.filas.map(f => f.id)];
        u.innerHTML = `<div class="stack">
          <label class="field"><span>Se conserva</span><select id="dest">${op(st.destino, [])}</select></label>
          <div><h3 style="margin:0 0 6px">Se unen a él</h3>
            <table class="lines"><thead><tr><th></th><th>Víver</th><th class="num">Existencia</th><th class="num">Precio</th><th>Equivalencia</th></tr></thead><tbody>
            ${st.filas.map((f, i) => { const x = p(f.id); const igual = x && d && x.unidad_medida === d.unidad_medida; return `<tr data-i="${i}">
              <td><input type="checkbox" data-on ${f.on ? 'checked' : ''} aria-label="Unir"></td>
              <td><select data-id>${op(f.id, usados)}</select></td>
              <td class="num">${x ? `${qty(existencia(x))} ${esc(x.unidad_medida)}` : ''}</td><td class="num">${x ? money(precio(x)) : ''}</td>
              <td>${!x || !d ? '' : igual ? '<span class="small muted">misma unidad</span>' : `<span class="equiv">1 ${esc(x.unidad_medida)} = <input type="number" step="any" min="0" inputmode="decimal" data-f value="${factor(f)}"> ${esc(d.unidad_medida)}</span>`}</td></tr>`; }).join('') || emptyRow(5, 'Agregue un víver.')}</tbody></table>
            <button type="button" class="sm" id="mas" style="margin-top:8px">+ Agregar víver</button></div>
          <div class="card" style="background:var(--navy-soft);border:0" id="res"></div>
          <p class="small muted" style="margin:0">Las existencias y las recetas pasan al víver que se conserva y los otros salen de la lista. Los consumos y compras anteriores no cambian. No se puede deshacer.</p></div>`;
        u.querySelector('#dest').onchange = e => {
          const antes = st.destino; st.destino = e.target.value;
          const f = st.filas.find(x => x.id === st.destino); if (f) f.id = antes;
          st.filas.forEach(x => { x.factor = null; }); pintar();
        };
        u.querySelector('#mas').onclick = () => { st.filas.push({ id: '', on: true, factor: null }); pintar(); };
        u.querySelectorAll('tr[data-i]').forEach(tr => {
          const f = st.filas[+tr.dataset.i];
          tr.querySelector('[data-on]').onchange = e => { f.on = e.target.checked; resumen(); };
          tr.querySelector('[data-id]').onchange = e => { f.id = e.target.value; f.factor = null; pintar(); };
          tr.querySelector('[data-f]')?.addEventListener('input', e => { f.factor = e.target.value; resumen(); });
        });
        resumen();
      };
      m.querySelector('#ok').onclick = () => {
        const fs = st.filas.filter(f => f.on && p(f.id));
        if (!confirm(`¿Unir ${fs.map(f => p(f.id).nombre).join(', ')} a ${p(st.destino).nombre}?\n\nNo se puede deshacer.`)) return;
        if (attempt(() => unirViveres({ destino_id: st.destino, origenes: fs.map(f => ({ id: f.id, factor: +factor(f) })) }))) { api.close(); toast('Víveres unidos'); done(); }
      };
      pintar();
    },
  });
}
