// Importar al COAL los libros de Excel con que se venía trabajando: la planilla de arranche
// (personal y marcas diarias) y el inventario de víveres. Vista previa; nada se guarda hasta confirmar.
import { q, addDays, todayStr } from '../store.js';
import {
  importarCoal as guardarImportacion, personalCoal, nombrePersona, claveNombre, tarifasArranche, stock, tiposPersonal, nombreTipo as nombreTipoRaw, ordenTipo, MARCAS, ORIGENES,
} from '../domain.js';
import { esc, money, qty, fdate, toast, attempt, emptyRow, kpi } from '../ui.js';

// Los nombres de grupo los escribe la unidad: se escapan al mostrarlos.
const nombreTipo = t => esc(nombreTipoRaw(t));
import { leerXlsx } from '../xlsx.js';
import { interpretarPlanilla, interpretarInventarioCoal, esExcelCifrado } from '../coal_excel.js';

const AYUDA_CLAVE = 'El archivo tiene contraseña y el navegador no puede abrirlo. En Excel: Archivo → Información → Proteger libro → Cifrar con contraseña, borre la contraseña y guarde una copia; luego seleccione esa copia (bórrela cuando termine).';

export function importarCoal(_p, el) {
  const st = { pla: null, inv: null, errores: [], elecP: {}, tipoP: {}, elecI: {}, desde: null, hasta: null, fechaInv: null, resultado: null };

  const render = () => {
    const existP = personalCoal({ todos: true });
    const existV = q('productos', p => p.modulo === 'coal' && p.estado !== 'eliminado').sort((a, b) => a.nombre.localeCompare(b.nombre));
    const ta = tarifasArranche();

    // ---- Personas ----
    const pers = (st.pla?.personas || []).map((p, i) => {
      const tipo = st.tipoP[i] || p.tipo;
      const k = claveNombre(nombrePersona(p));
      const hit = existP.find(x => claveNombre(nombrePersona(x)) === k) || existP.find(x => claveNombre(x.nombre) === claveNombre(p.nombre));
      // En la sección de tripulación, una fila sin grado (p. ej. GORRA ROJA, PAYLOT) no es una persona: no se importa salvo que se elija.
      const sinGrado = p.tipo === 'tripulacion' && !p.grado;
      const accion = st.elecP[i] ?? (hit ? 'p:' + hit.id : sinGrado ? 'omitir' : 'nueva');
      const dias = Object.keys(p.marcas).filter(f => f >= st.desde && f <= st.hasta).length;
      return { ...p, i, tipo, hit, accion, dias };
    });
    const importP = pers.filter(p => p.accion !== 'omitir');
    const nuevasP = importP.filter(p => p.accion === 'nueva');

    // ---- Inventario agrupado por artículo y origen ----
    // Lotes del mismo artículo en distinta unidad no se suman: KL y KG son lo mismo (kilo);
    // las demás unidades quedan como víver aparte, p. ej. "AJO (LB)".
    const uni = u => ['KG', 'KL', 'KILO', 'KILOS', 'KGS'].includes(u) ? 'KG' : u || 'UND';
    const grupos = {};
    (st.inv?.lotes || []).forEach(l => {
      const u = uni(l.unidad);
      const k = l.origen + '|' + claveNombre(l.nombre) + '|' + u;
      const g = grupos[k] ||= { k, base: l.nombre, nombre: l.nombre, unidad: u, origen: l.origen, lotes: [], cantidad: 0, valor: 0 };
      g.lotes.push(l); g.cantidad += l.cantidad; g.valor += l.cantidad * l.costo;
    });
    const porArt = {};
    Object.values(grupos).forEach(g => (porArt[g.origen + '|' + claveNombre(g.base)] ||= []).push(g));
    // Kilos y libras del mismo artículo se suman en kilos (libra de 500 g).
    Object.values(porArt).forEach(v => {
      const kg = v.find(g => g.unidad === 'KG'), lb = v.find(g => g.unidad === 'LB');
      if (!kg || !lb) return;
      kg.lotes.push(...lb.lotes.map(l => ({ ...l, cantidad: l.cantidad * 0.5, costo: l.costo * 2 })));
      kg.cantidad += lb.cantidad * 0.5; kg.valor += lb.valor;
      v.splice(v.indexOf(lb), 1); delete grupos[lb.k];
    });
    const separados = [];
    Object.values(porArt).filter(v => v.length > 1).forEach(v => {
      v.sort((a, b) => b.lotes.length - a.lotes.length || b.valor - a.valor);
      v.slice(1).forEach(g => { g.nombre = `${g.base} (${g.unidad})`; });
      separados.push(`${v[0].base}: tiene lotes en ${v.map(g => g.unidad).join(', ')}; queda ${v[0].base} en ${v[0].unidad} y ${v.slice(1).map(g => g.nombre).join(', ')} aparte; después puede unirlos en Víveres → Unir repetidos.`);
    });
    const arts = Object.values(grupos).map(g => {
      const hit = existV.find(x => claveNombre(x.nombre) === claveNombre(g.nombre));
      const accion = st.elecI[g.k] ?? (hit ? 's:' + hit.id : 'nuevo');
      return { ...g, hit, accion, dest: accion.startsWith('s:') ? existV.find(x => x.id === accion.slice(2)) : null };
    }).sort((a, b) => a.origen.localeCompare(b.origen) || b.valor - a.valor);
    const importI = arts.filter(a => a.accion !== 'omitir');
    const valorPor = o => importI.filter(a => a.origen === o).reduce((s, a) => s + a.valor, 0);
    const cuadra = (o) => st.inv?.totales?.[o] == null ? '' : Math.abs(valorPor(o) - st.inv.totales[o]) < 1
      ? '<span class="pos">✔ coincide con el total de la hoja</span>' : `<span class="neg">la hoja dice ${money(st.inv.totales[o])}</span>`;
    const avisos = [...st.errores, ...(st.pla?.avisos || []), ...(st.inv?.avisos || []),
      ...separados];
    const yaInv = q('movimientos', m => m.ref_tipo === 'excel_coal' && m.estado === 'activo').length > 0;
    const nada = !importP.length && !importI.length;

    el.innerHTML = `
      <div class="card" style="max-width:900px">
        <h2>Importar desde Excel</h2>
        <p class="muted">Seleccione la <b>planilla de arranche</b> (hoja CONTROL ARRANCHE) y/o el <b>libro de partes diarios</b> (hoja INVENTARIO). Verá una vista previa; nada se guarda hasta que confirme.</p>
        <div class="form-grid">
          <label class="field"><span>Planilla de arranche (.xlsx)</span><input type="file" id="f-pla" accept=".xlsx"></label>
          <label class="field"><span>Inventario de víveres (.xlsx)</span><input type="file" id="f-inv" accept=".xlsx"></label>
        </div>
        <p class="small muted">Las tarifas de cada persona se toman de la planilla: si difieren de las de su categoría quedan como tarifa propia. Revise las categorías en <a href="#/coal/tarifas">Tarifas y reglas</a> antes de importar.</p>
      </div>
      ${st.resultado ? `<div class="card" style="max-width:900px"><h3 class="pos">✔ Importación terminada</h3>
        <p>${st.resultado.personasNuevas} personas nuevas y ${st.resultado.personasExistentes} existentes; ${st.resultado.dias} días de arranche con ${st.resultado.marcas} marcas.
        ${st.resultado.lotes ? `Inventario: ${st.resultado.productosNuevos} víveres nuevos, ${st.resultado.lotes} lotes por ${money(st.resultado.valor)}.` : ''}</p>
        <div class="row"><a class="btn" href="#/coal/arranche">Ver arranche</a><a class="btn" href="#/coal/inventario">Ver inventario</a><a class="btn" href="#/coal/balance">Ver balance</a></div></div>` : ''}
      ${avisos.length ? `<div class="card" style="max-width:900px"><h3>Avisos</h3><ul class="small" style="margin:6px 0 0 18px">${avisos.map(a => `<li>${esc(a)}</li>`).join('')}</ul></div>` : ''}
      ${st.pla || st.inv ? `
        <div class="grid grid-4" style="margin:14px 0">
          ${kpi('Personal', `${nuevasP.length} nuevas`, `${importP.length - nuevasP.length} ya estaban en la lista`)}
          ${kpi('Arranche', st.pla ? `${fdate(st.desde)} – ${fdate(st.hasta)}` : '—', st.pla ? `${importP.reduce((s, p) => s + p.dias, 0)} marcas` : '')}
          ${kpi('Víveres convencionales', money(valorPor('convencional')), cuadra('convencional'))}
          ${kpi('Víveres operacionales', money(valorPor('operacional')), cuadra('operacional'))}
        </div>
        <div class="card"><div class="row">
          ${st.pla ? `<label class="field"><span>Marcas desde</span><input type="date" id="desde" value="${st.desde}"></label>
            <label class="field"><span>hasta</span><input type="date" id="hasta" value="${st.hasta}"></label>` : ''}
          ${st.inv ? `<label class="field"><span>Fecha del inventario inicial</span><input type="date" id="finv" value="${st.fechaInv}" ${yaInv ? 'disabled' : ''}></label>` : ''}
          <span class="spacer"></span>
          <button class="primary lg" id="ok" ${nada ? 'disabled' : ''}>Importar</button>
        </div>
        <p class="small muted" style="margin-bottom:0">${st.pla ? 'En los días elegidos, la marca de cada persona importada queda igual a la de la planilla (si ya había marcas en la app, se reemplazan). ' : ''}
        ${st.inv ? (yaInv ? '<span class="neg">Ya se importó un inventario desde Excel: el inventario no se volverá a cargar. Use el Corte de inventario para corregir existencias.</span>'
          : 'El inventario entra como <b>inventario inicial</b> a esa fecha, lote por lote con su costo (el costo del víver queda en promedio ponderado). Use el cierre del periodo anterior.') : ''}</p></div>` : ''}
      ${st.pla ? `<div class="card"><div class="card-head"><h3>Personal (${pers.length})</h3><span class="small muted">${esc(st.pla.periodo || st.pla.hoja)}</span></div>
        <div class="table-wrap"><table><thead><tr><th>En la planilla</th><th>Categoría</th><th>Modalidad</th><th class="num">Tarifas C / M / A</th><th class="num">Días</th><th>Qué hacer</th></tr></thead>
        <tbody>${pers.map(p => `<tr class="${p.accion === 'omitir' ? 'anulado' : ''}"><td>${esc(nombrePersona(p))} <span class="small muted">fila ${p.fila}${p.tipo === 'tripulacion' && !p.grado ? ' · sin grado' : ''}</span></td>
          <td>${p.accion === 'nueva' ? `<select data-tipo="${p.i}">${Object.entries(tiposPersonal()).map(([k, l]) => `<option value="${k}" ${p.tipo === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : nombreTipo(p.hit && p.accion !== 'omitir' ? (existP.find(x => 'p:' + x.id === p.accion)?.tipo || p.tipo) : p.tipo)}</td>
          <td>${esc(p.modalidad)}</td>
          <td class="num small">${Object.keys(MARCAS).map(k => { const v = p.tarifas[k]; const d = ta[p.tipo][k]; return v == null ? `<span class="muted">${money(d)}</span>` : v !== d ? `<b>${money(v)}</b>` : money(v); }).join(' / ')}</td>
          <td class="num">${p.dias}</td>
          <td><select data-p="${p.i}">
            <option value="nueva" ${p.accion === 'nueva' ? 'selected' : ''}>➕ Agregar a la lista</option>
            ${existP.map(x => `<option value="p:${x.id}" ${p.accion === 'p:' + x.id ? 'selected' : ''}>Es: ${esc(nombrePersona(x))}</option>`).join('')}
            <option value="omitir" ${p.accion === 'omitir' ? 'selected' : ''}>✕ No importar</option></select></td></tr>`).join('') || emptyRow(6)}</tbody></table></div>
        <p class="small muted">En negrita, tarifas distintas a las de la categoría: quedan como tarifa propia de la persona.</p></div>` : ''}
      ${st.inv && !yaInv ? `<div class="card"><div class="card-head"><h3>Víveres (${arts.length} artículos, ${st.inv.lotes.length} lotes)</h3></div>
        <div class="table-wrap"><table><thead><tr><th>Artículo</th><th>Origen</th><th class="num">Lotes</th><th class="num">Cantidad</th><th class="num">Valor</th><th>Qué hacer</th></tr></thead>
        <tbody>${arts.map(a => `<tr class="${a.accion === 'omitir' ? 'anulado' : ''}"><td>${esc(a.nombre)}</td><td>${ORIGENES[a.origen]}</td><td class="num">${a.lotes.length}</td>
          <td class="num">${qty(a.cantidad)} ${esc(a.unidad)}</td><td class="num">${money(a.valor)}</td>
          <td><select data-i="${esc(a.k)}">
            <option value="nuevo" ${a.accion === 'nuevo' ? 'selected' : ''}>➕ Crear víver</option>
            ${existV.map(x => `<option value="s:${x.id}" ${a.accion === 's:' + x.id ? 'selected' : ''}>Sumar a: ${esc(x.nombre)} (tiene ${qty(stock(x.id, a.origen))})</option>`).join('')}
            <option value="omitir" ${a.accion === 'omitir' ? 'selected' : ''}>✕ No importar</option></select></td></tr>`).join('') || emptyRow(6)}</tbody></table></div></div>` : ''}`;

    const cargar = (id, interpretar, destino, nombre, despues) => {
      el.querySelector(id).onchange = async e => {
        const file = e.target.files[0];
        if (!file) return;
        st.resultado = null;
        st.errores = st.errores.filter(x => !x.startsWith(nombre));
        try {
          if (await esExcelCifrado(file)) throw new Error(AYUDA_CLAVE);
          const r = interpretar(await leerXlsx(file));
          if (!r) throw new Error('no se encontró la hoja esperada en el archivo.');
          st[destino] = r; despues?.(r);
        } catch (err) { st[destino] = null; st.errores.push(`${nombre}: ${err.message}`); }
        render();
      };
    };
    cargar('#f-pla', interpretarPlanilla, 'pla', 'Planilla', r => {
      st.elecP = {}; st.tipoP = {};
      const conMarca = r.fechas.filter(f => r.personas.some(p => p.marcas[f]));
      st.desde = r.fechas[0] || todayStr();
      st.hasta = conMarca[conMarca.length - 1] || st.desde;
      if (!st.fechaInv) st.fechaInv = addDays(st.desde, -1);
    });
    cargar('#f-inv', interpretarInventarioCoal, 'inv', 'Inventario', () => {
      st.elecI = {};
      if (!st.fechaInv) st.fechaInv = st.desde ? addDays(st.desde, -1) : todayStr();
    });
    el.querySelectorAll('[data-p]').forEach(s => s.onchange = () => { st.elecP[s.dataset.p] = s.value; render(); });
    el.querySelectorAll('[data-tipo]').forEach(s => s.onchange = () => { st.tipoP[s.dataset.tipo] = s.value; render(); });
    el.querySelectorAll('[data-i]').forEach(s => s.onchange = () => { st.elecI[s.dataset.i] = s.value; render(); });
    const d1 = el.querySelector('#desde'), d2 = el.querySelector('#hasta'), fi = el.querySelector('#finv');
    if (d1) d1.onchange = () => { st.desde = d1.value || st.desde; if (st.hasta < st.desde) st.hasta = st.desde; render(); };
    if (d2) d2.onchange = () => { st.hasta = d2.value < st.desde ? st.desde : d2.value; render(); };
    if (fi) fi.onchange = () => { st.fechaInv = fi.value || st.fechaInv; render(); };

    const ok = el.querySelector('#ok');
    if (ok) ok.onclick = () => {
      const lotes = yaInv ? [] : importI.flatMap(a => a.lotes.map(l => ({ ...l, nombre: a.nombre, unidad: a.unidad, producto_id: a.dest?.id || null })));
      const partes = [];
      if (importP.length) partes.push(`${nuevasP.length} personas nuevas al arranche y las marcas del ${fdate(st.desde)} al ${fdate(st.hasta)} (reemplazan las que haya en esos días)`);
      if (lotes.length) partes.push(`${lotes.length} lotes de víveres por ${money(valorPor('convencional') + valorPor('operacional'))} como inventario inicial al ${fdate(st.fechaInv)}`);
      if (!partes.length) return toast('No hay nada para importar.', true);
      if (!confirm(`Se va a importar:\n• ${partes.join('\n• ')}\n\n¿Continuar?`)) return;
      ok.disabled = true;
      const r = attempt(() => guardarImportacion({
        personas: importP.map(p => ({ ...p, persona_id: p.accion.startsWith('p:') ? p.accion.slice(2) : null, orden: p.i })),
        marcasDesde: importP.length ? st.desde : null, marcasHasta: importP.length ? st.hasta : null,
        inventario: lotes.length ? { fecha: st.fechaInv, lotes } : null,
      }));
      if (r) { st.resultado = r; st.pla = null; st.inv = null; toast('Importación terminada'); }
      render();
    };
  };
  render();
}
