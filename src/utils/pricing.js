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
 * Calcula el costo total de un servicio dividiendo el tiempo hora por hora
 * para aplicar la tarifa correspondiente (Base, Fin de Semana, Feriado).
 * 
 * @param {Date} fechaInicio 
 * @param {Date} fechaFin 
 * @param {Object} tarifas Objeto {baseHora, finDeSemanaHora, festivoHora}
 * @param {Object} [opciones] { retencionHonorarios?: boolean, tasaRetencion?: number }
 * @returns {Object} { total, desglose, horas, retencionHonorarios, liquidoPrestadora, tasaRetencion, incluyeBoletaHonorarios }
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
  const aplicarRetencion = Boolean(opciones?.retencionHonorarios);
  const tasaRetencion = Number.isFinite(opciones?.tasaRetencion)
    ? opciones.tasaRetencion
    : TASA_RETENCION_HONORARIOS;
  const retencionHonorarios = aplicarRetencion ? Math.round(total * tasaRetencion / 100) : 0;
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
    tasaRetencion: aplicarRetencion ? tasaRetencion : null,
    incluyeBoletaHonorarios: aplicarRetencion
  };
}