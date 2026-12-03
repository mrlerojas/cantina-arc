// Interpreta los libros de Excel con que se lleva el COAL: la planilla de arranche
// (hoja CONTROL ARRANCHE: personal × días con marcas C / M / A) y el inventario de víveres
// (hoja INVENTARIO del libro de partes diarios). No guarda nada.

const limpio = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const clave = s => limpio(s).toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const num = v => { const t = String(v ?? '').trim(); if (!t) return null; const n = Number(t.replace(',', '.')); return Number.isFinite(n) ? n : null; };
// Serial de fecha de Excel -> 'AAAA-MM-DD'
export function fechaExcel(v) {
  const n = num(v);
  if (!(n > 30000 && n < 80000)) return null;
  return new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000).toISOString().slice(0, 10);
}

// ---------------- Planilla de arranche ----------------
// -> { hoja, periodo, fechas:[...], personas:[{ fila, grado, nombre, tipo, modalidad, tarifas:{C,M,A}, marcas:{fecha:'C'} }], avisos }
export function interpretarPlanilla(hojas) {
  for (const h of hojas) {
    const i = h.filas.findIndex(f => f.some(c => clave(c) === 'APELLIDOS Y NOMBRES') && f.some(c => clave(c) === 'MODALIDAD'));
    if (i < 0) continue;
    const cab = h.filas[i].map(clave);
    const cNro = cab.findIndex(c => c === 'NRO' || c === 'NO');
    const cGrado = cab.indexOf('GRADO'), cNombre = cab.indexOf('APELLIDOS Y NOMBRES'), cMod = cab.indexOf('MODALIDAD');
    const fechas = {};
    cab.forEach((c, j) => { if (j > cMod) { const f = fechaExcel(h.filas[i][j]); if (f) fechas[j] = f; } });
    if (!Object.keys(fechas).length) continue;
    // Columnas de tarifa: la que sigue a los encabezados "A", "C", "M" (V/DIARIO).
    const tarifaCol = {};
    ['A', 'C', 'M'].forEach(k => { const j = cab.findIndex((c, jj) => c === k && /V.?DIARIO/.test(cab[jj + 1] || '')); if (j >= 0) tarifaCol[k] = j + 1; });
    const avisos = [], personas = [], vistos = {};
    let raras = 0, externos = false;
    for (let r = i + 1; r < h.filas.length; r++) {
      const f = h.filas[r];
      const g = limpio(f[cGrado]), n = limpio(f[cNombre]);
      if (/^TOTAL/i.test(g) || /^TOTAL/i.test(n)) break; // fin de la lista
      if (!g && !n) continue;
      if (cNro >= 0 && !num(f[cNro])) continue;
      // Nombre: el personal externo suele escribirse completo ("MA2 ARANGO") en la columna de grado.
      let grado = g, nombre = n;
      if (!nombre) { nombre = g; grado = ''; } else if (/\s/.test(g)) grado = '';
      const esExterno = /EXTERNO/i.test(g + ' ' + n);
      nombre = limpio(nombre.replace(/PERSONAL\s+MILITAR\s+EXTERNO/i, '').replace(/[()]/g, ' '));
      const tarifas = {};
      Object.entries(tarifaCol).forEach(([k, j]) => { const v = num(f[j]); if (v != null && v >= 0) tarifas[k] = v; });
      // Desde el primer externo, los siguientes también lo son (la planilla los lista al final).
      if (esExterno || (tarifas.C || 0) > 20000 || (externos && !grado)) externos = true;
      const tipo = externos ? 'externo' : 'tripulacion';
      const marcas = {};
      Object.entries(fechas).forEach(([j, fecha]) => {
        const m = clave(f[j]);
        if (['C', 'M', 'A'].includes(m)) marcas[fecha] = m; else if (m) raras++;
      });
      const k = clave(grado + ' ' + nombre);
      if (vistos[k]) { Object.assign(vistos[k].marcas, marcas); avisos.push(`${nombre} aparece dos veces; se unieron sus marcas.`); continue; }
      const p = { fila: r + 1, grado, nombre, tipo, modalidad: clave(f[cMod]) || 'COMPLETO', tarifas, marcas };
      vistos[k] = p; personas.push(p);
    }
    if (raras) avisos.push(`${raras} casilla(s) con letras distintas de C, M o A no se importan.`);
    const lista = Object.values(fechas).sort();
    const periodo = limpio(h.filas.slice(0, i).flat().find(c => /PERIODO/i.test(c)) || '');
    return { hoja: h.nombre, periodo, fechas: lista, personas, avisos };
  }
  return null;
}

// ---------------- Inventario de víveres ----------------
// -> { hoja, lotes:[{ nombre, unidad, proveedor, cantidad, costo, origen }], totales:{convencional, operacional}, avisos }
export function interpretarInventarioCoal(hojas) {
  const orden = [...hojas].sort((a, b) => (clave(b.nombre) === 'INVENTARIO') - (clave(a.nombre) === 'INVENTARIO'));
  for (const h of orden) {
    const i = h.filas.findIndex(f => f.some(c => clave(c) === 'ARTICULO') && f.some(c => clave(c) === 'CANTIDAD'));
    if (i < 0) continue;
    const cab = h.filas[i].map(clave);
    const col = n => cab.findIndex(c => c.startsWith(n));
    const cA = col('ARTICULO'), cU = col('UNIDAD'), cP = col('PROVEEDOR'), cQ = col('CANTIDAD'), cV = col('VALOR UN');
    if (cV < 0) continue;
    const lotes = [], totales = {}, avisos = [];
    let origen = null;
    h.filas.forEach((f, r) => {
      const a = clave(f[cA]);
      if (a.startsWith('INVENTARIO DE VIVERES CONVEN')) { origen = 'convencional'; return; }
      if (a.startsWith('INVENTARIO DE VIVERES OPERAC')) { origen = 'operacional'; return; }
      if (a.startsWith('TOTAL VIVERES CONVEN')) { totales.convencional = num(f[cV + 1]); return; }
      if (a.startsWith('TOTAL VIVERES OPERAC')) { totales.operacional = num(f[cV + 1]); return; }
      if (r <= i || !a || a === 'ARTICULO' || a.startsWith('TOTAL')) return;
      const cantidad = num(f[cQ]) || 0, costo = num(f[cV]) || 0;
      if (!(cantidad > 0)) return;
      if (!(costo > 0)) avisos.push(`${limpio(f[cA])} no tiene valor unitario.`);
      lotes.push({
        nombre: limpio(f[cA]), unidad: clave(f[cU]) || 'UND', proveedor: limpio(f[cP]),
        cantidad: Math.round(cantidad * 1000) / 1000, costo, origen: origen || 'convencional',
      });
    });
    if (!lotes.length && !Object.keys(totales).length) continue;
    return { hoja: h.nombre, lotes, totales, avisos };
  }
  return null;
}

// Libro cifrado con contraseña: no es un ZIP sino un archivo OLE (D0 CF 11 E0).
export async function esExcelCifrado(file) {
  const b = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0;
}
