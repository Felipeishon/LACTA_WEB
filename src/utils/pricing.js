// src/utils/pricing.js

// Lista de feriados nacionales de Chile (fuente: feriadoschilenos.cl, actualizado al 1 ene 2026).
// Se mantiene por año; al agregar un año nuevo, sumar sus fechas nacionales (sin feriados regionales/comunales ni bancarios).
const FERIADOS_CHILE = [
  // 2026
  '2026-01-01', '2026-04-03', '2026-04-04', '2026-05-01',
  '2026-05-21', '2026-06-21', '2026-06-29', '2026-07-16',
  '2026-08-15', '2026-09-18', '2026-09-19', '2026-10-12',
  '2026-10-31', '2026-11-01', '2026-12-08', '2026-12-25',
  // 2027
  '2027-01-01', '2027-03-26', '2027-03-27', '2027-05-01',
  '2027-05-21', '2027-06-21', '2027-06-28', '2027-07-16',
  '2027-08-15', '2027-09-17', '2027-09-18', '2027-09-19',
  '2027-10-11', '2027-10-31', '2027-11-01', '2027-12-08',
  '2027-12-25'
];

function fechaLocalISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Tasa de retención de la boleta de honorarios (Chile), en porcentaje.
// El monto total (tarifa) se mantiene: la retención se descuenta del pago a la prestadora.
// Actualizar este único valor cuando cambie la tasa.
export const TASA_RETENCION_HONORARIOS = 15.25;

/**
 * Elige las tarifas por hora según el servicio y la modalidad.
 * @param {Object} tarifas Documento de tarifas de la prestadora (usuarios/directorio)
 * @param {string} tipoServicio 'cuidadora' | 'consejera' (o los nombres usados en el panel: 'Cuidado...', 'Consejería...')
 * @param {string} [modalidad] 'online' | 'presencial' (para consejería; por defecto presencial)
 * @returns {{baseHora:number, finDeSemanaHora:number, festivoHora:number, modalidadEfectiva:string}}
 */
export function obtenerTarifasAplicables(tarifas, tipoServicio, modalidad) {
  if (!tarifas) {
    return { baseHora: 0, finDeSemanaHora: 0, festivoHora: 0, modalidadEfectiva: 'presencial' };
  }
  const esConsejera = /consejer|consultor/i.test(String(tipoServicio || ''));
  if (!esConsejera) {
    const base = tarifas.cuidadoraBase || 0;
    const finde = tarifas.cuidadoraFinde || base;
    return { baseHora: base, finDeSemanaHora: finde, festivoHora: finde, modalidadEfectiva: 'presencial' };
  }

  const modalidades = Array.isArray(tarifas.modalidades) ? tarifas.modalidades : [];
  let esOnline = String(modalidad || '').toLowerCase() === 'online';
  if (!modalidad && modalidades.length > 0 && !modalidades.includes('presencial') && modalidades.includes('online')) {
    esOnline = true;
  }

  if (esOnline) {
    const base = tarifas.consejeraOnlineBase || 0;
    const finde = tarifas.consejeraOnlineFinde || base;
    return { baseHora: base, finDeSemanaHora: finde, festivoHora: finde, modalidadEfectiva: 'online' };
  }
  const base = tarifas.consejeraPresencialBase || 0;
  const finde = tarifas.consejeraPresencialFinde || base;
  return { baseHora: base, finDeSemanaHora: finde, festivoHora: finde, modalidadEfectiva: 'presencial' };
}

/**
 * Convierte un monto líquido (lo que la prestadora quiere recibir) al precio final
 * que paga la familia, sumando la retención de honorarios vigente.
 * Ej.: líquido $30.000 con retención 15,25% -> precio final $35.398,23.
 */
export function precioFinalDesdeLiquido(montoLiquido, tasa = TASA_RETENCION_HONORARIOS) {
  const liquido = Number(montoLiquido) || 0;
  const t = Number.isFinite(Number(tasa)) ? Number(tasa) : TASA_RETENCION_HONORARIOS;
  const factor = 1 - (t / 100);
  if (!(factor > 0)) return Math.round(liquido);
  return Math.round((liquido / factor) * 100) / 100;
}

/**
 * Convierte un precio final (lo que paga la familia) al monto líquido equivalente
 * después de descontar la retención de honorarios.
 * Ej.: precio final $35.398,23 con retención 15,25% -> líquido $30.000.
 */
export function liquidoDesdePrecioFinal(montoFinal, tasa = TASA_RETENCION_HONORARIOS) {
  const monto = Number(montoFinal) || 0;
  const t = Number.isFinite(Number(tasa)) ? Number(tasa) : TASA_RETENCION_HONORARIOS;
  return Math.round(monto * (1 - (t / 100)));
}

/**
 * Calcula el costo total de un servicio dividiendo el tiempo hora por hora
 * para aplicar la tarifa correspondiente (Base, Fin de Semana, Feriado).
 * 
 * @param {Date} fechaInicio 
 * @param {Date} fechaFin 
 * @param {Object} tarifas Objeto {baseHora, finDeSemanaHora, festivoHora}
 * @param {Object} [opciones] { emiteBoleta?: boolean, tasaRetencion?: number }
 * @returns {Object} { total, desglose, horas, retencionHonorarios, liquidoPrestadora, tasaRetencion, emiteBoleta }
 */
export function calcularCostoServicio(fechaInicio, fechaFin, tarifas, opciones = {}) {
  let totalCost = 0;
  let currentHour = new Date(fechaInicio);
  
  const duracionMs = fechaFin.getTime() - fechaInicio.getTime();
  const horasTotales = duracionMs / (1000 * 60 * 60);

  let hrsBase = 0;
  let hrsFinde = 0;
  let hrsFestivo = 0;
  const feriadosAplicados = new Map();

  const tBase = tarifas?.baseHora || 0;
  const tFinde = tarifas?.finDeSemanaHora || tBase; 
  const tFest = tarifas?.festivoHora || tFinde;

  while (currentHour < fechaFin) {
    let nextHour = new Date(currentHour);
    nextHour.setHours(currentHour.getHours() + 1, 0, 0, 0);
    
    if (nextHour > fechaFin) nextHour = new Date(fechaFin);

    const fraccionHora = (nextHour.getTime() - currentHour.getTime()) / (1000 * 60 * 60);
    
    const dayOfWeek = currentHour.getDay(); // 0 (Dom) a 6 (Sab)
    const dateString = fechaLocalISO(currentHour);
    
    const esFeriado = FERIADOS_CHILE.includes(dateString);
    const esFinDeSemana = (dayOfWeek === 0 || dayOfWeek === 6);

    if (esFeriado) {
      totalCost += fraccionHora * tFest;
      hrsFestivo += fraccionHora;
      feriadosAplicados.set(dateString, (feriadosAplicados.get(dateString) || 0) + fraccionHora);
    } else if (esFinDeSemana) {
      totalCost += fraccionHora * tFinde;
      hrsFinde += fraccionHora;
    } else {
      totalCost += fraccionHora * tBase;
      hrsBase += fraccionHora;
    }

    currentHour = nextHour;
  }

  let desglose = `Duración total: ${horasTotales.toFixed(1)} hrs. `;
  if (hrsBase > 0) desglose += `(${hrsBase.toFixed(1)} hrs Base) `;
  if (hrsFinde > 0) desglose += `(${hrsFinde.toFixed(1)} hrs Fin de Semana) `;
  if (hrsFestivo > 0) desglose += `(${hrsFestivo.toFixed(1)} hrs Feriado) `;

  // Detalle visible de los feriados usados en el cálculo (fecha dd-mm y horas)
  const feriados = Array.from(feriadosAplicados.entries()).map(([fecha, horas]) => {
    const [y, m, d] = fecha.split('-');
    return { fecha, horas, etiqueta: `${d}-${m}` };
  });
  if (feriados.length > 0) {
    const detalle = feriados.map(f => `${f.etiqueta} (${f.horas.toFixed(1)} h)`).join(', ');
    desglose += `· Feriado(s): ${detalle}`;
  }

  const total = Math.round(totalCost);
  const emiteBoleta = opciones?.emiteBoleta !== false;
  const tasaRetencion = emiteBoleta
    ? (Number.isFinite(opciones?.tasaRetencion) ? opciones.tasaRetencion : TASA_RETENCION_HONORARIOS)
    : null;
  const retencionHonorarios = emiteBoleta ? Math.round(total * tasaRetencion / 100) : 0;
  const liquidoPrestadora = total - retencionHonorarios;

  return {
    total,
    desglose: desglose.trim(),
    horas: horasTotales,
    hrsBase,
    hrsFinde,
    hrsFestivo,
    feriados,
    retencionHonorarios,
    liquidoPrestadora,
    tasaRetencion,
    emiteBoleta
  };
}

/**
 * Formatea un monto en pesos chilenos.
 */
export function formatearMontoCLP(monto) {
  return `$${Math.round(Number(monto) || 0).toLocaleString('cl-CL')}`;
}

/**
 * Resumen corto para la familia (sin datos tributarios de la prestadora).
 * Ej.: "9 hrs base", "9 hrs (2 base + 7 fin de semana)", "3 hrs feriado (01-01)".
 */
export function formatearDesgloseSimple(cotizacion) {
  if (!cotizacion) return '';
  const fmtH = (n) => {
    const r = Math.round(Number(n) * 10) / 10;
    return Number.isInteger(r) ? String(r) : r.toFixed(1);
  };
  const tramos = [];
  if (cotizacion.hrsBase > 0) tramos.push(`${fmtH(cotizacion.hrsBase)} base`);
  if (cotizacion.hrsFinde > 0) tramos.push(`${fmtH(cotizacion.hrsFinde)} fin de semana`);
  if (cotizacion.hrsFestivo > 0) tramos.push(`${fmtH(cotizacion.hrsFestivo)} feriado`);
  if (tramos.length === 0) return '';
  const etiquetasFeriados = (cotizacion.feriados || []).map(f => f.etiqueta).join(', ');
  const total = `${fmtH(cotizacion.horas)} hrs`;
  if (tramos.length === 1) {
    if (cotizacion.hrsBase > 0) return `${total} base`;
    if (cotizacion.hrsFinde > 0) return `${total} fin de semana`;
    return `${total} feriado${etiquetasFeriados ? ` (${etiquetasFeriados})` : ''}`;
  }
  let texto = `${total} (${tramos.join(' + ')})`;
  if (cotizacion.hrsFestivo > 0 && etiquetasFeriados) texto += ` · Feriado: ${etiquetasFeriados}`;
  return texto;
}

/**
 * Montos para la prestadora a partir de una reserva.
 * Usa la retención/tasa guardadas en la reserva; si es una reserva antigua sin esos
 * campos, los calcula con la tasa vigente. Devuelve null si no hay costo registrado.
 */
export function obtenerMontosHonorariosReserva(app) {
  const total = Number(app?.costoTotal) || 0;
  if (total <= 0) return null;
  if (app?.emiteBoletaHonorarios === false) {
    return { total, tasa: 0, retencion: 0, liquido: total, conBoleta: false };
  }
  const tasaGuardada = Number(app?.tasaRetencionHonorarios);
  const tasa = Number.isFinite(tasaGuardada) && app?.tasaRetencionHonorarios !== null && app?.tasaRetencionHonorarios !== ''
    ? tasaGuardada
    : TASA_RETENCION_HONORARIOS;
  const retencionGuardada = app?.retencionHonorarios;
  const retencion = retencionGuardada !== undefined && retencionGuardada !== null && Number.isFinite(Number(retencionGuardada))
    ? Number(retencionGuardada)
    : Math.round(total * tasa / 100);
  return { total, tasa, retencion, liquido: total - retencion, conBoleta: true };
}