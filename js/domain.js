// Reglas de negocio: inventario (Kardex), CANTINA y COAL.
import {
  q, get, insert, update, save, audit, nextSeq, currentUser, currentUnit, todayStr, addDays, can, moduleOn, licencia,
} from './store.js';

// Las reglas validan permisos por sí mismas (no dependen de que la pantalla oculte el botón).
// Es el mismo contrato que deberán aplicar las políticas de Supabase.
function exigir(permiso, modulo) {
  if (!licencia().vigente) throw new Error('La licencia de la unidad está vencida o suspendida: solo se puede consultar.');
  if (modulo && !moduleOn(modulo)) throw new Error(`El módulo ${modulo.toUpperCase()} no está habilitado en esta unidad.`);
  if (!can(permiso)) throw new Error('No tiene permiso para realizar esta acción.');
}

// Un registro solo se puede anular una vez.
function exigirActivo(row, nombre) {
  if (!row) throw new Error('Registro no encontrado.');
  if (row.estado !== 'activo') throw new Error(`${nombre} ya fue anulad${nombre.startsWith('La') ? 'a' : 'o'}.`);
  return row;
}

// Nombre obligatorio y único entre los productos del módulo (sin distinguir mayúsculas).
export function validarProducto(modulo, nombre, exceptoId = null) {
  const n = String(nombre || '').trim().toLowerCase();
  if (!n) throw new Error('Indique el nombre del producto.');
  const dup = q('productos', p => p.modulo === modulo && p.estado !== 'eliminado' && p.id !== exceptoId && p.nombre.trim().toLowerCase() === n)[0];
  if (dup) throw new Error(`Ya existe un producto llamado "${dup.nombre}"${dup.estado === 'activo' ? '' : ' (inactivo)'}.`);
}

// ---- Víveres de COAL: unidad y nombre sin repetidos ----
export const UNIDADES_COAL = { UND: 'Unidad', KG: 'Kilo', LB: 'Libra' };
export function unidadCoal(u) {
  const t = String(u || '').trim().toUpperCase().replace(/\.$/, '');
  if (/^(KG|KGS|KL|KLS|KILO|KILOS|KILOGRAMOS?)$/.test(t)) return 'KG';
  if (/^(LB|LBS|LIBRAS?)$/.test(t)) return 'LB';
  return 'UND';
}
// Cuánto vale 1 unidad de "de" en "a" (libra de 500 g); null si no se puede saber.
export const factorUnidad = (de, a) => (de === a ? 1 : de === 'LB' && a === 'KG' ? 0.5 : de === 'KG' && a === 'LB' ? 2 : null);
// Palabras que identifican un víver: sin tildes, plurales, "de" ni la unidad entre paréntesis.
// Así "AJO (LB)" = "AJO", "CREMA DE LECHE" = "CREMA LECHE", "PIÑAS" = "PIÑA".
const palabrasViver = nombre => claveNombre(nombre).replace(/\((kg|lb|und|unidad|kilo|libra|manojo|bulto|paq|caja|bolsa)s?\)/g, ' ')
  .split(/[^a-z0-9.]+/).filter(w => w && !['de', 'del', 'la', 'el', 'con'].includes(w))
  .map(w => (w.length > 3 ? w.replace(/s$/, '').replace(/e$/, '') : w));
const claveViver = nombre => palabrasViver(nombre).sort().join(' ');
export function validarViver(nombre, excepto = []) {
  if (!String(nombre || '').trim()) throw new Error('Indique el nombre del víver.');
  const k = claveViver(nombre);
  const dup = q('productos', p => p.modulo === 'coal' && p.estado !== 'eliminado' && !excepto.includes(p.id) && claveViver(p.nombre) === k)[0];
  if (dup) throw new Error(`Ya existe el víver "${dup.nombre}"${dup.estado === 'activo' ? '' : ' (inactivo)'}. Use ese para no repetirlo.`);
}
// { iguales: grupos con el mismo nombre; parecidos: un víver y otros cuyo nombre lo contiene }
export function posiblesDuplicados() {
  const ps = productosModulo('coal').map(p => ({ p, w: palabrasViver(p.nombre), k: claveViver(p.nombre) }));
  const porK = {};
  ps.forEach(x => (porK[x.k] ||= []).push(x.p));
  const parecidos = ps.filter(a => a.w.length && porK[a.k][0] === a.p).map(a => [...porK[a.k], ...ps.filter(b => b.k !== a.k && b.w[0] === a.w[0] && a.w.every(w => b.w.includes(w))).map(b => b.p)])
    .filter(g => g.length > porK[claveViver(g[0].nombre)].length);
  return { iguales: Object.values(porK).filter(g => g.length > 1), parecidos };
}

export const r3 = n => Math.round((Number(n) || 0) * 1000) / 1000;
export const r0 = n => Math.round(Number(n) || 0);

export const UNIDADES_MEDIDA = ['UND', 'KG', 'G', 'L', 'ML', 'LB', 'PAQ', 'CAJA', 'BOLSA', 'KL'];
export const METODOS_PAGO = ['Efectivo', 'Transferencia', 'Nequi', 'Daviplata', 'Descuento nómina', 'Otro'];
export const COMIDAS = { desayuno: 'Desayuno', almuerzo: 'Almuerzo', cena: 'Cena', otra: 'Otra' };
export const ORIGENES = { convencional: 'Convencional', operacional: 'Operacional' };

// ======================= PRECIOS =======================
export function precioVigente(producto_id, fecha = todayStr()) {
  const rows = q('precios', p => p.producto_id === producto_id && p.desde <= fecha)
    .sort((a, b) => (a.desde + a.creado_en).localeCompare(b.desde + b.creado_en));
  return rows[rows.length - 1] || null;
}

export function historialPrecios(producto_id) {
  return q('precios', p => p.producto_id === producto_id)
    .sort((a, b) => (b.desde + b.creado_en).localeCompare(a.desde + a.creado_en));
}

export function setPrecio(producto_id, { compra = 0, tripulacion = 0, externo = 0, desde = todayStr() }) {
  exigir(get('productos', producto_id)?.modulo + '.operar');
  const prev = precioVigente(producto_id, desde);
  if (prev && prev.compra === +compra && prev.tripulacion === +tripulacion && prev.externo === +externo) return prev;
  const row = insert('precios', { producto_id, desde, compra: +compra, tripulacion: +tripulacion, externo: +externo });
  const p = get('productos', producto_id);
  audit('Cambio de precio', 'productos', producto_id,
    `${p?.nombre}: trip. $${tripulacion} / ext. $${externo} / compra $${compra} desde ${desde}`);
  return row;
}

// ======================= INVENTARIO =======================
function activeMovs(producto_id, origen) {
  return q('movimientos', m => m.producto_id === producto_id && m.estado === 'activo' && (!origen || m.origen === origen));
}

export function stock(producto_id, origen) {
  return r3(activeMovs(producto_id, origen).reduce((s, m) => s + (m.entrada || 0) - (m.salida || 0), 0));
}

export function costoPromedio(producto_id, origen = 'convencional') {
  const ent = activeMovs(producto_id, origen).filter(m => m.entrada > 0 && m.costo_unit > 0);
  const qty = ent.reduce((s, m) => s + m.entrada, 0);
  if (qty > 0) return ent.reduce((s, m) => s + m.entrada * m.costo_unit, 0) / qty;
  const pv = precioVigente(producto_id);
  return pv ? pv.compra : 0;
}

export function addMov(m) {
  const p = get('productos', m.producto_id);
  return insert('movimientos', {
    modulo: p?.modulo, origen: 'convencional', fecha: todayStr(), entrada: 0, salida: 0, costo_unit: 0, ...m,
  }, { silent: true });
}

function anularMovsRef(ref_tipo, ref_id) {
  const movs = q('movimientos', m => m.ref_tipo === ref_tipo && m.ref_id === ref_id && m.estado === 'activo');
  movs.forEach(m => { m.estado = 'anulado'; m.modificado_en = new Date().toISOString(); m.modificado_por = currentUser().id; });
  // Si el producto se había eliminado por estar en 0 y vuelve a tener existencias, vuelve a la lista.
  new Set(movs.map(m => m.producto_id)).forEach(id => {
    const p = get('productos', id);
    if (p?.estado === 'eliminado' && !p.unido_a && !enCero(p)) update('productos', id, { estado: 'activo' });
  });
}

export const TIPOS_MOV = {
  inicial: 'Inventario inicial', compra: 'Compra', venta: 'Venta', consumo: 'Consumo COAL',
  operacional: 'Víveres operacionales', ajuste: 'Ajuste autorizado', corte: 'Corte de inventario', union: 'Unión / cambio de unidad',
};

export function kardex(producto_id, origen) {
  const rows = q('movimientos', m => m.producto_id === producto_id && (!origen || m.origen === origen))
    .sort((a, b) => (a.fecha + a.creado_en).localeCompare(b.fecha + b.creado_en));
  let saldo = 0;
  return rows.map(m => {
    if (m.estado === 'activo') saldo = r3(saldo + (m.entrada || 0) - (m.salida || 0));
    return { ...m, saldo };
  });
}

// Valor del inventario (a costo) con movimientos hasta la fecha indicada (inclusive).
export function valorInventario(modulo, hasta = '9999-12-31', origen) {
  return q('movimientos', m => m.modulo === modulo && m.estado === 'activo' && m.fecha <= hasta && (!origen || m.origen === origen))
    .reduce((s, m) => s + ((m.entrada || 0) - (m.salida || 0)) * (m.costo_unit || 0), 0);
}

function movsRango(modulo, d1, d2, origen) {
  return q('movimientos', m => m.modulo === modulo && m.estado === 'activo' && m.fecha >= d1 && m.fecha <= d2 && (!origen || m.origen === origen));
}

export function ajusteInventario({ producto_id, cantidad, motivo, origen = 'convencional', costo_unit }) {
  exigir('ajustes');
  const c = r3(cantidad);
  if (!c) throw new Error('La cantidad del ajuste no puede ser cero.');
  if (!motivo) throw new Error('Indique el motivo del ajuste.');
  if (c < 0 && stock(producto_id, origen) + c < 0) throw new Error('El ajuste deja el inventario en negativo.');
  const cu = costo_unit || costoPromedio(producto_id, origen);
  const m = addMov({
    producto_id, origen, tipo: 'ajuste', entrada: c > 0 ? c : 0, salida: c < 0 ? -c : 0, costo_unit: cu, detalle: motivo,
  });
  save();
  const p = get('productos', producto_id);
  audit('Ajuste de inventario', 'movimientos', m.id, `${p.nombre}: ${c > 0 ? '+' : ''}${c} ${p.unidad_medida}`, motivo);
  return m;
}

// ======================= CORTE DE INVENTARIO =======================
// Conteo físico a una fecha de corte. Cada diferencia contra el sistema queda como movimiento
// "corte" a esa fecha: las faltas son bajas (pérdidas) con su motivo y las sobras, sobrantes.
// Solo se registran los productos contados (se puede contar todo o solo lo que tuvo novedad).
export const TIPOS_BAJA = {
  vencido: 'Vencido', danado: 'Dañado / averiado', danado_transporte: 'Dañado en transporte',
  faltante: 'Faltante (no aparece)', otro: 'Otro',
};
export const tipoCorteNombre = t => (t === 'sobrante' ? 'Sobrante' : TIPOS_BAJA[t] || t || '');

// Existencia con los movimientos hasta la fecha indicada (inclusive).
export function stockHasta(producto_id, origen, fecha) {
  return r3(activeMovs(producto_id, origen).filter(m => m.fecha <= fecha)
    .reduce((s, m) => s + (m.entrada || 0) - (m.salida || 0), 0));
}

export function registrarCorte({ modulo, fecha = todayStr(), notas = '', lineas = [] }) {
  exigir('ajustes', modulo);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha || '')) throw new Error('Indique la fecha de corte.');
  if (fecha > todayStr()) throw new Error('La fecha de corte no puede ser futura.');
  const vistos = new Set();
  const items = [];
  for (const l of lineas) {
    if (l.contado === '' || l.contado == null) continue;
    const p = get('productos', l.producto_id);
    if (!p || p.modulo !== modulo) throw new Error('Producto no válido para este módulo.');
    const origen = modulo === 'coal' && l.origen === 'operacional' ? 'operacional' : 'convencional';
    const clave = p.id + '|' + origen;
    if (vistos.has(clave)) throw new Error(`${p.nombre} está repetido en el conteo.`);
    vistos.add(clave);
    const contado = r3(l.contado);
    if (!Number.isFinite(+l.contado) || contado < 0) throw new Error(`La cantidad contada de ${p.nombre} no es válida.`);
    const sistema = stockHasta(p.id, origen, fecha);
    const diferencia = r3(contado - sistema);
    const nota = String(l.nota || '').trim();
    let tipo = '';
    if (diferencia < 0) {
      tipo = l.tipo;
      if (!TIPOS_BAJA[tipo]) throw new Error(`Indique el motivo de la baja de ${p.nombre}.`);
      if (tipo === 'otro' && !nota) throw new Error(`Describa el motivo "Otro" de ${p.nombre}.`);
      if (stock(p.id, origen) + diferencia < 0) {
        throw new Error(`${p.nombre}: después del ${fdate(fecha)} ya salieron unidades que, según el conteo, no existían; la existencia quedaría negativa. Revise las ventas o consumos posteriores o use una fecha de corte más reciente.`);
      }
    } else if (diferencia > 0) tipo = 'sobrante';
    const costo = costoPromedio(p.id, origen);
    items.push({
      producto_id: p.id, nombre: p.nombre, unidad_medida: p.unidad_medida, origen,
      sistema, contado, diferencia, tipo, nota, costo, valor: r0(diferencia * costo),
    });
  }
  if (!items.length) throw new Error('Registre la cantidad contada de al menos un producto.');
  const bajas = {};
  items.filter(i => i.diferencia < 0).forEach(i => { bajas[i.tipo] = (bajas[i.tipo] || 0) - i.valor; });
  const total_bajas = items.filter(i => i.diferencia < 0).reduce((s, i) => s - i.valor, 0);
  const total_sobrantes = items.filter(i => i.diferencia > 0).reduce((s, i) => s + i.valor, 0);
  const c = insert('cortes', {
    numero: nextSeq('corte_' + modulo), modulo, fecha, notas: String(notas || '').trim(), items, bajas, total_bajas, total_sobrantes,
  }, { silent: true });
  items.filter(i => i.diferencia).forEach(i => addMov({
    producto_id: i.producto_id, origen: i.origen, fecha, tipo: 'corte',
    entrada: i.diferencia > 0 ? i.diferencia : 0, salida: i.diferencia < 0 ? -i.diferencia : 0, costo_unit: i.costo,
    ref_tipo: 'corte', ref_id: c.id, detalle: `Corte #${c.numero}: ${tipoCorteNombre(i.tipo)}${i.nota ? ' — ' + i.nota : ''}`,
  }));
  save();
  audit('Corte de inventario', 'cortes', c.id,
    `Corte #${c.numero} ${modulo.toUpperCase()} al ${fecha}: ${items.length} productos contados, bajas $${total_bajas}, sobrantes $${total_sobrantes}`);
  return c;
}

export function anularCorte(id, motivo) {
  if (!motivo) throw new Error('Indique el motivo de la anulación.');
  const c = exigirActivo(get('cortes', id), 'El corte');
  exigir('anular', c.modulo);
  for (const i of c.items) {
    if (i.diferencia > 0 && stock(i.producto_id, i.origen) - i.diferencia < 0) {
      throw new Error(`No se puede anular: el sobrante de ${i.nombre} ya salió del inventario y la existencia quedaría negativa.`);
    }
  }
  anularMovsRef('corte', id);
  update('cortes', id, { estado: 'anulado', motivo });
  audit('Anulación de corte de inventario', 'cortes', id, `Corte #${c.numero} ${c.modulo.toUpperCase()} al ${c.fecha}`, motivo);
}

// Bajas y sobrantes de los cortes dentro de un periodo (a costo).
export function perdidasCorte(modulo, d1, d2, origen) {
  const porTipo = {};
  let bajas = 0, sobrantes = 0;
  movsRango(modulo, d1, d2, origen).filter(m => m.tipo === 'corte').forEach(m => {
    if (m.salida) {
      const v = m.salida * (m.costo_unit || 0);
      const c = get('cortes', m.ref_id);
      const t = c?.items.find(i => i.producto_id === m.producto_id && i.origen === m.origen)?.tipo || 'otro';
      porTipo[t] = (porTipo[t] || 0) + v;
      bajas += v;
    }
    if (m.entrada) sobrantes += m.entrada * (m.costo_unit || 0);
  });
  return { bajas, sobrantes, neto: bajas - sobrantes, porTipo };
}

export function crearProducto(data, inicial) {
  // La guardia puede crear un víver nuevo al registrar su ingreso, sin inventario inicial.
  if (data.modulo === 'coal' && !inicial && !can('coal.operar') && can('coal.recibir')) exigir('coal.recibir', 'coal');
  else exigir(data.modulo + '.operar', data.modulo);
  if (data.modulo === 'coal') validarViver(data.nombre); else validarProducto(data.modulo, data.nombre);
  const p = insert('productos', data);
  if (data.modulo === 'cantina') setPrecio(p.id, data._precio || {});
  delete p._precio;
  if (inicial && +inicial.cantidad > 0) {
    addMov({ producto_id: p.id, tipo: 'inicial', entrada: r3(inicial.cantidad), costo_unit: +inicial.costo || 0, detalle: 'Inventario inicial' });
  }
  save();
  audit('Creación de producto', 'productos', p.id, `${p.nombre} (${p.modulo})`);
  return p;
}

// ---- Eliminar productos en 0 ----
export const enCero = p => Object.keys(ORIGENES).every(o => stock(p.id, o) === 0);
export const recetasCon = id => q('recetas', r => r.estado === 'activo' && r.items.some(i => i.producto_id === id));
// Se quitan de la lista; sus ventas, compras, consumos y kardex se conservan.
export function eliminarProductos(ids) {
  const ps = [...new Set(ids)].map(id => get('productos', id));
  if (!can('eliminar')) throw new Error('Solo el Administrador / Comandante o el Segundo Comandante pueden eliminar productos.');
  if (!ps.length) throw new Error('Elija los productos que va a eliminar.');
  ps.forEach(p => {
    if (!p || p.estado === 'eliminado') throw new Error('Producto no encontrado.');
    exigir('eliminar', p.modulo);
    if (!enCero(p)) throw new Error(`${p.nombre} todavía tiene existencias: solo se eliminan productos en 0.`);
    const r = recetasCon(p.id);
    if (r.length) throw new Error(`${p.nombre} está en la receta "${r[0].nombre}". Quítelo de la receta primero.`);
  });
  ps.forEach(p => {
    update('productos', p.id, { estado: 'eliminado' });
    audit('Producto eliminado', 'productos', p.id, `${p.nombre} (${p.modulo})`);
  });
  return ps.length;
}

// Pasa las existencias de un víver a otro sin cambiar su valor. factor: 1 unidad del origen = factor del destino.
function trasladarExistencias(src, dest, factor) {
  for (const origen of Object.keys(ORIGENES)) {
    const s = stock(src.id, origen);
    if (!(s > 0)) continue;
    const valor = activeMovs(src.id, origen).reduce((t, m) => t + ((m.entrada || 0) - (m.salida || 0)) * (m.costo_unit || 0), 0);
    const costo = valor > 0 ? valor / s : costoPromedio(src.id, origen);
    const entra = r3(s * factor);
    if (!(entra > 0)) throw new Error(`${src.nombre}: la equivalencia deja la existencia en cero.`);
    const base = { modulo: 'coal', origen, tipo: 'union', ref_tipo: 'union', ref_id: dest.id };
    addMov({ ...base, producto_id: src.id, salida: s, costo_unit: costo, detalle: `Pasa a ${dest.nombre} (${dest.unidad_medida})` });
    addMov({ ...base, producto_id: dest.id, entrada: entra, costo_unit: s * costo / entra, detalle: `Viene de ${src.nombre} (${fmtQty(s)} ${src.unidad_medida})` });
  }
}

// Une víveres repetidos en uno. Los anteriores no se borran: quedan "eliminado" con unido_a, y sus
// compras y consumos ya registrados los siguen mostrando. origenes: [{ id, factor }]
export function unirViveres({ destino_id, origenes }) {
  exigir('coal.operar', 'coal');
  const dest = get('productos', destino_id);
  if (!dest || dest.modulo !== 'coal' || dest.estado !== 'activo') throw new Error('Elija el víver que se conserva.');
  if (!origenes?.length) throw new Error('Elija los víveres que se van a unir.');
  const vistos = new Set([dest.id]);
  const plan = origenes.map(o => {
    const p = get('productos', o.id);
    if (!p || p.modulo !== 'coal' || p.estado === 'eliminado') throw new Error('Víver no encontrado.');
    if (vistos.has(p.id)) throw new Error(`${p.nombre} está repetido en la lista.`);
    vistos.add(p.id);
    const factor = +o.factor;
    if (!(factor > 0)) throw new Error(`Indique a cuántos ${dest.unidad_medida} equivale 1 ${p.unidad_medida} de ${p.nombre}.`);
    for (const origen of Object.keys(ORIGENES)) {
      const s = stock(p.id, origen);
      if (s < 0) throw new Error(`${p.nombre} tiene existencia negativa; corríjala antes de unirlo.`);
      if (s > 0 && !(r3(s * factor) > 0)) throw new Error(`${p.nombre}: la equivalencia deja la existencia en cero.`);
    }
    return { p, factor };
  });
  plan.forEach(({ p, factor }) => {
    const antes = `${p.nombre}: ${fmtQty(stock(p.id))} ${p.unidad_medida}`;
    trasladarExistencias(p, dest, factor);
    q('recetas', r => r.estado === 'activo' && r.items.some(i => i.producto_id === p.id)).forEach(r => {
      const items = [];
      r.items.forEach(i => {
        const it = i.producto_id === p.id ? { ...i, producto_id: dest.id, cantidad: r3(i.cantidad * factor) } : { ...i };
        const ya = items.find(x => x.producto_id === it.producto_id);
        if (ya) ya.cantidad = r3(ya.cantidad + it.cantidad); else items.push(it);
      });
      update('recetas', r.id, { items });
    });
    update('productos', p.id, { estado: 'eliminado', unido_a: dest.id, unido_factor: factor });
    audit('Víveres unidos', 'productos', dest.id, `${antes} → ${dest.nombre} (1 ${p.unidad_medida} = ${fmtQty(factor)} ${dest.unidad_medida})`);
  });
  save();
  return dest;
}

// Cambia la unidad de un víver convirtiendo su existencia y su precio. Crea el víver en la unidad
// nueva y le pasa las existencias, para que el kardex anterior quede en la unidad en que se registró.
export function convertirUnidadViver(id, datos, factor) {
  exigir('coal.operar', 'coal');
  const p = get('productos', id);
  if (!p || p.modulo !== 'coal' || p.estado !== 'activo') throw new Error('Víver no encontrado.');
  if (!(+factor > 0)) throw new Error(`Indique a cuántos ${datos.unidad_medida} equivale 1 ${p.unidad_medida}.`);
  validarViver(datos.nombre, [id]);
  if (Object.keys(ORIGENES).some(o => { const s = stock(id, o); return s < 0 || (s > 0 && !(r3(s * factor) > 0)); })) throw new Error('No se puede convertir la existencia de este víver.');
  const nuevo = insert('productos', { ...datos, modulo: 'coal' }, { silent: true });
  unirViveres({ destino_id: nuevo.id, origenes: [{ id, factor: +factor }] });
  return nuevo;
}

export function stockBajo(modulo) {
  return q('productos', p => p.modulo === modulo && p.estado === 'activo')
    .filter(p => (p.stock_min || 0) > 0 && stock(p.id) <= p.stock_min);
}

// ======================= CLIENTES Y CUENTAS =======================
export function nombreCliente(c) {
  if (!c) return 'Consumidor general';
  return [c.grado, c.apellido, c.nombre].filter(Boolean).join(' ');
}

export function saldoCliente(cliente_id, hasta = '9999-12-31') {
  const deuda = q('ventas', v => v.cliente_id === cliente_id && v.estado === 'activo' && v.fecha <= hasta)
    .reduce((s, v) => s + (v.total - (v.pagado || 0)), 0);
  const pagos = q('pagos', p => p.cliente_id === cliente_id && p.estado === 'activo' && p.fecha <= hasta)
    .reduce((s, p) => s + p.valor, 0);
  // Saldo anterior: deuda que el cliente traía de otro sistema al migrar (ver importarTreinta).
  const anterior = get('clientes', cliente_id)?.saldo_inicial || 0;
  return r0(anterior + deuda - pagos);
}

export function registrarPago({ cliente_id, valor, metodo, fecha = todayStr(), nota = '' }) {
  exigir('cantina.operar', 'cantina');
  const v = r0(valor);
  if (v <= 0) throw new Error('El valor del pago debe ser mayor que cero.');
  const saldo = saldoCliente(cliente_id);
  if (v > saldo) throw new Error(`El pago supera el saldo pendiente ($${saldo.toLocaleString('es-CO')}).`);
  const p = insert('pagos', { cliente_id, valor: v, metodo, fecha, nota, numero: nextSeq('pago') });
  const c = get('clientes', cliente_id);
  audit('Pago registrado', 'pagos', p.id, `${nombreCliente(c)}: $${v}`);
  return p;
}

export function anularPago(id, motivo) {
  exigir('anular');
  if (!motivo) throw new Error('Indique el motivo de la anulación.');
  exigirActivo(get('pagos', id), 'El pago');
  const p = update('pagos', id, { estado: 'anulado', motivo });
  audit('Anulación de pago', 'pagos', id, `Pago #${p.numero} $${p.valor}`, motivo);
}

// ======================= VENTAS (CANTINA) =======================
// Valida los productos pedidos y los convierte en renglones de venta con su precio y costo.
function lineasVenta(tipo_precio, items, fecha) {
  if (!items.length) throw new Error('Agregue productos a la venta.');
  if (items.some(it => !(r3(it.cantidad) > 0))) throw new Error('Las cantidades deben ser mayores que cero.');
  const ajustes = [];
  const lines = items.map(it => {
    const p = get('productos', it.producto_id);
    const pv = precioVigente(p.id, fecha);
    const lista = pv ? pv[tipo_precio] : 0;
    // Precio ajustado en la venta (p. ej. venderle a un externo un poco más caro). Si no se
    // ajusta se usa el de la lista; el de la lista queda guardado para saber cuánto se cambió.
    let precio = lista;
    if (it.precio !== undefined && it.precio !== null && it.precio !== '') {
      precio = r0(it.precio);
      if (!(precio > 0)) throw new Error(`El precio de ${p.nombre} debe ser mayor que cero.`);
    }
    const disp = stock(p.id, 'convencional');
    if (r3(it.cantidad) > disp) throw new Error(`Inventario insuficiente de ${p.nombre}: disponible ${disp} ${p.unidad_medida}.`);
    if (precio !== lista) ajustes.push(`${p.nombre} $${lista}→$${precio}`);
    return {
      producto_id: p.id, nombre: p.nombre, unidad_medida: p.unidad_medida,
      cantidad: r3(it.cantidad), precio, costo: costoPromedio(p.id, 'convencional'),
      ...(precio !== lista ? { precio_lista: lista } : {}),
    };
  });
  return { lines, ajustes, total: r0(lines.reduce((s, l) => s + l.cantidad * l.precio, 0)) };
}

export function registrarVenta({ tipo_precio, cliente_id = null, items, forma, metodo, pagado, fecha = todayStr() }) {
  exigir('cantina.operar', 'cantina');
  if (forma === 'credito' && !cliente_id) throw new Error('Una venta a crédito requiere un cliente.');
  if (forma === 'credito' && +pagado < 0) throw new Error('El abono no puede ser negativo.');
  const { lines, ajustes, total } = lineasVenta(tipo_precio, items, fecha);
  const pag = forma === 'contado' ? total : Math.min(r0(pagado || 0), total);
  const saldo_anterior = cliente_id ? saldoCliente(cliente_id) : 0;
  const venta = insert('ventas', {
    numero: nextSeq('venta'), fecha, hora: new Date().toTimeString().slice(0, 5),
    tipo_precio, cliente_id, items: lines, total, forma, metodo, pagado: pag, saldo_anterior,
  }, { silent: true });
  lines.forEach(l => addMov({
    producto_id: l.producto_id, modulo: 'cantina', fecha, tipo: 'venta', salida: l.cantidad, costo_unit: l.costo,
    ref_tipo: 'venta', ref_id: venta.id, detalle: `Venta #${pad(venta.numero)}`,
  }));
  save();
  audit('Venta registrada', 'ventas', venta.id, `Venta #${pad(venta.numero)} $${total} (${forma})` + (ajustes.length ? ` · precio ajustado: ${ajustes.join(', ')}` : ''));
  return venta;
}

// Una misma cuenta repartida entre varios clientes. Se guarda una venta por cliente, con el valor
// exacto que le toca y la fracción correspondiente de cada producto: así el saldo, el recibo, la
// comisión y la anulación de cada uno funcionan igual que en cualquier venta.
// partes: [{ cliente_id, valor, forma: 'contado' | 'credito', metodo }]; los valores deben sumar el total.
export function registrarVentaDividida({ tipo_precio, items, partes, fecha = todayStr() }) {
  exigir('cantina.operar', 'cantina');
  const { lines, ajustes, total } = lineasVenta(tipo_precio, items, fecha);
  if (!(partes?.length >= 2)) throw new Error('Para dividir la cuenta agregue al menos dos clientes.');
  const vistos = new Set();
  partes.forEach((p, i) => {
    const c = p.cliente_id ? get('clientes', p.cliente_id) : null;
    if (p.cliente_id && (!c || c.estado !== 'activo')) throw new Error('Cliente no encontrado.');
    if (p.forma === 'credito' && !c) throw new Error(`Elija el cliente de la parte ${i + 1}: un crédito requiere un cliente.`);
    if (c && vistos.has(c.id)) throw new Error(`${nombreCliente(c)} está dos veces.`);
    if (c) vistos.add(c.id);
    if (!(Number.isInteger(+p.valor) && +p.valor > 0)) throw new Error(`La parte ${i + 1} debe ser un valor en pesos mayor que cero.`);
  });
  const suma = partes.reduce((s, p) => s + +p.valor, 0);
  if (suma !== total) throw new Error(`Las partes suman ${money(suma)} y la cuenta es ${money(total)}.`);
  const grupo = Math.random().toString(36).slice(2, 12);
  const cuenta = lines.map(l => ({ nombre: l.nombre, cantidad: l.cantidad, precio: l.precio }));
  const ventas = [];
  let acum = 0;
  partes.forEach((p, i) => {
    const desde = acum; acum += +p.valor;
    // Reparto acumulado: las fracciones suman exactamente la cantidad vendida.
    const propias = lines
      .map(l => ({ ...l, cantidad: r3(r3(l.cantidad * acum / total) - r3(l.cantidad * desde / total)) }))
      .filter(l => l.cantidad > 0);
    const cliente_id = p.cliente_id || null;
    const venta = insert('ventas', {
      numero: nextSeq('venta'), fecha, hora: new Date().toTimeString().slice(0, 5),
      tipo_precio, cliente_id, items: propias, total: +p.valor, forma: p.forma, metodo: p.metodo || '',
      pagado: p.forma === 'contado' ? +p.valor : 0, saldo_anterior: cliente_id ? saldoCliente(cliente_id) : 0,
      division: { grupo, parte: i + 1, de: partes.length, total, cuenta },
    }, { silent: true });
    propias.forEach(l => addMov({
      producto_id: l.producto_id, modulo: 'cantina', fecha, tipo: 'venta', salida: l.cantidad, costo_unit: l.costo,
      ref_tipo: 'venta', ref_id: venta.id, detalle: `Venta #${pad(venta.numero)} (parte ${i + 1} de ${partes.length})`,
    }));
    ventas.push(venta);
  });
  save();
  audit('Venta dividida', 'ventas', ventas[0].id, `${money(total)} entre ${partes.length}: ` + ventas.map(v => `#${pad(v.numero)} ${nombreCliente(v.cliente_id && get('clientes', v.cliente_id))} ${money(v.total)} (${v.forma})`).join('; ')
    + (ajustes.length ? ` · precio ajustado: ${ajustes.join(', ')}` : ''));
  return ventas;
}

export function anularVenta(id, motivo) {
  if (!motivo) throw new Error('Indique el motivo de la anulación.');
  exigir('anular');
  const v = exigirActivo(get('ventas', id), 'La venta');
  anularMovsRef('venta', id);
  update('ventas', id, { estado: 'anulado', motivo });
  audit('Anulación de venta', 'ventas', id, `Venta #${pad(v.numero)} $${v.total}`, motivo);
}

export const pad = n => String(n).padStart(6, '0');

// ======================= PROVEEDORES, COMPRAS, GASTOS =======================
// recepcion (libro de ingreso de víveres de COAL): la guardia verifica la factura contra lo que
// llega, anota lo realmente recibido y firma. Al inventario entra lo RECIBIDO, no lo facturado.
//   { firmante_id, fecha_hora, firma (trazo SVG), sello (SHA-256 de contenidoSello) }
// Cada renglón puede traer recibida (vacío = igual a lo facturado) y novedad (obligatoria si difieren).
export function registrarCompra({ modulo, proveedor_id, fecha = todayStr(), documento = '', items, recepcion = null }) {
  if (recepcion) {
    if (modulo !== 'coal') throw new Error('El libro de ingreso es solo para víveres de COAL.');
    exigir('coal.recibir', 'coal');
  } else {
    exigir(modulo + '.operar', modulo);
    if (modulo === 'coal' && tarifas().reglas.recepcion_guardia) {
      throw new Error('Las compras de víveres se registran en el Libro de ingreso, con la firma de quien las recibe.');
    }
  }
  const lines = items.filter(i => i.producto_id && +i.cantidad > 0);
  if (!lines.length) throw new Error('Agregue al menos un producto con cantidad.');
  const clean = lines.map(i => {
    const p = get('productos', i.producto_id);
    const l = { producto_id: p.id, nombre: p.nombre, unidad_medida: p.unidad_medida, cantidad: r3(i.cantidad), precio: +i.precio || 0 };
    if (recepcion) {
      l.recibida = i.recibida === '' || i.recibida === undefined || i.recibida === null ? l.cantidad : r3(i.recibida);
      l.novedad = String(i.novedad || '').trim().slice(0, 200);
      if (!(l.recibida >= 0)) throw new Error(`La cantidad recibida de ${p.nombre} no es válida.`);
      if (l.recibida !== l.cantidad && !l.novedad) throw new Error(`${p.nombre}: llegó una cantidad distinta a la facturada. Anote la novedad (faltante, avería, vencido…).`);
    }
    return l;
  });
  const neg = clean.find(l => l.precio < 0);
  if (neg) throw new Error(`El precio de ${neg.nombre} no puede ser negativo.`);
  if (recepcion) {
    if (!String(documento || '').trim()) throw new Error('Indique el número de la factura.');
    const f = get('firmantes', recepcion.firmante_id);
    if (!f || f.estado !== 'activo') throw new Error('Seleccione quién recibe los víveres.');
    if (!recepcion.firma || recepcion.firma.length < 20) throw new Error('Falta la firma de quien recibe.');
    if (!recepcion.sello) throw new Error('No se pudo sellar el registro.');
  }
  const total = r0(clean.reduce((s, l) => s + l.cantidad * l.precio, 0));
  const extra = {};
  if (recepcion) {
    const f = get('firmantes', recepcion.firmante_id);
    extra.recepcion = {
      firmante_id: f.id, firmante: [f.grado, f.nombre].filter(Boolean).join(' '),
      fecha_hora: recepcion.fecha_hora, firma: recepcion.firma, sello: recepcion.sello,
      dispositivo: String(recepcion.dispositivo || '').slice(0, 60),
    };
    extra.total_recibido = r0(clean.reduce((s, l) => s + l.recibida * l.precio, 0));
  }
  const c = insert('compras', { numero: nextSeq('compra'), modulo, proveedor_id, fecha, documento, items: clean, total, ...extra }, { silent: true });
  clean.forEach(l => {
    const entra = recepcion ? l.recibida : l.cantidad;
    if (!(entra > 0)) return;
    addMov({
      producto_id: l.producto_id, modulo, fecha, tipo: 'compra', entrada: entra, costo_unit: l.precio,
      ref_tipo: 'compra', ref_id: c.id, detalle: recepcion ? `Ingreso #${c.numero} (${extra.recepcion.firmante})` : `Compra #${c.numero}`,
    });
  });
  save();
  const pr = get('proveedores', proveedor_id);
  if (recepcion) {
    const nov = clean.filter(l => l.novedad).map(l => `${l.nombre}: ${l.novedad}`);
    audit('Ingreso de víveres firmado', 'compras', c.id,
      `Ingreso #${c.numero} — ${pr?.nombre || 'Sin proveedor'} fact. ${documento} $${total}; recibió ${extra.recepcion.firmante}` + (nov.length ? `; novedades: ${nov.join('; ')}` : ''));
  } else {
    audit('Compra registrada', 'compras', c.id, `Compra #${c.numero} ${modulo.toUpperCase()} — ${pr?.nombre || 'Sin proveedor'} $${total}`);
  }
  return c;
}

// Texto que se sella (SHA-256) al firmar un ingreso. Si después cambia cualquiera de estos datos,
// el sello deja de coincidir y el libro lo muestra como alterado.
export function contenidoSello({ fecha, proveedor_id, documento, items, firmante_id, fecha_hora, firma }) {
  return JSON.stringify({
    fecha, proveedor_id: proveedor_id || null, documento: String(documento || '').trim(),
    items: (items || []).map(i => [i.producto_id, r3(i.cantidad), r3(i.recibida === '' || i.recibida === undefined || i.recibida === null ? i.cantidad : i.recibida), +i.precio || 0, String(i.novedad || '').trim().slice(0, 200)]),
    firmante_id, fecha_hora, firma,
  });
}

// ---- Firmantes del libro de ingreso (personal de guardia sin cuenta en la app) ----
// El PIN nunca se guarda: solo su huella (PBKDF2 con sal), calculada en la pantalla.
export function guardarFirmante({ id = null, grado = '', nombre, pin_sal, pin_huella }) {
  if (!can('admin')) throw new Error('Solo el administrador registra a quienes firman el libro.');
  const n = String(nombre || '').trim();
  if (!n) throw new Error('Indique el nombre de quien firma.');
  const otro = q('firmantes', f => f.estado === 'activo' && f.id !== id && claveNombre(`${f.grado} ${f.nombre}`) === claveNombre(`${grado} ${n}`))[0];
  if (otro) throw new Error('Ya existe un firmante con ese grado y nombre.');
  const data = { grado: String(grado || '').trim(), nombre: n };
  if (pin_huella) Object.assign(data, { pin_sal, pin_huella });
  if (id) {
    const f = update('firmantes', id, data);
    audit(pin_huella ? 'Firmante modificado (PIN cambiado)' : 'Firmante modificado', 'firmantes', id, `${f.grado} ${f.nombre}`);
    return f;
  }
  if (!pin_huella) throw new Error('Asigne un PIN a quien firma.');
  const f = insert('firmantes', data);
  audit('Firmante registrado', 'firmantes', f.id, `${f.grado} ${f.nombre}`);
  return f;
}

export function cambiarEstadoFirmante(id) {
  if (!can('admin')) throw new Error('Solo el administrador registra a quienes firman el libro.');
  const f = get('firmantes', id);
  if (!f) throw new Error('Firmante no encontrado.');
  const estado = f.estado === 'activo' ? 'inactivo' : 'activo';
  update('firmantes', id, { estado });
  audit(estado === 'activo' ? 'Firmante activado' : 'Firmante desactivado', 'firmantes', id, `${f.grado} ${f.nombre}`);
}

export function anularCompra(id, motivo) {
  if (!motivo) throw new Error('Indique el motivo de la anulación.');
  exigir('anular');
  const c = exigirActivo(get('compras', id), 'La compra');
  for (const l of c.items) {
    const origen = 'convencional';
    if (stock(l.producto_id, origen) - (l.recibida ?? l.cantidad) < 0) {
      throw new Error(`No se puede anular: ${l.nombre} ya fue consumido/vendido y el inventario quedaría negativo. Use un ajuste.`);
    }
  }
  anularMovsRef('compra', id);
  update('compras', id, { estado: 'anulado', motivo });
  audit('Anulación de compra', 'compras', id, `Compra #${c.numero} $${c.total}`, motivo);
}

export function registrarGasto({ modulo, fecha = todayStr(), concepto, categoria = '', valor }) {
  exigir(modulo + '.operar', modulo);
  if (!concepto) throw new Error('Indique el concepto del gasto.');
  if (!(+valor > 0)) throw new Error('El valor debe ser mayor que cero.');
  const g = insert('gastos', { modulo, fecha, concepto, categoria, valor: r0(valor) });
  audit('Gasto registrado', 'gastos', g.id, `${concepto} $${g.valor}`);
  return g;
}

export function anularGasto(id, motivo) {
  if (!motivo) throw new Error('Indique el motivo de la anulación.');
  exigir('anular');
  exigirActivo(get('gastos', id), 'El gasto');
  const g = update('gastos', id, { estado: 'anulado', motivo });
  audit('Anulación de gasto', 'gastos', id, `${g.concepto} $${g.valor}`, motivo);
}

// Comparativo por producto: último precio, promedio, mínimo por proveedor.
export function comparativoProveedores(producto_id) {
  const map = new Map();
  q('compras', c => c.estado === 'activo')
    .sort((a, b) => a.fecha.localeCompare(b.fecha))
    .forEach(c => c.items.filter(i => i.producto_id === producto_id).forEach(i => {
      const k = c.proveedor_id || '_';
      const e = map.get(k) || { proveedor_id: c.proveedor_id, precios: [], ultimo: 0, fecha: '' };
      e.precios.push(i.precio); e.ultimo = i.precio; e.fecha = c.fecha;
      map.set(k, e);
    }));
  return [...map.values()].map(e => ({
    ...e,
    promedio: e.precios.reduce((s, x) => s + x, 0) / e.precios.length,
    minimo: Math.min(...e.precios),
    compras: e.precios.length,
  })).sort((a, b) => a.ultimo - b.ultimo);
}

// ======================= RECIBOS / WHATSAPP =======================
const money = n => (r0(n) < 0 ? '-$' : '$') + Math.abs(r0(n)).toLocaleString('es-CO');
const fdate = s => s.split('-').reverse().join('/');

export function reciboTexto(v) {
  const un = currentUnit();
  const c = v.cliente_id ? get('clientes', v.cliente_id) : null;
  const L = [];
  L.push(`*CANTINA ${un.nombre.toUpperCase()}*`);
  L.push(`Recibo #${pad(v.numero)}`);
  L.push(`Fecha: ${fdate(v.fecha)} ${v.hora || ''}`);
  if (c) L.push(`Cliente: ${nombreCliente(c)}`);
  L.push('');
  const d = v.division;
  if (d) L.push(`Cuenta compartida entre ${d.de}:`);
  (d ? d.cuenta : v.items).forEach(i => L.push(`${fmtQty(i.cantidad)} x ${i.nombre}  ${money(i.cantidad * i.precio)}`));
  L.push('');
  if (d) L.push(`Total de la cuenta: ${money(d.total)}`);
  L.push(`*${d ? 'SU PARTE' : 'TOTAL'}: ${money(v.total)}*`);
  const conMetodo = v.metodo && (v.forma !== 'credito' || v.pagado > 0);
  L.push(`Forma de pago: ${v.forma === 'credito' ? 'Crédito' : 'Contado'}${conMetodo ? ' — ' + v.metodo : ''}`);
  if (v.forma === 'credito') {
    if (v.pagado) L.push(`Abono: ${money(v.pagado)}`);
    L.push(`Saldo acumulado: ${money(v.saldo_anterior + v.total - (v.pagado || 0))}`);
  }
  if (v.estado === 'anulado') L.push('', '*** VENTA ANULADA ***');
  return L.join('\n');
}

export function estadoCuentaTexto(cliente_id, recordatorio = false) {
  const un = currentUnit();
  const c = get('clientes', cliente_id);
  const saldo = saldoCliente(cliente_id);
  const L = [`*CANTINA ${un.nombre.toUpperCase()}*`, ''];
  if (recordatorio) {
    L.push(`Buen día ${nombreCliente(c)}.`, `Le recordamos que tiene un saldo pendiente en la cantina de *${money(saldo)}*.`, 'Agradecemos su pago. ¡Gracias!');
    return L.join('\n');
  }
  L.push(`Estado de cuenta — ${nombreCliente(c)}`, `Corte: ${fdate(todayStr())}`, '');
  const movs = [
    ...q('ventas', v => v.cliente_id === cliente_id && v.estado === 'activo' && v.forma === 'credito')
      .map(v => ({ f: v.fecha, t: `Compra #${pad(v.numero)}`, d: v.total - (v.pagado || 0) })),
    ...q('pagos', p => p.cliente_id === cliente_id && p.estado === 'activo')
      .map(p => ({ f: p.fecha, t: 'Pago', d: -p.valor })),
  ].sort((a, b) => a.f.localeCompare(b.f)).slice(-12);
  if (c.saldo_inicial) L.push(`Saldo anterior${c.saldo_inicial_origen ? ' (' + c.saldo_inicial_origen + ')' : ''}  ${money(c.saldo_inicial)}`);
  movs.forEach(m => L.push(`${fdate(m.f)} ${m.t}  ${m.d < 0 ? '-' : ''}${money(Math.abs(m.d))}`));
  L.push('', `*SALDO ACTUAL: ${money(saldo)}*`);
  return L.join('\n');
}

export function waLink(telefono, texto) {
  let tel = String(telefono || '').replace(/\D/g, '');
  if (tel.length === 10) tel = '57' + tel; // Colombia por defecto
  return `https://wa.me/${tel}?text=${encodeURIComponent(texto)}`;
}

export const fmtQty = n => (Number.isInteger(+n) ? String(n) : (+n).toLocaleString('es-CO', { maximumFractionDigits: 3 }));

// ======================= PAGO DEL CANTINERO =======================
// Comisión sobre las ventas del periodo valoradas a precio de tripulación (aunque se hayan
// vendido a externos o con precio ajustado), sin contar las ventas al buque, menos los faltantes
// (bajas "Faltante" de los cortes de inventario). Vencidos, dañados y "Otro" los asume el buque.
export const CANTINA_CONFIG_DEFAULT = { porcentaje: 8, faltantes_a: 'costo' };

export function configCantina() {
  const c = q('cantina_config')[0];
  return { ...CANTINA_CONFIG_DEFAULT, ...(c || {}) };
}

export function guardarConfigCantina({ porcentaje, faltantes_a }) {
  exigir('admin', 'cantina');
  const p = Number(porcentaje);
  if (!Number.isFinite(p) || p < 0 || p > 100) throw new Error('El porcentaje de comisión debe estar entre 0 y 100.');
  if (!['costo', 'precio'].includes(faltantes_a)) throw new Error('Indique cómo se cobran los faltantes.');
  const cur = q('cantina_config')[0];
  const data = { porcentaje: Math.round(p * 100) / 100, faltantes_a };
  const antes = configCantina();
  if (cur) update('cantina_config', cur.id, data); else insert('cantina_config', { ...data, id: `${currentUnit().id}:cantina` });
  audit('Comisión del cantinero', 'cantina_config', cur?.id || `${currentUnit().id}:cantina`,
    `${antes.porcentaje}% → ${data.porcentaje}%; faltantes a ${data.faltantes_a === 'costo' ? 'costo' : 'precio de venta'}`);
}

// ¿Es el cliente del buque (consumo de la unidad, sin comisión)? Si nadie lo ha marcado,
// se reconoce el cliente llamado "buque" (así quedó al traerlo de Treinta).
export const esClienteBuque = c => !!c && (c.sin_comision ?? claveNombre(nombreCliente(c)) === 'buque');

export function liquidacionCantinero(d1, d2) {
  const cfg = configCantina();
  const ventas = q('ventas', v => v.estado === 'activo' && v.fecha >= d1 && v.fecha <= d2);
  // Valor de la venta a precio de tripulación de la lista vigente ese día (si el producto no
  // tiene precio de tripulación, se toma el cobrado).
  const aTripulacion = v => r0(v.items.reduce((s, i) => s + i.cantidad * (precioVigente(i.producto_id, v.fecha)?.tripulacion || i.precio), 0));
  const total = ventas.reduce((s, v) => s + v.total, 0);
  const totalTrip = ventas.reduce((s, v) => s + aTripulacion(v), 0);
  const buque = ventas.filter(v => v.cliente_id && esClienteBuque(get('clientes', v.cliente_id)));
  const ventasBuque = buque.reduce((s, v) => s + aTripulacion(v), 0);
  const base = totalTrip - ventasBuque;
  const comision = r0(base * cfg.porcentaje / 100);
  const faltantesDetalle = [];
  movsRango('cantina', d1, d2).filter(m => m.tipo === 'corte' && m.salida > 0).forEach(m => {
    const c = get('cortes', m.ref_id);
    const it = c?.items.find(i => i.producto_id === m.producto_id && i.origen === m.origen);
    if (it?.tipo !== 'faltante') return;
    const unit = cfg.faltantes_a === 'precio' ? (precioVigente(m.producto_id, m.fecha)?.tripulacion || m.costo_unit || 0) : (m.costo_unit || 0);
    faltantesDetalle.push({ fecha: m.fecha, corte: c.numero, nombre: it.nombre, cantidad: m.salida, unitario: unit, valor: r0(m.salida * unit) });
  });
  const faltantes = faltantesDetalle.reduce((s, f) => s + f.valor, 0);
  return {
    porcentaje: cfg.porcentaje, faltantes_a: cfg.faltantes_a,
    ventas: total, ventasTrip: totalTrip, ventasBuque, numVentasBuque: buque.length, base, comision, faltantes, faltantesDetalle, pago: comision - faltantes,
  };
}

// ======================= BALANCE CANTINA =======================
export function balanceCantina(d1, d2) {
  const ventas = q('ventas', v => v.estado === 'activo' && v.fecha >= d1 && v.fecha <= d2);
  const vt = ventas.filter(v => v.tipo_precio === 'tripulacion').reduce((s, v) => s + v.total, 0);
  const ve = ventas.filter(v => v.tipo_precio === 'externo').reduce((s, v) => s + v.total, 0);
  const costoVentas = ventas.reduce((s, v) => s + v.items.reduce((a, i) => a + i.cantidad * i.costo, 0), 0);
  const compras = q('compras', c => c.modulo === 'cantina' && c.estado === 'activo' && c.fecha >= d1 && c.fecha <= d2);
  const gastos = q('gastos', g => g.modulo === 'cantina' && g.estado === 'activo' && g.fecha >= d1 && g.fecha <= d2);
  const totalCompras = compras.reduce((s, c) => s + c.total, 0);
  const totalGastos = gastos.reduce((s, g) => s + g.valor, 0);

  const movs = movsRango('cantina', d1, d2);
  const entradas = movs.reduce((s, m) => s + (m.entrada || 0) * m.costo_unit, 0);
  const salidas = movs.reduce((s, m) => s + (m.salida || 0) * m.costo_unit, 0);
  const invIni = valorInventario('cantina', addDays(d1, -1));
  const invFin = valorInventario('cantina', d2);

  const clientes = q('clientes');
  const cxcIni = clientes.reduce((s, c) => s + saldoCliente(c.id, addDays(d1, -1)), 0);
  const nuevosCreditos = ventas.filter(v => v.forma === 'credito').reduce((s, v) => s + v.total - (v.pagado || 0), 0);
  const pagos = q('pagos', p => p.estado === 'activo' && p.fecha >= d1 && p.fecha <= d2).reduce((s, p) => s + p.valor, 0);
  const cxcFin = clientes.reduce((s, c) => s + saldoCliente(c.id, d2), 0);

  const recaudoVentas = ventas.reduce((s, v) => s + (v.pagado || 0), 0);
  const porMetodo = {};
  ventas.forEach(v => { if (v.pagado) porMetodo[v.metodo || 'Otro'] = (porMetodo[v.metodo || 'Otro'] || 0) + v.pagado; });
  q('pagos', p => p.estado === 'activo' && p.fecha >= d1 && p.fecha <= d2)
    .forEach(p => { porMetodo[p.metodo || 'Otro'] = (porMetodo[p.metodo || 'Otro'] || 0) + p.valor; });

  const ventasTot = vt + ve;
  const utilidadBruta = ventasTot - costoVentas;
  const perdidas = perdidasCorte('cantina', d1, d2);
  const cantinero = liquidacionCantinero(d1, d2);
  return {
    d1, d2, numVentas: ventas.length,
    ingresos: { tripulacion: vt, externos: ve, total: ventasTot },
    egresos: { compras: totalCompras, gastos: totalGastos, total: totalCompras + totalGastos },
    inventario: { inicial: invIni, entradas, salidas, final: invFin },
    cxc: { inicial: cxcIni, nuevos: nuevosCreditos, pagos, final: cxcFin },
    perdidas, cantinero,
    resultado: { ventas: ventasTot, costo: costoVentas, utilidadBruta, gastos: totalGastos, bajas: perdidas.bajas, sobrantes: perdidas.sobrantes, pagoCantinero: cantinero.pago, ganancia: utilidadBruta - totalGastos - perdidas.neto - cantinero.pago },
    caja: { recaudoVentas, pagos, total: recaudoVentas + pagos, porMetodo, egresos: totalCompras + totalGastos, neto: recaudoVentas + pagos - totalCompras - totalGastos },
    gastosDetalle: gastos, compras,
  };
}

// ======================= COAL =======================
export const TARIFAS_DEFAULT = {
  completo: 15000, medio: 11000,
  militar: { desayuno: 5000, almuerzo: 12000, cena: 8000 },
  civil: { desayuno: 6000, almuerzo: 15000, cena: 9000 },
  reglas: { navegando_cobra_completo: true, guardia_completo: true, puerto_fds_sin_servicio: true, recepcion_guardia: false },
};

export function tarifas() {
  const t = q('coal_tarifas')[0];
  return t ? { ...TARIFAS_DEFAULT, ...t, reglas: { ...TARIFAS_DEFAULT.reglas, ...(t.reglas || {}) } } : structuredClone(TARIFAS_DEFAULT);
}

export function guardarTarifas(t) {
  exigir('coal.operar', 'coal');
  if (t.grupos) {
    const vistos = new Set(Object.values(TIPOS_PERSONAL).map(claveNombre));
    t.grupos = t.grupos.map(g => {
      const nombre = unEspacio(g.nombre);
      if (!nombre) throw new Error('Cada grupo necesita un nombre.');
      if (vistos.has(claveNombre(nombre))) throw new Error(`Ya hay una categoría o grupo llamado "${nombre}".`);
      vistos.add(claveNombre(nombre));
      for (const k of ['C', 'M', 'A']) if (!(+g[k] >= 0)) throw new Error(`Revise las tarifas del grupo ${nombre}.`);
      return { id: g.id || 'g_' + Math.random().toString(36).slice(2, 10), nombre, C: r0(g.C), M: r0(g.M), A: r0(g.A), cuenta: CUENTAS_APORTE[g.cuenta] ? g.cuenta : 'militares' };
    });
    const quitados = gruposArranche().filter(g => !t.grupos.some(x => x.id === g.id));
    for (const g of quitados) {
      const n = q('coal_personal', p => p.estado !== 'eliminado' && p.tipo === g.id).length;
      if (n) throw new Error(`No se puede quitar el grupo ${g.nombre}: ${n} persona(s) lo tienen. Cámbieles la categoría primero.`);
    }
  }
  const cur = q('coal_tarifas')[0];
  if (cur) update('coal_tarifas', cur.id, t); else insert('coal_tarifas', { ...t, id: `${currentUnit().id}:tarifas` });
  audit('Cambio de tarifas COAL', 'coal_tarifas', cur?.id || '', JSON.stringify({ completo: t.completo, medio: t.medio, militar: t.militar, civil: t.civil, arranche: t.arranche, grupos: t.grupos }));
}

export const diaCoal = fecha => q('coal_dias', d => d.fecha === fecha && d.estado === 'activo')[0] || null;

export function esFinDeSemana(fecha) {
  const [y, m, d] = fecha.split('-').map(Number);
  const w = new Date(y, m - 1, d).getDay();
  return w === 0 || w === 6;
}

export function guardarDia(data) {
  exigir('coal.operar', 'coal');
  const cur = diaCoal(data.fecha);
  // Id fijo por fecha: si dos dispositivos registran el mismo día sin señal, queda un solo registro.
  const row = cur ? update('coal_dias', cur.id, data) : insert('coal_dias', { ...data, id: `${currentUnit().id}:dia:${data.fecha}` });
  audit(cur ? 'Modificación personal alimentado' : 'Registro personal alimentado', 'coal_dias', row.id,
    `${data.fecha}: ${personasDia(row)} personas`);
  return row;
}

const n0 = x => +x || 0;
const maxMeal = o => Math.max(n0(o?.desayuno), n0(o?.almuerzo), n0(o?.cena));
export const personasDia = d => !d || d.servicio === false ? 0
  : n0(d.completo) + n0(d.medio) + n0(d.guardia) + n0(d.adicional_completo) + maxMeal(d.militar) + maxMeal(d.civil);

// arr: aportes del arranche por persona de ese día (aportesArranche). Si existe, reemplaza los
// conteos de tripulación; los adicionales por comida del registro diario se suman aparte.
export function aportesDia(d, t = tarifas(), arr = null) {
  const z = { tripulacion: 0, militares: 0, civiles: 0, total: 0, personas: 0 };
  if (arr) {
    const meals = (o, tt) => ['desayuno', 'almuerzo', 'cena'].reduce((s, k) => s + n0(o?.[k]) * tt[k], 0);
    const conServ = d && d.servicio !== false;
    z.tripulacion = arr.tripulacion;
    z.militares = arr.militares + (conServ ? meals(d.militar, t.militar) : 0);
    z.civiles = arr.civiles + (conServ ? meals(d.civil, t.civil) : 0);
    z.total = z.tripulacion + z.militares + z.civiles;
    z.personas = arr.personas + (conServ ? maxMeal(d.militar) + maxMeal(d.civil) : 0);
    z.arranche = arr;
    return z;
  }
  if (!d || d.servicio === false) return z;
  const navegando = d.situacion === 'navegando';
  const tarMedio = navegando && t.reglas.navegando_cobra_completo ? t.completo : t.medio;
  const tarGuardia = t.reglas.guardia_completo ? t.completo : t.medio;
  z.tripulacion = n0(d.completo) * t.completo + n0(d.medio) * tarMedio + n0(d.guardia) * tarGuardia + n0(d.adicional_completo) * t.completo;
  const meals = (o, tt) => ['desayuno', 'almuerzo', 'cena'].reduce((s, k) => s + n0(o?.[k]) * tt[k], 0);
  z.militares = meals(d.militar, t.militar);
  z.civiles = meals(d.civil, t.civil);
  z.total = z.tripulacion + z.militares + z.civiles;
  z.personas = personasDia(d);
  return z;
}

// ---- Arranche por persona ----
// Lista del personal que arrancha y, por cada día, la marca de cada persona:
// C = completo (3 comidas), M = medio arranche (2 comidas), A = una comida.
// Cada persona paga la tarifa de su categoría o la suya propia si se le fijó una.
export const MARCAS = { C: 'Completo', M: 'Medio', A: 'Una comida' };
export const TIPOS_PERSONAL = { tripulacion: 'Tripulación', externo: 'Militar externo', aspirante: 'Aspirante / alumno', civil: 'Civil' };
export const MODALIDADES = ['COMPLETO', 'MEDIO', 'PERMISO', 'VACACIONES', 'COMISION', 'NO ARRANCHA'];
export const ARRANCHE_DEFAULT = {
  tripulacion: { C: 15000, M: 11000, A: 7000 },
  externo: { C: 25000, M: 15000, A: 7000 },
  aspirante: { C: 25000, M: 25000, A: 7000 },
  civil: { C: 25000, M: 15000, A: 7000 },
};
// Grupos creados por la unidad en Tarifas y reglas: { id, nombre, C, M, A, cuenta }.
// "cuenta" dice en qué línea de aportes se suman: tripulacion, militares o civiles.
export const CUENTAS_APORTE = { tripulacion: 'Tripulación', militares: 'Militares', civiles: 'Civiles' };
export const gruposArranche = (t = tarifas()) => (t.grupos || []).filter(g => g && g.id && g.nombre);
// Categorías de personal: las fijas más los grupos de la unidad.
export function tiposPersonal(t = tarifas()) {
  return { ...TIPOS_PERSONAL, ...Object.fromEntries(gruposArranche(t).map(g => [g.id, g.nombre])) };
}
export const nombreTipo = (tipo, t) => tiposPersonal(t)[tipo] || 'Sin categoría';
export function cuentaComo(tipo, t = tarifas()) {
  if (tipo === 'tripulacion') return 'tripulacion';
  if (tipo === 'civil') return 'civiles';
  const g = gruposArranche(t).find(x => x.id === tipo);
  return g ? (CUENTAS_APORTE[g.cuenta] ? g.cuenta : 'militares') : 'militares';
}
export function tarifasArranche(t = tarifas()) {
  const a = t.arranche || {};
  return {
    ...Object.fromEntries(Object.keys(ARRANCHE_DEFAULT).map(k => [k, { ...ARRANCHE_DEFAULT[k], ...(a[k] || {}) }])),
    ...Object.fromEntries(gruposArranche(t).map(g => [g.id, { C: +g.C || 0, M: +g.M || 0, A: +g.A || 0 }])),
  };
}
export const nombrePersona = p => [p?.grado, p?.nombre].filter(Boolean).join(' ');
export const ordenTipo = (tipo, t) => { const i = Object.keys(tiposPersonal(t)).indexOf(tipo); return i < 0 ? 999 : i; };
// todos: también los retirados. eliminados: también los eliminados (para mostrar sus días anteriores).
export function personalCoal({ todos = false, eliminados = false } = {}) {
  return q('coal_personal', p => eliminados ? true : todos ? p.estado !== 'eliminado' : p.estado === 'activo')
    .sort((a, b) => (ordenTipo(a.tipo) - ordenTipo(b.tipo)) || ((a.orden ?? 9999) - (b.orden ?? 9999)) || a.nombre.localeCompare(b.nombre));
}
export function tarifaPersona(p, marca, ta = tarifasArranche()) {
  const propia = p?.tarifas?.[marca];
  return propia != null && propia !== '' ? +propia : (ta[p?.tipo] || ta.tripulacion)[marca] || 0;
}
// Novedades: quien está en una de estas modalidades no arrancha desde la fecha indicada.
// Cada persona guarda sus novedades en ausencias: [{ modalidad, desde, hasta }] (hasta vacío = sigue).
export const AUSENCIAS = ['PERMISO', 'VACACIONES', 'COMISION', 'NO ARRANCHA'];
export const esAusencia = m => AUSENCIAS.includes(String(m || '').toUpperCase());
// La novedad que corresponde a la modalidad actual (la última registrada), o null si no tiene fecha.
export const novedadActual = p => { const l = (p?.ausencias || []).slice(-1)[0]; return l && esAusencia(p?.modalidad) && l.modalidad === p.modalidad ? l : null; };
// Compatibilidad: novedad sin término.
export const novedadAbierta = p => { const a = novedadActual(p); return a && !a.hasta ? a : null; };
// La novedad que cubre esa fecha, si la hay.
export const novedadEn = (p, fecha) => (p?.ausencias || []).find(a => fecha >= a.desde && (!a.hasta || fecha <= a.hasta)) || null;
// Modalidad de la persona en una fecha: la de la novedad ese día; después del término, la modalidad
// a la que vuelve; si no, la de su ficha.
export function modalidadEn(p, fecha) {
  const nov = novedadEn(p, fecha); if (nov) return nov.modalidad;
  const a = novedadActual(p);
  // Antes de empezar o después del término, la persona está en su modalidad de siempre.
  if (a && (fecha < a.desde || (a.hasta && fecha > a.hasta))) return a.vuelve || 'COMPLETO';
  return p?.modalidad;
}
// Para llenar o copiar marcas automáticamente: se salta a quien ese día está en novedad, y a quien está
// en una modalidad de novedad sin fecha registrada (cambiada antes de que existiera esta opción).
export const saltarAlLlenar = (p, fecha) => !!novedadEn(p, fecha) || (esAusencia(p?.modalidad) && !novedadActual(p));
// Marcas de una persona en un rango de fechas: [{ fecha, marca, valor }].
export function marcasPersona(id, desde, hasta = null) {
  const p = get('coal_personal', id); const ta = tarifasArranche();
  return q('coal_arranche', a => a.estado === 'activo' && a.fecha >= desde && (!hasta || a.fecha <= hasta) && MARCAS[a.marcas?.[id]])
    .map(a => ({ fecha: a.fecha, marca: a.marcas[id], valor: tarifaPersona(p, a.marcas[id], ta) })).sort((a, b) => a.fecha.localeCompare(b.fecha));
}

// Marca por defecto según la modalidad (para llenar un día rápido).
export const marcaModalidad = m => ({ COMPLETO: 'C', MEDIO: 'M' })[String(m || '').toUpperCase()] || '';

export function guardarPersona(data) {
  exigir('coal.operar', 'coal');
  const nombre = unEspacio(data.nombre).toUpperCase();
  if (!nombre) throw new Error('Indique el nombre.');
  if (!tiposPersonal()[data.tipo]) throw new Error('Indique la categoría del personal.');
  const dup = q('coal_personal', p => p.estado !== 'eliminado' && p.id !== data.id && claveNombre(nombrePersona(p)) === claveNombre([data.grado, nombre].filter(Boolean).join(' ')))[0];
  if (dup) throw new Error(`${nombrePersona(dup)} ya está en la lista.`);
  const tar = {};
  for (const k of Object.keys(MARCAS)) {
    const v = data.tarifas?.[k];
    if (v != null && v !== '') { if (!(+v >= 0)) throw new Error('Las tarifas no pueden ser negativas.'); tar[k] = r0(v); }
  }
  const modalidad = (data.modalidad || 'COMPLETO').toUpperCase();
  const prev = data.id ? get('coal_personal', data.id) : null;
  // Novedades (permiso, vacaciones, comisión, no arrancha): desde qué fecha deja de contarse el arranche.
  const ausencias = (prev?.ausencias || []).map(a => ({ ...a }));
  // La novedad vigente: la última registrada, si la modalidad anterior era esa novedad.
  const actual = prev && esAusencia(prev.modalidad) && ausencias.length && ausencias[ausencias.length - 1].modalidad === prev.modalidad ? ausencias[ausencias.length - 1] : null;
  const fechaOk = f => /^\d{4}-\d{2}-\d{2}$/.test(f || '');
  let quitar = null, nota = '';
  if (esAusencia(modalidad)) {
    const desde = data.novedad_desde || todayStr();
    const hasta = data.novedad_hasta || null; // término (opcional)
    if (!fechaOk(desde)) throw new Error('Indique desde qué fecha está en ' + modalidad + '.');
    if (hasta && !fechaOk(hasta)) throw new Error('Revise la fecha de término.');
    if (hasta && hasta < desde) throw new Error('La fecha de término no puede ser anterior al inicio.');
    const vuelve = esAusencia(data.vuelve) || !data.vuelve ? (actual?.vuelve || (prev && !esAusencia(prev.modalidad) ? prev.modalidad : 'COMPLETO')) : String(data.vuelve).toUpperCase();
    if (actual && actual.modalidad === modalidad) Object.assign(actual, { desde, hasta, vuelve }); // corrige las fechas
    else {
      if (actual && (!actual.hasta || actual.hasta >= desde)) {
        if (desde <= actual.desde) throw new Error(`La nueva novedad debe empezar después del ${actual.desde}.`);
        actual.hasta = addDays(desde, -1);
      }
      ausencias.push({ modalidad, desde, hasta, vuelve });
    }
    quitar = [desde, hasta]; nota = ` desde ${desde}${hasta ? ` hasta ${hasta}, luego ${vuelve}` : ''}`;
  } else if (actual && (!actual.hasta || actual.hasta >= todayStr())) {
    const regreso = data.regreso || todayStr();
    if (!fechaOk(regreso)) throw new Error('Indique desde qué fecha vuelve a arranchar.');
    if (regreso <= actual.desde) throw new Error(`La fecha de regreso debe ser posterior al inicio de la novedad (${actual.desde}).`);
    actual.hasta = addDays(regreso, -1); nota = `, vuelve a arranchar desde ${regreso}`;
  }
  const row = { grado: unEspacio(data.grado).toUpperCase(), nombre, tipo: data.tipo, modalidad, tarifas: tar, estado: data.estado || 'activo', orden: data.orden ?? null, ausencias };
  const r = data.id ? update('coal_personal', data.id, row) : insert('coal_personal', row);
  // Se quitan sus marcas desde el inicio de la novedad: esos días no se le cobran.
  let quitadas = [];
  if (quitar) {
    quitadas = marcasPersona(r.id, quitar[0], quitar[1]);
    quitadas.forEach(x => {
      const a = arrancheDia(x.fecha); const marcas = { ...a.marcas }; delete marcas[r.id];
      update('coal_arranche', a.id, { marcas });
    });
  }
  const valor = quitadas.reduce((s, x) => s + x.valor, 0);
  audit(data.id ? 'Modificación personal arranche' : 'Personal agregado al arranche', 'coal_personal', r.id,
    `${nombrePersona(r)} — ${nombreTipo(r.tipo)} (${r.modalidad}${nota})` + (quitadas.length ? `; se quitaron ${quitadas.length} marca(s) por $${valor.toLocaleString('es-CO')}: ${quitadas.map(x => x.fecha.slice(5) + ' ' + x.marca).join(', ')}` : ''));
  r.quitadas = quitadas.length; r.valorQuitado = valor; // solo para el aviso en pantalla
  return r;
}

export const arrancheDia = fecha => q('coal_arranche', a => a.fecha === fecha && a.estado === 'activo')[0] || null;

// cambios: { personal_id: 'C' | 'M' | 'A' | '' }
// opts.importar: carga desde el Excel (no revisa novedades ni deja auditoría por día).
// opts.auditar: falso cuando quien llama ya deja su propia auditoría (llenar varios días).
// opts.forzar: marcar a mano a alguien en un día de su novedad (lo confirmó el usuario; queda en la auditoría).
export function marcarArranche(fecha, cambios, { importar = false, auditar = true, forzar = false } = {}) {
  exigir('coal.operar', 'coal');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha || '')) throw new Error('Fecha inválida.');
  const cur = arrancheDia(fecha);
  const marcas = { ...(cur?.marcas || {}) };
  const antes = [], forzadas = [];
  for (const [pid, m] of Object.entries(cambios)) {
    if (m && !MARCAS[m]) throw new Error(`Marca inválida: ${m}`);
    const p = get('coal_personal', pid);
    if (!p) throw new Error('Persona no encontrada.');
    const nov = m && !importar ? novedadEn(p, fecha) : null;
    if (nov && !forzar) throw new Error(`${nombrePersona(p)} está en ${nov.modalidad} desde el ${nov.desde.split('-').reverse().join('/')}: ese día no se le marca arranche. Si regresó antes, cambie su modalidad en su ficha.`);
    if (nov) forzadas.push(`${nombrePersona(p)} ${m} (en ${nov.modalidad} desde ${nov.desde})`);
    if ((marcas[pid] || '') !== (m || '')) antes.push(`${nombrePersona(p)} ${marcas[pid] || '—'}→${m || '—'}`);
    if (m) marcas[pid] = m; else delete marcas[pid];
  }
  if (forzadas.length) audit('Arranche marcado en día de novedad', 'coal_arranche', `${currentUnit().id}:arr:${fecha}`, `${fecha}: ${forzadas.join(', ')}`);
  // Cambios en días ya pasados: quedan en la auditoría con la marca anterior.
  if (auditar && !importar && antes.length && fecha < todayStr()) {
    audit('Arranche de día anterior modificado', 'coal_arranche', `${currentUnit().id}:arr:${fecha}`, `${fecha}: ${antes.join(', ')}`);
  }
  // Id fijo por fecha: dos dispositivos marcando el mismo día escriben sobre el mismo registro.
  const row = cur ? update('coal_arranche', cur.id, { marcas }) : insert('coal_arranche', { id: `${currentUnit().id}:arr:${fecha}`, fecha, marcas });
  return row;
}

// Eliminar a alguien de la lista. Sus días anteriores se conservan (siguen en el cobro, los partes y el
// balance de esos periodos); solo se le quitan las marcas de fechas posteriores a hoy, que aún no ocurrieron.
export function eliminarPersona(id) {
  exigir('coal.operar', 'coal');
  const p = get('coal_personal', id);
  if (!p || p.estado === 'eliminado') throw new Error('Persona no encontrada.');
  const hoy = todayStr();
  let futuros = 0;
  q('coal_arranche', a => a.estado === 'activo' && a.fecha > hoy && a.marcas && id in a.marcas).forEach(a => {
    const marcas = { ...a.marcas }; delete marcas[id];
    update('coal_arranche', a.id, { marcas }); futuros++;
  });
  update('coal_personal', id, { estado: 'eliminado' });
  audit('Persona eliminada del arranche', 'coal_personal', id,
    `${nombrePersona(p)} — se conservan ${diasConMarca(id)} día(s) anteriores${futuros ? `; se quitaron ${futuros} marca(s) de días futuros` : ''}`);
  return futuros;
}
export const diasConMarca = (id, { futuros = false } = {}) => q('coal_arranche', a => a.estado === 'activo' && a.marcas && id in a.marcas && (!futuros || a.fecha > todayStr())).length;

// Marcar varios días de una vez.
// marca: 'modalidad' (C para COMPLETO, M para MEDIO; los demás se saltan), 'C', 'M', 'A' o '' (borrar).
// personas: ids, o null para todo el personal activo. sobrescribir: si es falso, solo llena casillas vacías.
export function llenarArranche({ desde, hasta, personas = null, marca = 'modalidad', finesDeSemana = false, sobrescribir = false }) {
  exigir('coal.operar', 'coal');
  if (!desde || !hasta || hasta < desde) throw new Error('Revise las fechas.');
  if (marca && marca !== 'modalidad' && !MARCAS[marca]) throw new Error('Marca inválida.');
  const lista = (personas ? personas.map(id => get('coal_personal', id)) : personalCoal()).filter(p => p && p.estado === 'activo');
  if (!lista.length) throw new Error('No hay personas para marcar.');
  let dias = 0, marcas = 0;
  for (let f = desde, n = 0; f <= hasta && n < 92; f = addDays(f, 1), n++) {
    if (!finesDeSemana && esFinDeSemana(f)) continue;
    const ya = arrancheDia(f)?.marcas || {};
    const cambios = {};
    lista.forEach(p => {
      const m = marca === 'modalidad' ? marcaModalidad(modalidadEn(p, f)) : marca;
      if (marca === 'modalidad' && !m) return;
      if (m && saltarAlLlenar(p, f)) return; // permiso, vacaciones, comisión: no se marca
      if (!sobrescribir && ya[p.id] && m) return;
      if ((ya[p.id] || '') !== m) cambios[p.id] = m;
    });
    if (!Object.keys(cambios).length) continue;
    marcarArranche(f, cambios, { auditar: false });
    dias++; marcas += Object.keys(cambios).length;
  }
  if (dias) audit('Arranche llenado por periodo', 'coal_arranche', '', `${desde} a ${hasta}: ${marca === 'modalidad' ? 'según modalidad' : marca ? MARCAS[marca] : 'borrar'}, ${lista.length} persona(s), ${marcas} casillas`);
  return { dias, marcas };
}

// Aportes del día según el arranche; null si ese día no tiene marcas.
export function aportesArranche(fecha, t = tarifas()) {
  const a = arrancheDia(fecha);
  const ids = Object.keys(a?.marcas || {});
  if (!ids.length) return null;
  const ta = tarifasArranche(t);
  const z = { tripulacion: 0, militares: 0, civiles: 0, total: 0, personas: 0, conteo: { C: 0, M: 0, A: 0 }, detalle: [] };
  for (const pid of ids) {
    const p = get('coal_personal', pid); const m = a.marcas[pid];
    if (!p || !MARCAS[m]) continue;
    const v = tarifaPersona(p, m, ta);
    z[cuentaComo(p.tipo, t)] += v;
    z.conteo[m]++; z.personas++;
    z.detalle.push({ persona: p, marca: m, valor: v });
  }
  z.total = z.tripulacion + z.militares + z.civiles;
  return z;
}

// Cobro por persona en un rango: [{ persona, C, M, A, valor }]
export function cobroArranche(d1, d2) {
  const ta = tarifasArranche();
  const por = {};
  q('coal_arranche', a => a.estado === 'activo' && a.fecha >= d1 && a.fecha <= d2).forEach(a => {
    for (const [pid, m] of Object.entries(a.marcas || {})) {
      const p = get('coal_personal', pid); if (!p || !MARCAS[m]) continue;
      const r = por[pid] ||= { persona: p, C: 0, M: 0, A: 0, valor: 0 };
      r[m]++; r.valor += tarifaPersona(p, m, ta);
    }
  });
  return Object.values(por);
}

// ---- Importación desde los libros de Excel del COAL ----
// personas: [{ grado, nombre, tipo, modalidad, tarifas, marcas:{fecha:'C'}, persona_id? }]
//   persona_id = persona ya existente a la que se le cargan las marcas.
// marcasDesde / marcasHasta: solo se toman las marcas de esos días; en esos días la marca de cada
//   persona importada queda igual a la del Excel (vacía si en el Excel está vacía).
// inventario: { fecha, lotes:[{ nombre, unidad, proveedor, cantidad, costo, origen, producto_id? }] }
export function importarCoal({ personas = [], marcasDesde = null, marcasHasta = null, inventario = null }) {
  exigir('coal.operar', 'coal');
  const res = { personasNuevas: 0, personasExistentes: 0, dias: 0, marcas: 0, productosNuevos: 0, lotes: 0, valor: 0 };

  // ---- 1. Validar todo antes de escribir ----
  const ta = tarifasArranche();
  const yaNombres = new Set(q('coal_personal', p => p.estado !== 'eliminado').map(p => claveNombre(nombrePersona(p))));
  const planP = personas.map(p => {
    if (p.persona_id) {
      const dest = get('coal_personal', p.persona_id);
      if (!dest || dest.estado === 'eliminado') throw new Error(`No se encontró la persona existente para ${p.nombre}.`);
      return { ...p, dest };
    }
    if (!unEspacio(p.nombre)) throw new Error('Hay una persona sin nombre en el archivo.');
    if (!tiposPersonal()[p.tipo]) throw new Error(`Categoría inválida para ${p.nombre}.`);
    const k = claveNombre(nombrePersona(p));
    if (yaNombres.has(k)) throw new Error(`${nombrePersona(p)} ya está en la lista: elija cargarle las marcas a esa persona.`);
    yaNombres.add(k);
    return { ...p, dest: null };
  });
  let planI = [];
  if (inventario?.lotes?.length) {
    const fecha = inventario.fecha;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha || '')) throw new Error('Indique la fecha del inventario inicial.');
    if (q('movimientos', m => m.ref_tipo === 'excel_coal' && m.estado === 'activo').length) {
      throw new Error('Ya se importó un inventario de víveres desde Excel. Para corregir existencias use el Corte de inventario.');
    }
    const nuevos = {};
    planI = inventario.lotes.map(l => {
      const cantidad = r3(l.cantidad), costo = Math.max(0, +l.costo || 0);
      if (!(cantidad > 0)) throw new Error(`${l.nombre}: la cantidad debe ser mayor que cero.`);
      const origen = l.origen === 'operacional' ? 'operacional' : 'convencional';
      let dest = l.producto_id ? get('productos', l.producto_id) : null;
      if (l.producto_id && (!dest || dest.modulo !== 'coal')) throw new Error(`No se encontró el víver existente para ${l.nombre}.`);
      const k = claveNombre(l.nombre);
      if (!dest) {
        const ya = q('productos', p => p.modulo === 'coal' && p.estado !== 'eliminado' && claveNombre(p.nombre) === k)[0];
        if (ya) throw new Error(`Ya existe un víver llamado "${ya.nombre}": elija sumarle las existencias.`);
        nuevos[k] ||= { nombre: unEspacio(l.nombre), unidad: unEspacio(l.unidad).toUpperCase() || 'UND' };
      }
      return { ...l, cantidad, costo, origen, dest, k };
    });
    planI.fecha = fecha;
    planI.nuevos = nuevos;
  }

  // ---- 2. Guardar ----
  const idDe = {};
  planP.forEach((p, i) => {
    if (p.dest) { idDe[i] = p.dest.id; res.personasExistentes++; return; }
    const tar = {};
    for (const k of Object.keys(MARCAS)) if (p.tarifas?.[k] != null && +p.tarifas[k] !== (ta[p.tipo] || ta.tripulacion)[k]) tar[k] = r0(p.tarifas[k]);
    const r = guardarPersona({ grado: p.grado, nombre: p.nombre, tipo: p.tipo, modalidad: p.modalidad, tarifas: tar, orden: p.orden ?? i });
    idDe[i] = r.id; res.personasNuevas++;
  });
  if (marcasDesde && marcasHasta) {
    for (let f = marcasDesde; f <= marcasHasta; f = addDays(f, 1)) {
      const cambios = {};
      planP.forEach((p, i) => { cambios[idDe[i]] = p.marcas?.[f] || ''; });
      const antes = arrancheDia(f);
      const hay = Object.values(cambios).some(Boolean);
      if (!hay && !antes) continue;
      marcarArranche(f, cambios, { importar: true });
      res.dias++; res.marcas += Object.values(cambios).filter(Boolean).length;
    }
  }
  if (planI.length) {
    const ids = {};
    for (const [k, n] of Object.entries(planI.nuevos)) {
      validarProducto('coal', n.nombre);
      ids[k] = insert('productos', { modulo: 'coal', nombre: n.nombre, categoria: '', unidad_medida: n.unidad, stock_min: 0 }, { silent: true }).id;
      res.productosNuevos++;
    }
    planI.forEach(l => {
      addMov({
        producto_id: l.dest?.id || ids[l.k], modulo: 'coal', origen: l.origen, fecha: planI.fecha, tipo: 'inicial', entrada: l.cantidad, costo_unit: l.costo,
        ref_tipo: 'excel_coal', detalle: `Inventario inicial (Excel)${l.proveedor ? ' — ' + l.proveedor : ''}`,
      });
      res.lotes++; res.valor += l.cantidad * l.costo;
    });
  }
  save();
  audit('Importación COAL desde Excel', 'coal_personal', '',
    `${res.personasNuevas} personas nuevas, ${res.dias} días de arranche (${res.marcas} marcas), ${res.productosNuevos} víveres nuevos, ${res.lotes} lotes por $${r0(res.valor)}`);
  return res;
}

// ---- Recetas (versionadas) ----
export function recetasActivas() {
  return q('recetas', r => r.estado === 'activo').sort((a, b) => a.nombre.localeCompare(b.nombre));
}

export function guardarReceta({ id, nombre, porciones, comida, items }) {
  exigir('coal.operar', 'coal');
  const clean = items.filter(i => i.producto_id && +i.cantidad > 0).map(i => ({ producto_id: i.producto_id, cantidad: r3(i.cantidad) }));
  if (!nombre) throw new Error('Indique el nombre de la receta.');
  if (!clean.length) throw new Error('Agregue ingredientes.');
  if (!(+porciones > 0)) throw new Error('Indique para cuántas porciones es la receta.');
  let grupo_id, version = 1;
  if (id) {
    const prev = get('recetas', id);
    grupo_id = prev.grupo_id; version = Math.max(...q('recetas', r => r.grupo_id === grupo_id).map(r => r.version)) + 1;
    update('recetas', id, { estado: 'historico' });
  }
  const r = insert('recetas', { grupo_id: grupo_id || null, nombre, porciones: +porciones, comida, items: clean, version });
  if (!r.grupo_id) { r.grupo_id = r.id; save(); }
  audit(id ? 'Nueva versión de receta' : 'Receta creada', 'recetas', r.id, `${nombre} v${version}`);
  return r;
}

// Quita una receta de la lista (todas sus versiones). No se borra: los menús y consumos de días
// anteriores que la usaron la siguen mostrando y los balances no cambian.
export function eliminarReceta(id) {
  exigir('coal.operar', 'coal');
  const r = get('recetas', id);
  if (!r || r.estado === 'eliminado') throw new Error('Receta no encontrada.');
  const versiones = q('recetas', x => x.grupo_id === r.grupo_id && x.estado === 'activo');
  versiones.forEach(v => update('recetas', v.id, { estado: 'eliminado' }));
  if (r.estado === 'activo' && !versiones.some(v => v.id === r.id)) update('recetas', r.id, { estado: 'eliminado' });
  audit('Receta eliminada', 'recetas', r.id, `${r.nombre} v${r.version}`);
}
export const usosReceta = r => { const ids = new Set(q('recetas', x => x.grupo_id === r.grupo_id).map(x => x.id)); return q('menus', m => m.estado === 'activo' && ids.has(m.receta_id)).length; };

export function costoReceta(r) {
  return r.items.reduce((s, i) => s + i.cantidad * costoPromedio(i.producto_id, 'convencional'), 0);
}

export function guardarMenu({ fecha, comida, descripcion, receta_id, porciones }) {
  exigir('coal.operar', 'coal');
  const cur = q('menus', m => m.fecha === fecha && m.comida === comida && m.estado === 'activo')[0];
  const data = { fecha, comida, descripcion, receta_id: receta_id || null, porciones: +porciones || 0 };
  const row = cur ? update('menus', cur.id, data) : insert('menus', { ...data, id: `${currentUnit().id}:menu:${fecha}:${comida}` });
  audit('Menú registrado', 'menus', row.id, `${fecha} ${COMIDAS[comida]}: ${descripcion}`);
  return row;
}

// ---- Consumo diario ----
export function registrarConsumo({ fecha, comida, lineas, menu_id = null, nota = '' }) {
  exigir('coal.operar', 'coal');
  const clean = lineas.filter(l => l.producto_id && +l.cantidad > 0);
  if (!clean.length) throw new Error('Agregue productos consumidos.');
  // Validar inventario agrupando por producto+origen
  const need = {};
  clean.forEach(l => { const k = l.producto_id + '|' + (l.origen || 'convencional'); need[k] = r3((need[k] || 0) + +l.cantidad); });
  for (const k in need) {
    const [pid, origen] = k.split('|');
    const disp = stock(pid, origen);
    if (need[k] > disp) {
      const p = get('productos', pid);
      throw new Error(`Inventario ${ORIGENES[origen].toLowerCase()} insuficiente de ${p.nombre}: disponible ${disp} ${p.unidad_medida}.`);
    }
  }
  const out = clean.map(l => {
    const origen = l.origen || 'convencional';
    const costo_unit = costoPromedio(l.producto_id, origen);
    const c = insert('consumos', {
      fecha, comida, producto_id: l.producto_id, cantidad: r3(l.cantidad), origen, costo_unit,
      valor: r0(r3(l.cantidad) * costo_unit), menu_id, nota,
    }, { silent: true });
    addMov({
      producto_id: l.producto_id, modulo: 'coal', origen, fecha, tipo: 'consumo', salida: r3(l.cantidad), costo_unit,
      ref_tipo: 'consumo', ref_id: c.id, detalle: `Consumo ${COMIDAS[comida]}`,
    });
    return c;
  });
  save();
  audit('Consumo registrado', 'consumos', out[0].id, `${fecha} ${COMIDAS[comida]}: ${out.length} productos, $${out.reduce((s, c) => s + c.valor, 0)}`);
  return out;
}

export function anularConsumo(id, motivo) {
  if (!motivo) throw new Error('Indique el motivo de la anulación.');
  exigir('anular');
  const c = exigirActivo(get('consumos', id), 'El consumo');
  anularMovsRef('consumo', id);
  update('consumos', id, { estado: 'anulado', motivo });
  const p = get('productos', c.producto_id);
  // Si el víver ya se unió a otro, lo que vuelve al inventario pasa a ese otro.
  for (let v = p; v?.unido_a; v = get('productos', v.unido_a)) {
    const d = get('productos', v.unido_a);
    if (d) trasladarExistencias(v, d, v.unido_factor || 1);
  }
  audit('Anulación de consumo', 'consumos', id, `${c.fecha} ${p?.nombre} ${c.cantidad}`, motivo);
}

// ---- Víveres operacionales ----
export function registrarOperacional({ fecha, procedencia, documento, items, nota = '' }) {
  exigir('coal.operar', 'coal');
  const clean = items.filter(i => i.producto_id && +i.cantidad > 0).map(i => {
    const p = get('productos', i.producto_id);
    return { producto_id: p.id, nombre: p.nombre, unidad_medida: p.unidad_medida, cantidad: r3(i.cantidad), precio: +i.precio || 0 };
  });
  if (!clean.length) throw new Error('Agregue los víveres recibidos.');
  const neg = clean.find(l => l.precio < 0);
  if (neg) throw new Error(`El precio de ${neg.nombre} no puede ser negativo.`);
  const total = r0(clean.reduce((s, l) => s + l.cantidad * l.precio, 0));
  const o = insert('operacionales', { numero: nextSeq('operacional'), fecha, procedencia, documento, items: clean, total, nota }, { silent: true });
  clean.forEach(l => addMov({
    producto_id: l.producto_id, modulo: 'coal', origen: 'operacional', fecha, tipo: 'operacional', entrada: l.cantidad,
    costo_unit: l.precio, ref_tipo: 'operacional', ref_id: o.id, detalle: `Planilla ${documento || '#' + o.numero}`,
  }));
  save();
  audit('Víveres operacionales recibidos', 'operacionales', o.id, `${procedencia} — ${documento} $${total}`);
  return o;
}

export function anularOperacional(id, motivo) {
  if (!motivo) throw new Error('Indique el motivo de la anulación.');
  exigir('anular');
  const o = exigirActivo(get('operacionales', id), 'La planilla');
  for (const l of o.items) {
    if (stock(l.producto_id, 'operacional') - l.cantidad < 0) throw new Error(`No se puede anular: ${l.nombre} operacional ya fue consumido.`);
  }
  anularMovsRef('operacional', id);
  update('operacionales', id, { estado: 'anulado', motivo });
  audit('Anulación víveres operacionales', 'operacionales', id, `${o.documento} $${o.total}`, motivo);
}

// ---- Resúmenes COAL ----
export function resumenCoalDia(fecha, t = tarifas()) {
  const dia = diaCoal(fecha);
  const ap = aportesDia(dia, t, aportesArranche(fecha, t));
  const cons = q('consumos', c => c.fecha === fecha && c.estado === 'activo');
  const conv = cons.filter(c => c.origen === 'convencional').reduce((s, c) => s + c.valor, 0);
  const oper = cons.filter(c => c.origen === 'operacional').reduce((s, c) => s + c.valor, 0);
  const porComida = {};
  Object.keys(COMIDAS).forEach(k => {
    const cc = cons.filter(c => c.comida === k);
    porComida[k] = { conv: cc.filter(c => c.origen === 'convencional').reduce((s, c) => s + c.valor, 0), oper: cc.filter(c => c.origen === 'operacional').reduce((s, c) => s + c.valor, 0) };
  });
  const total = conv + oper;
  return {
    fecha, dia, aportes: ap, personas: ap.personas, consumos: cons, conv, oper, total, porComida,
    costoPersona: ap.personas ? total / ap.personas : 0,
    costoPersonaConv: ap.personas ? conv / ap.personas : 0,
    diferencia: ap.total - conv,
  };
}

export function balanceCoal(d1, d2) {
  const t = tarifas();
  const dias = [];
  for (let f = d1; f <= d2; f = addDays(f, 1)) dias.push(resumenCoalDia(f, t));
  const sum = k => dias.reduce((s, d) => s + d[k], 0);
  const aportes = { tripulacion: 0, militares: 0, civiles: 0, total: 0 };
  dias.forEach(d => { aportes.tripulacion += d.aportes.tripulacion; aportes.militares += d.aportes.militares; aportes.civiles += d.aportes.civiles; aportes.total += d.aportes.total; });
  const porComida = {};
  Object.keys(COMIDAS).forEach(k => {
    porComida[k] = { conv: dias.reduce((s, d) => s + d.porComida[k].conv, 0), oper: dias.reduce((s, d) => s + d.porComida[k].oper, 0) };
  });
  const compras = q('compras', c => c.modulo === 'coal' && c.estado === 'activo' && c.fecha >= d1 && c.fecha <= d2);
  const ops = q('operacionales', o => o.estado === 'activo' && o.fecha >= d1 && o.fecha <= d2);
  const gastos = q('gastos', g => g.modulo === 'coal' && g.estado === 'activo' && g.fecha >= d1 && g.fecha <= d2);
  const personasDia = sum('personas');
  const conv = sum('conv'), oper = sum('oper');
  const diasServicio = dias.filter(d => d.personas > 0).length;
  const totalGastos = gastos.reduce((s, g) => s + g.valor, 0);
  const pConv = perdidasCorte('coal', d1, d2, 'convencional'), pOper = perdidasCorte('coal', d1, d2, 'operacional');
  return {
    d1, d2, dias, diasServicio, personasDia,
    perdidas: { conv: pConv, oper: pOper },
    promedioPersonas: diasServicio ? personasDia / diasServicio : 0,
    aportes,
    viveres: {
      comprados: compras.reduce((s, c) => s + c.total, 0),
      operacionales: ops.reduce((s, o) => s + o.total, 0),
    },
    consumo: { conv, oper, total: conv + oper, porComida },
    costos: {
      diario: diasServicio ? (conv + oper) / diasServicio : 0,
      porPersona: personasDia ? (conv + oper) / personasDia : 0,
      porPersonaConv: personasDia ? conv / personasDia : 0,
      operacional: oper,
    },
    gastos: totalGastos,
    inventario: {
      inicialConv: valorInventario('coal', addDays(d1, -1), 'convencional'),
      finalConv: valorInventario('coal', d2, 'convencional'),
      inicialOper: valorInventario('coal', addDays(d1, -1), 'operacional'),
      finalOper: valorInventario('coal', d2, 'operacional'),
    },
    resultado: {
      aportes: aportes.total,
      costoAlimentacion: conv + totalGastos + pConv.neto,
      diferencia: aportes.total - conv - totalGastos - pConv.neto,
      costoEconomico: conv + oper + totalGastos + pConv.neto + pOper.neto,
      diferenciaEconomica: aportes.total - conv - oper - totalGastos - pConv.neto - pOper.neto,
    },
  };
}

// Productos visibles para un módulo
export const productosModulo = modulo =>
  q('productos', p => p.modulo === modulo && p.estado === 'activo').sort((a, b) => a.nombre.localeCompare(b.nombre));


// ======================= MIGRACIÓN DESDE TREINTA =======================
// Trae de Treinta el estado actual, sin historial de ventas (no altera los balances):
//   productos: [{ nombre, categoria, codigo, cantidad, costo, precio, precioExterno, accion, producto_id }]
//     accion 'nuevo'  -> crea el producto con sus existencias como inventario inicial.
//     accion 'sumar'  -> el producto ya existe (producto_id): conserva nombre y precios de CANTINA
//                        y SUMA las existencias de Treinta a las que ya tiene.
//   clientes: [{ nombre, saldo, detalle, accion, cliente_id }]
//     accion 'nuevo'   -> crea el cliente con la deuda como saldo anterior.
//     accion 'asignar' -> el cliente ya existe (cliente_id): solo se le pone la deuda como saldo anterior.
// Cada producto y cliente guarda la marca de lo que ya recibió de Treinta, de modo que repetir
// la importación no duplica existencias ni deudas. Primero se valida todo; si algo falla no se guarda nada.
const unEspacio = s => String(s || '').split(/\s+/).filter(Boolean).join(' ');
export const claveNombre = s => unEspacio(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Deudas del archivo que el cliente todavía no tiene en su saldo anterior. Se compara compra
// por compra (fecha, descripción y valor, respetando repeticiones), no por cliente: así se
// puede importar primero un reporte parcial y después el completo sin duplicar ni perder nada.
const normDeuda = d => ({ fecha: String(d.fecha || ''), descripcion: String(d.descripcion || '').slice(0, 300), valor: r0(d.valor) });
const claveDeuda = d => `${d.fecha}|${d.descripcion}|${d.valor}`;
export function deudasNuevas(detalleArchivo, detalleExistente) {
  const ya = new Map();
  (detalleExistente || []).map(normDeuda).forEach(d => ya.set(claveDeuda(d), (ya.get(claveDeuda(d)) || 0) + 1));
  return (detalleArchivo || []).slice(0, 2000).map(normDeuda).filter(d => {
    const k = claveDeuda(d), n = ya.get(k) || 0;
    if (n > 0) { ya.set(k, n - 1); return false; }
    return true;
  });
}

export function importarTreinta({ productos = [], clientes = [] }) {
  if (!can('admin')) throw new Error('Solo el administrador de la unidad puede importar datos.');
  exigir('cantina.operar', 'cantina');

  // ---- 1. Validar todo antes de escribir ----
  const nombres = new Set(q('productos', p => p.modulo === 'cantina' && p.estado !== 'eliminado').map(p => claveNombre(p.nombre)));
  const planP = productos.map(p => {
    const nombre = unEspacio(p.nombre), k = claveNombre(nombre);
    if (!nombre) throw new Error('Hay un producto sin nombre en el archivo.');
    if (p.accion === 'sumar') {
      const dest = get('productos', p.producto_id);
      if (!dest || dest.modulo !== 'cantina') throw new Error(`No se encontró el producto existente para "${nombre}".`);
      if ((dest.treinta || []).includes(k)) throw new Error(`"${nombre}" ya se había sumado a "${dest.nombre}". Quítelo de la importación.`);
      return { ...p, nombre, k, dest };
    }
    if (nombres.has(k)) throw new Error(`Ya existe un producto llamado "${nombre}". Elija "Sumar a existente" o no lo importe.`);
    nombres.add(k);
    return { ...p, nombre, k, dest: null };
  });
  const yaClientes = new Set(q('clientes', c => c.estado === 'activo').map(c => claveNombre(nombreCliente(c))));
  const planC = clientes.map(c => {
    const nombre = unEspacio(c.nombre), k = claveNombre(nombre), saldo = r0(c.saldo);
    if (!nombre || !(saldo > 0)) throw new Error('Hay una deuda sin nombre o sin valor en el archivo.');
    if (c.accion === 'asignar') {
      const dest = get('clientes', c.cliente_id);
      if (!dest || dest.estado !== 'activo') throw new Error(`No se encontró el cliente existente para "${nombre}".`);
      return { ...c, nombre, k, saldo, dest };
    }
    if (yaClientes.has(k)) throw new Error(`Ya existe un cliente llamado "${nombre}". Asígnele la deuda en lugar de crearlo.`);
    yaClientes.add(k);
    return { ...c, nombre, k, saldo, dest: null };
  });

  // ---- 2. Guardar ----
  const res = { productos: 0, sumados: 0, unidadesSumadas: 0, valorInventario: 0, clientes: 0, asignados: 0, sinCambios: 0, deuda: 0 };
  for (const p of planP) {
    const costo = Math.max(0, +p.costo || 0), cantidad = Math.max(0, r3(p.cantidad));
    if (p.dest) {
      if (cantidad > 0) {
        addMov({ producto_id: p.dest.id, tipo: 'inicial', entrada: cantidad, costo_unit: costo, detalle: `Existencias traídas de Treinta (${p.nombre})` });
        res.unidadesSumadas += cantidad;
      }
      update('productos', p.dest.id, { treinta: [...(p.dest.treinta || []), p.k] });
      audit('Existencias sumadas desde Treinta', 'productos', p.dest.id, `${p.dest.nombre}: +${cantidad} ${p.dest.unidad_medida} (en Treinta: ${p.nombre})`);
      res.sumados++;
    } else {
      const data = { modulo: 'cantina', nombre: p.nombre, categoria: unEspacio(p.categoria), unidad_medida: 'UND', stock_min: 0, foto: '📦', treinta: [p.k] };
      if (p.codigo) data.codigo = String(p.codigo);
      crearProducto({ ...data, _precio: { compra: r0(costo), tripulacion: r0(p.precio), externo: r0(p.precioExterno ?? p.precio) } },
        cantidad > 0 ? { cantidad, costo } : null);
      res.productos++;
    }
    res.valorInventario += cantidad * costo;
  }
  for (const c of planC) {
    const detalle = (c.detalle || []).slice(0, 2000).map(normDeuda);
    if (c.dest) {
      const actual = get('clientes', c.dest.id); // puede haber recibido otra deuda en esta misma importación
      // Solo entran las compras que el cliente aún no tiene (permite completar un reporte parcial).
      const nuevas = deudasNuevas(detalle, actual.saldo_inicial_detalle);
      const monto = nuevas.reduce((s, d) => s + d.valor, 0);
      if (!nuevas.length) { res.sinCambios++; continue; }
      update('clientes', actual.id, {
        saldo_inicial: (actual.saldo_inicial || 0) + monto, saldo_inicial_origen: 'Treinta', saldo_inicial_fecha: actual.saldo_inicial_fecha || todayStr(),
        saldo_inicial_detalle: [...(actual.saldo_inicial_detalle || []), ...nuevas],
        treinta: (actual.treinta || []).includes(c.k) ? actual.treinta : [...(actual.treinta || []), c.k],
      });
      audit('Deuda traída de Treinta', 'clientes', actual.id, `${nombreCliente(actual)}: +$${monto} en ${nuevas.length} compra(s) (en Treinta: ${c.nombre}); saldo anterior ahora $${(actual.saldo_inicial || 0) + monto}`);
      res.asignados++;
      res.deuda += monto;
      continue;
    } else {
      // Treinta guarda el nombre en un solo campo; entra completo en "apellido" y se puede editar después.
      const row = insert('clientes', {
        tipo: 'tripulacion', grado: '', apellido: c.nombre, nombre: '', telefono: '',
        saldo_inicial: c.saldo, saldo_inicial_origen: 'Treinta', saldo_inicial_fecha: todayStr(), saldo_inicial_detalle: detalle, treinta: [c.k],
      });
      audit('Cliente importado', 'clientes', row.id, `${c.nombre}: saldo anterior $${c.saldo} (Treinta)`);
      res.clientes++;
    }
    res.deuda += c.saldo;
  }
  save();
  audit('Importación desde Treinta', 'unidades', currentUnit().id,
    `${res.productos} productos nuevos, ${res.sumados} con existencias sumadas (inventario traído $${r0(res.valorInventario)}); ` +
    `${res.asignados} deudas a clientes existentes y ${res.clientes} clientes nuevos (por cobrar $${res.deuda})`);
  return res;
}

// Corrige a mano el saldo anterior de un cliente (por ejemplo, un abono hecho en el sistema
// anterior que el reporte no reflejaba). Solo el administrador; queda en la auditoría.
export function ajustarSaldoAnterior(cliente_id, valor, motivo) {
  if (!can('admin')) throw new Error('Solo el administrador de la unidad puede corregir el saldo anterior.');
  exigir('cantina.operar', 'cantina');
  const c = get('clientes', cliente_id);
  if (!c) throw new Error('Cliente no encontrado.');
  const nuevo = r0(valor);
  if (!(nuevo >= 0)) throw new Error('El saldo anterior no puede ser negativo.');
  if (!String(motivo || '').trim()) throw new Error('Indique el motivo de la corrección.');
  const antes = c.saldo_inicial || 0;
  if (nuevo === antes) return c;
  const row = update('clientes', c.id, {
    saldo_inicial: nuevo, saldo_inicial_fecha: c.saldo_inicial_fecha || todayStr(),
    saldo_inicial_origen: c.saldo_inicial_origen || 'Ajuste manual',
    saldo_inicial_ajustes: [...(c.saldo_inicial_ajustes || []), { fecha: todayStr(), antes, despues: nuevo, motivo: String(motivo).trim().slice(0, 200) }],
  });
  audit('Corrección de saldo anterior', 'clientes', c.id, `${nombreCliente(c)}: $${antes} → $${nuevo}`, String(motivo).trim());
  return row;
}
