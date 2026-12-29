// src/views/shared/tarifas.js
import { saveUserTarifas } from '../../api/firestore.js';
import { showToast } from '../../ui/notifications.js';
import {
  TASA_RETENCION_HONORARIOS,
  formatearMontoCLP,
  precioFinalDesdeLiquido,
  liquidoDesdePrecioFinal,
  calcularCostoServicio,
  formatearDesgloseSimple
} from '../../utils/pricing.js';

export function renderTarifasForm(dashboardContent, userData, uid, currentRole = 'consejera') {
  const isConsejera = currentRole === 'consejera';
  const isCuidadora = currentRole === 'cuidadora';

  const tarifas = userData.tarifas || {};
  const emiteBoletaInicial = tarifas.emiteBoleta !== false;
  const tasaTexto = String(TASA_RETENCION_HONORARIOS).replace('.', ',');
  const etiquetaMontoInicial = emiteBoletaInicial
    ? 'Líquido que quiero recibir por hora'
    : 'Total que paga la familia por hora';
  const ayudaBoletaInicial = emiteBoletaInicial
    ? `Escribe lo que quieres recibir líquido por hora. La familia verá el total con la retención sumada (${tasaTexto}% vigente).`
    : 'Escribe el total que paga la familia por hora. No se aplica retención de honorarios.';

  // Si la tarifa está guardada como precio final (lo que paga la familia), en modo boleta
  // mostramos su equivalente líquido; si no emite boleta, se muestra tal cual.
  const valorInicialTarifa = (precioFinal) => {
    const n = Number(precioFinal) || 0;
    if (n <= 0) return '';
    return emiteBoletaInicial ? String(liquidoDesdePrecioFinal(n)) : String(Math.round(n));
  };

  // Para la calculadora prellenamos con el líquido exacto (hasta 2 decimales) para que
  // al recalcular se reproduzca el mismo precio que hoy tiene guardado la prestadora.
  const valorLiquidoCalcInicial = (precioFinal) => {
    const n = Number(precioFinal) || 0;
    if (n <= 0) return '';
    if (!emiteBoletaInicial) return String(Math.round(n));
    return String(Math.round(n * (1 - TASA_RETENCION_HONORARIOS / 100) * 100) / 100);
  };

  // Tarifas iniciales de la calculadora (líquidas). Para consejera usa la modalidad
  // presencial si está activa; si no, la online.
  const baseConsejeraCalc = Number(tarifas.consejeraPresencialBase) || 0;
  const onlineConsejeraCalc = Number(tarifas.consejeraOnlineBase) || 0;
  const usarPresencialCalc = baseConsejeraCalc > 0
    || (Array.isArray(tarifas.modalidades) && tarifas.modalidades.includes('presencial'))
    || !(onlineConsejeraCalc > 0);
  const tarifaBaseCalc = isConsejera
    ? (usarPresencialCalc ? baseConsejeraCalc : onlineConsejeraCalc)
    : (Number(tarifas.cuidadoraBase) || 0);
  const tarifaFindeCalc = isConsejera
    ? (usarPresencialCalc ? (Number(tarifas.consejeraPresencialFinde) || 0) : (Number(tarifas.consejeraOnlineFinde) || 0))
    : (Number(tarifas.cuidadoraFinde) || 0);
  const calcBaseInicial = valorLiquidoCalcInicial(tarifaBaseCalc);
  const calcFindeInicial = valorLiquidoCalcInicial(tarifaFindeCalc || tarifaBaseCalc);

  // Fecha de hoy en formato local YYYY-MM-DD y opciones de hora cada 30 minutos.
  const hoyCalc = new Date();
  const fechaHoyCalc = `${hoyCalc.getFullYear()}-${String(hoyCalc.getMonth() + 1).padStart(2, '0')}-${String(hoyCalc.getDate()).padStart(2, '0')}`;
  const opcionesHoraCalc = (horaSeleccionada) => {
    const opciones = [];
    for (let h = 0; h < 24; h++) {
      for (const m of ['00', '30']) {
        const val = `${String(h).padStart(2, '0')}:${m}`;
        opciones.push(`<option value="${val}" ${val === horaSeleccionada ? 'selected' : ''}>${val}</option>`);
      }
    }
    return opciones.join('');
  };

  let formHTML = '';

  if (isConsejera) {
    const mods = tarifas.modalidades || [];
    const isPresencial = mods.includes('presencial');
    const isOnline = mods.includes('online');

    formHTML = `
      <div class="mb-5 pb-4 border-b border-gray-100">
        <label class="block text-sm font-bold text-[#181411] mb-2">Modalidad de Atención (Consejería)</label>
        <div class="flex gap-4">
          <label class="flex items-center gap-2 text-sm">
            <input type="checkbox" id="mod_presencial" value="presencial" class="form-checkbox text-[#e87a30]" ${isPresencial ? 'checked' : ''}>
            Presencial
          </label>
          <label class="flex items-center gap-2 text-sm">
            <input type="checkbox" id="mod_online" value="online" class="form-checkbox text-[#e87a30]" ${isOnline ? 'checked' : ''}>
            Online
          </label>
        </div>
      </div>

      <!-- Bloque de Tarifas Presenciales -->
      <div id="tarifas-presencial" class="${isPresencial ? 'block' : 'hidden'} mb-6 p-4 bg-gray-50 rounded-xl border border-gray-200">
        <h4 class="font-bold text-[#181411] mb-3 text-sm">🩺 Tarifas Presenciales</h4>
        <div class="space-y-4">
          <div>
            <label class="block text-xs font-bold text-gray-700 mb-1"><span class="tarifa-label-prefix">${etiquetaMontoInicial}</span> (Lunes a Viernes)</label>
            <div class="relative">
              <span class="absolute left-3 top-2 text-gray-500 font-bold">$</span>
              <input type="number" id="t_presencial_base" value="${valorInicialTarifa(tarifas.consejeraPresencialBase)}" min="0" class="tarifa-monto-input w-full pl-8 p-2 border border-[#e5dfdc] rounded-lg text-sm focus:ring-[#e87a30]">
            </div>
          </div>
          <div>
            <label class="block text-xs font-bold text-gray-700 mb-1"><span class="tarifa-label-prefix">${etiquetaMontoInicial}</span> (Fin de Semana y Festivos)</label>
            <div class="relative">
              <span class="absolute left-3 top-2 text-gray-500 font-bold">$</span>
              <input type="number" id="t_presencial_finde" value="${valorInicialTarifa(tarifas.consejeraPresencialFinde)}" min="0" class="tarifa-monto-input w-full pl-8 p-2 border border-[#e5dfdc] rounded-lg text-sm focus:ring-[#e87a30]">
            </div>
          </div>
        </div>
      </div>

      <!-- Bloque de Tarifas Online -->
      <div id="tarifas-online" class="${isOnline ? 'block' : 'hidden'} mb-6 p-4 bg-blue-50/50 rounded-xl border border-blue-100">
        <h4 class="font-bold text-[#181411] mb-3 text-sm">💻 Tarifas Online</h4>
        <div class="space-y-4">
          <div>
            <label class="block text-xs font-bold text-gray-700 mb-1"><span class="tarifa-label-prefix">${etiquetaMontoInicial}</span> (Lunes a Viernes)</label>
            <div class="relative">
              <span class="absolute left-3 top-2 text-gray-500 font-bold">$</span>
              <input type="number" id="t_online_base" value="${valorInicialTarifa(tarifas.consejeraOnlineBase)}" min="0" class="tarifa-monto-input w-full pl-8 p-2 border border-[#e5dfdc] rounded-lg text-sm focus:ring-[#e87a30]">
            </div>
          </div>
          <div>
            <label class="block text-xs font-bold text-gray-700 mb-1"><span class="tarifa-label-prefix">${etiquetaMontoInicial}</span> (Fin de Semana y Festivos)</label>
            <div class="relative">
              <span class="absolute left-3 top-2 text-gray-500 font-bold">$</span>
              <input type="number" id="t_online_finde" value="${valorInicialTarifa(tarifas.consejeraOnlineFinde)}" min="0" class="tarifa-monto-input w-full pl-8 p-2 border border-[#e5dfdc] rounded-lg text-sm focus:ring-[#e87a30]">
            </div>
          </div>
        </div>
      </div>
    `;
  } else if (isCuidadora) {
    formHTML = `
      <div class="mb-6 p-4 bg-gray-50 rounded-xl border border-gray-100">
        <h4 class="font-bold text-[#181411] mb-3 text-sm">🍼 Tarifas de Cuidado (Presencial)</h4>
        <div class="space-y-4">
          <div>
            <label class="block text-xs font-bold text-gray-700 mb-1"><span class="tarifa-label-prefix">${etiquetaMontoInicial}</span> (Lunes a Viernes)</label>
            <div class="relative">
              <span class="absolute left-3 top-2 text-gray-500 font-bold">$</span>
              <input type="number" id="t_cuidadora_base" value="${valorInicialTarifa(tarifas.cuidadoraBase)}" required min="0" class="tarifa-monto-input w-full pl-8 p-2 border border-[#e5dfdc] rounded-lg text-sm focus:ring-[#e87a30]">
            </div>
          </div>
          <div>
            <label class="block text-xs font-bold text-gray-700 mb-1"><span class="tarifa-label-prefix">${etiquetaMontoInicial}</span> (Fin de Semana y Festivos)</label>
            <div class="relative">
              <span class="absolute left-3 top-2 text-gray-500 font-bold">$</span>
              <input type="number" id="t_cuidadora_finde" value="${valorInicialTarifa(tarifas.cuidadoraFinde)}" required min="0" class="tarifa-monto-input w-full pl-8 p-2 border border-[#e5dfdc] rounded-lg text-sm focus:ring-[#e87a30]">
            </div>
          </div>
        </div>
      </div>
    `;
  }

  dashboardContent.innerHTML = `
    <h3 class="font-bold text-2xl mb-2 text-[#181411]">Mis Tarifas 💵</h3>
    <p class="text-sm text-[#887263] mb-6">Configura el valor por hora de tus servicios.</p>
    
    <div class="glass-panel p-6 rounded-2xl max-w-lg border-t-4 border-[#e87a30]">
      <form id="form-tarifas" class="space-y-4">
        <div class="mb-5 pb-4 border-b border-gray-100">
          <label class="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" id="emite-boleta" class="mt-1 accent-[#e87a30] w-4 h-4" ${emiteBoletaInicial ? 'checked' : ''}>
            <span>
              <span class="block text-sm font-bold text-[#181411]">Emito boleta de honorarios</span>
              <span class="block text-xs text-[#887263] mt-1" id="emite-boleta-ayuda">${ayudaBoletaInicial}</span>
            </span>
          </label>
        </div>
        ${formHTML}
        <div class="pt-2">
          <button type="submit" id="btnGuardarTarifas" class="w-full bg-[#181411] hover:bg-[#e87a30] text-white font-bold py-3 rounded-xl text-sm transition-all shadow-md">
            Guardar Mis Tarifas
          </button>
        </div>
      </form>
    </div>

    <div class="glass-panel p-6 rounded-2xl max-w-lg border-t-4 border-[#887263] mt-6">
      <h4 class="font-bold text-lg text-[#181411]">🧮 Calculadora de honorarios</h4>
      <p class="text-xs text-[#887263] mb-4">Solo para ti: simula por tramos cuánto verá la familia y cuánto recibirás. El sistema separa las horas hábiles, de fin de semana y feriados (2026–2027). No modifica tus tarifas ni las reservas.</p>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1" for="calc-fecha">Fecha de inicio</label>
          <input type="date" id="calc-fecha" value="${fechaHoyCalc}" class="w-full p-2 border border-[#e5dfdc] rounded-lg text-sm focus:ring-[#e87a30]">
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1" for="calc-hora-inicio">Hora de inicio</label>
          <select id="calc-hora-inicio" class="w-full p-2 border border-[#e5dfdc] rounded-lg text-sm focus:ring-[#e87a30]">
            ${opcionesHoraCalc('09:00')}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1" for="calc-hora-fin">Hora de término</label>
          <select id="calc-hora-fin" class="w-full p-2 border border-[#e5dfdc] rounded-lg text-sm focus:ring-[#e87a30]">
            ${opcionesHoraCalc('10:00')}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1" for="calc-monto-base">Líquido por hora hábil ($)</label>
          <input type="number" id="calc-monto-base" min="0" step="0.01" value="${calcBaseInicial}" placeholder="Ej: 30000" class="w-full p-2 border border-[#e5dfdc] rounded-lg text-sm focus:ring-[#e87a30]">
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1" for="calc-monto-finde">Líquido por hora fin de semana y festivo ($)</label>
          <input type="number" id="calc-monto-finde" min="0" step="0.01" value="${calcFindeInicial}" placeholder="Ej: 35000" class="w-full p-2 border border-[#e5dfdc] rounded-lg text-sm focus:ring-[#e87a30]">
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1" for="calc-tasa">Retención (%)</label>
          <input type="number" id="calc-tasa" min="0" max="99.99" step="0.01" value="${TASA_RETENCION_HONORARIOS}" class="w-full p-2 border border-[#e5dfdc] rounded-lg text-sm focus:ring-[#e87a30]">
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1" for="calc-descuento">Descuento</label>
          <select id="calc-descuento" class="w-full p-2 border border-[#e5dfdc] rounded-lg text-sm focus:ring-[#e87a30]">
            <option value="0">Sin descuento</option>
            <option value="5">5%</option>
            <option value="10">10%</option>
          </select>
        </div>
      </div>
      <label class="flex items-center gap-2 text-sm text-[#181411] font-medium mt-3 cursor-pointer">
        <input type="checkbox" id="calc-con-boleta" class="accent-[#e87a30] w-4 h-4" ${emiteBoletaInicial ? 'checked' : ''}>
        Incluir boleta de honorarios (retención)
      </label>
      <div class="mt-4 p-4 bg-[#fff7ef] border border-[#f3d3b5] rounded-xl text-sm space-y-1">
        <p id="calc-turno-resumen" class="text-[11px] font-medium text-[#181411] mb-1"></p>
        <p id="calc-detalle-tramos" class="text-[11px] text-[#887263] mb-1"></p>
        <p id="calc-descuento-linea" class="hidden text-[11px] text-[#887263] mb-1"></p>
        <div class="flex justify-between">
          <span class="text-[#887263]">Total que verá la familia</span>
          <span id="calc-total-familia" class="font-black text-[#181411]">$0</span>
        </div>
        <div class="flex justify-between">
          <span class="text-[#887263]">Retención <span id="calc-retencion-detalle">(${tasaTexto}%)</span></span>
          <span id="calc-retencion" class="font-bold text-[#181411]">$0</span>
        </div>
        <div class="flex justify-between border-t border-[#f3d3b5] pt-1">
          <span class="font-bold text-[#181411]">Líquido a recibir</span>
          <span id="calc-liquido" class="font-black text-[#e87a30]">$0</span>
        </div>
      </div>
      <p class="text-[11px] text-[#887263] mt-2">Si la hora de término es igual o anterior a la de inicio, se entiende que termina al día siguiente. El descuento se aplica al total que paga la familia y lo asume la prestadora. Los feriados considerados son los nacionales de 2026 y 2027.</p>
    </div>
  `;

  // Calculadora de honorarios (solo referencial; no guarda nada)
  const calcFecha = document.getElementById('calc-fecha');
  const calcHoraInicio = document.getElementById('calc-hora-inicio');
  const calcHoraFin = document.getElementById('calc-hora-fin');
  const calcMontoBase = document.getElementById('calc-monto-base');
  const calcMontoFinde = document.getElementById('calc-monto-finde');
  const calcTasa = document.getElementById('calc-tasa');
  const calcDescuento = document.getElementById('calc-descuento');
  const calcConBoleta = document.getElementById('calc-con-boleta');
  const calcTurnoResumen = document.getElementById('calc-turno-resumen');
  const calcDetalleTramos = document.getElementById('calc-detalle-tramos');

  const formatearFechaHoraCalc = (date) => {
    const dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    return `${dias[date.getDay()]} ${date.getDate()} de ${meses[date.getMonth()]} ${date.getFullYear()}, ${hh}:${mm}`;
  };

  const actualizarCalculadora = () => {
    if (!calcFecha || !calcHoraInicio || !calcHoraFin || !calcMontoBase || !calcMontoFinde || !calcTasa) return;
    const conBoleta = Boolean(calcConBoleta?.checked);
    const tasa = conBoleta ? Math.max(0, Math.min(99.99, parseFloat(calcTasa.value) || 0)) : 0;
    const descuento = Math.max(0, Math.min(100, parseFloat(calcDescuento?.value) || 0));

    calcTasa.disabled = !conBoleta;
    calcTasa.classList.toggle('opacity-50', !conBoleta);
    const tasaTextoActual = String(tasa).replace('.', ',');
    const detalleRetencion = document.getElementById('calc-retencion-detalle');
    if (detalleRetencion) {
      detalleRetencion.textContent = conBoleta ? `(${tasaTextoActual}%)` : '(sin boleta)';
    }

    // Fecha de inicio + horas elegidas; si el término es igual o anterior, pasa al día siguiente.
    let inicio = null;
    let fin = null;
    if (calcFecha.value) {
      const partes = calcFecha.value.split('-').map(Number);
      if (partes.length === 3 && partes.every(n => Number.isFinite(n))) {
        const [hIni, mIni] = calcHoraInicio.value.split(':').map(Number);
        const [hFin, mFin] = calcHoraFin.value.split(':').map(Number);
        inicio = new Date(partes[0], partes[1] - 1, partes[2], hIni, mIni, 0, 0);
        fin = new Date(partes[0], partes[1] - 1, partes[2], hFin, mFin, 0, 0);
        if (isNaN(inicio.getTime()) || isNaN(fin.getTime())) {
          inicio = null;
          fin = null;
        } else if (fin <= inicio) {
          fin.setDate(fin.getDate() + 1);
        }
      }
    }
    const rangoValido = Boolean(inicio && fin);

    const lineaDescuento = document.getElementById('calc-descuento-linea');
    if (!rangoValido) {
      if (calcTurnoResumen) calcTurnoResumen.textContent = 'Elige la fecha de inicio.';
      if (calcDetalleTramos) calcDetalleTramos.textContent = '';
      document.getElementById('calc-total-familia').textContent = '$0';
      document.getElementById('calc-retencion').textContent = conBoleta ? '$0' : 'No aplica';
      document.getElementById('calc-liquido').textContent = '$0';
      if (lineaDescuento) {
        lineaDescuento.classList.add('hidden');
        lineaDescuento.textContent = '';
      }
      return;
    }

    if (calcTurnoResumen) {
      calcTurnoResumen.textContent = `Turno: ${formatearFechaHoraCalc(inicio)} → ${formatearFechaHoraCalc(fin)}`;
    }

    const liquidoBase = parseFloat(calcMontoBase.value) || 0;
    const liquidoFinde = parseFloat(calcMontoFinde.value) || liquidoBase;

    // Si hay boleta, los valores líquidos se convierten a precio final (con retención sumada)
    // para aplicar la misma tarifa por tramo que usan las reservas reales.
    const baseHora = conBoleta ? precioFinalDesdeLiquido(liquidoBase, tasa) : liquidoBase;
    const findeHora = conBoleta ? precioFinalDesdeLiquido(liquidoFinde, tasa) : liquidoFinde;

    const cotizacion = calcularCostoServicio(
      inicio,
      fin,
      { baseHora, finDeSemanaHora: findeHora, festivoHora: findeHora },
      { emiteBoleta: false }
    );

    const totalSinDescuento = cotizacion.total;
    const totalFamilia = Math.round(totalSinDescuento * (1 - descuento / 100));
    const retencion = conBoleta ? Math.round(totalFamilia * tasa / 100) : 0;
    const liquidoFinal = totalFamilia - retencion;

    if (calcDetalleTramos) {
      const resumenTramos = formatearDesgloseSimple(cotizacion);
      calcDetalleTramos.textContent = resumenTramos ? `Detalle: ${resumenTramos}` : '';
    }

    document.getElementById('calc-total-familia').textContent = formatearMontoCLP(totalFamilia);
    document.getElementById('calc-retencion').textContent = conBoleta ? formatearMontoCLP(retencion) : 'No aplica';
    document.getElementById('calc-liquido').textContent = formatearMontoCLP(liquidoFinal);

    if (lineaDescuento) {
      if (descuento > 0) {
        const dTxt = String(descuento).replace('.', ',');
        const descuentoMonto = totalSinDescuento - totalFamilia;
        lineaDescuento.textContent = `Descuento ${dTxt}% aplicado: ${formatearMontoCLP(totalSinDescuento)} → ${formatearMontoCLP(totalFamilia)} (−${formatearMontoCLP(descuentoMonto)})`;
        lineaDescuento.classList.remove('hidden');
      } else {
        lineaDescuento.classList.add('hidden');
        lineaDescuento.textContent = '';
      }
    }
  };

  [calcFecha, calcHoraInicio, calcHoraFin].forEach(el => el?.addEventListener('change', actualizarCalculadora));
  [calcMontoBase, calcMontoFinde, calcTasa].forEach(el => el?.addEventListener('input', actualizarCalculadora));
  calcDescuento?.addEventListener('change', actualizarCalculadora);
  calcConBoleta?.addEventListener('change', actualizarCalculadora);
  actualizarCalculadora();

  // Listeners para mostrar/ocultar los bloques dinámicamente si es Consejera
  if (isConsejera) {
    const chkPresencial = document.getElementById('mod_presencial');
    const chkOnline = document.getElementById('mod_online');
    const divPresencial = document.getElementById('tarifas-presencial');
    const divOnline = document.getElementById('tarifas-online');

    chkPresencial?.addEventListener('change', (e) => {
      divPresencial.classList.toggle('hidden', !e.target.checked);
      divPresencial.classList.toggle('block', e.target.checked);
    });

    chkOnline?.addEventListener('change', (e) => {
      divOnline.classList.toggle('hidden', !e.target.checked);
      divOnline.classList.toggle('block', e.target.checked);
    });
  }

  // Interruptor "Emito boleta de honorarios": convierte los montos visibles para
  // que el precio que paga la familia no salte al cambiar de modo.
  const chkEmiteBoleta = document.getElementById('emite-boleta');
  const inputsMonto = Array.from(document.querySelectorAll('.tarifa-monto-input'));
  let modoActual = emiteBoletaInicial;

  const actualizarTextosBoleta = (conBoleta) => {
    document.querySelectorAll('.tarifa-label-prefix').forEach(el => {
      el.textContent = conBoleta
        ? 'Líquido que quiero recibir por hora'
        : 'Total que paga la familia por hora';
    });
    const ayuda = document.getElementById('emite-boleta-ayuda');
    if (ayuda) {
      ayuda.textContent = conBoleta
        ? `Escribe lo que quieres recibir líquido por hora. La familia verá el total con la retención sumada (${tasaTexto}% vigente).`
        : 'Escribe el total que paga la familia por hora. No se aplica retención de honorarios.';
    }
  };

  chkEmiteBoleta?.addEventListener('change', () => {
    const conBoleta = chkEmiteBoleta.checked;
    if (conBoleta !== modoActual) {
      inputsMonto.forEach(inp => {
        const val = parseFloat(inp.value);
        if (!Number.isFinite(val) || val <= 0) return;
        inp.value = conBoleta
          ? String(liquidoDesdePrecioFinal(val))
          : String(Math.round(precioFinalDesdeLiquido(val)));
      });
      modoActual = conBoleta;
    }
    actualizarTextosBoleta(conBoleta);
  });

  document.getElementById('form-tarifas').onsubmit = async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btnGuardarTarifas');
    btn.disabled = true;
    btn.textContent = 'Guardando...';

    try {
      // Mantenemos las tarifas del otro rol si el usuario tiene ambos
      let nuevasTarifas = { ...tarifas };
      const conBoleta = Boolean(document.getElementById('emite-boleta')?.checked);
      nuevasTarifas.emiteBoleta = conBoleta;

      const leerMontoGuardado = (id) => {
        const el = document.getElementById(id);
        const valor = parseFloat(el?.value) || 0;
        if (valor <= 0) return 0;
        return conBoleta ? precioFinalDesdeLiquido(valor) : Math.round(valor);
      };

      if (isConsejera) {
        const chkP = document.getElementById('mod_presencial').checked;
        const chkO = document.getElementById('mod_online').checked;

        if (!chkP && !chkO) {
          showToast('Debes seleccionar al menos una modalidad', 'warning');
          btn.disabled = false;
          btn.textContent = 'Guardar Mis Tarifas';
          return;
        }

        const modalidades = [];
        if (chkP) modalidades.push('presencial');
        if (chkO) modalidades.push('online');
        nuevasTarifas.modalidades = modalidades;

        nuevasTarifas.consejeraPresencialBase = chkP ? leerMontoGuardado('t_presencial_base') : 0;
        nuevasTarifas.consejeraPresencialFinde = chkP ? leerMontoGuardado('t_presencial_finde') : 0;

        nuevasTarifas.consejeraOnlineBase = chkO ? leerMontoGuardado('t_online_base') : 0;
        nuevasTarifas.consejeraOnlineFinde = chkO ? leerMontoGuardado('t_online_finde') : 0;
      }

      if (isCuidadora) {
        nuevasTarifas.cuidadoraBase = leerMontoGuardado('t_cuidadora_base');
        nuevasTarifas.cuidadoraFinde = leerMontoGuardado('t_cuidadora_finde');
      }

      await saveUserTarifas(uid, nuevasTarifas);
      showToast('Tarifas guardadas exitosamente', 'success');
      userData.tarifas = nuevasTarifas;
    } catch (error) {
      showToast('Error al guardar las tarifas', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Guardar Mis Tarifas';
    }
  };
}
