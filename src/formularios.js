import { db, auth } from './firebase.js';
import { collection, addDoc, doc, getDoc } from 'firebase/firestore';
import { getActiveProfessionals, getAvailableHoursForProfessional } from './api/firestore.js';
import { showToast } from './ui/notifications.js';
import { formatRut } from './rut.js';
import { initAuthHandlers } from './auth.js';
import { calcularCostoServicio, obtenerTarifasAplicables } from './utils/pricing.js';
import { emailService } from './api/emailService.js';

export function initFormularios() {
  const contactForm = document.getElementById('contactForm');
  contactForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submitButton = form.querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;

    try {
      const response = await fetch('https://api.web3forms.com/submit', {
        method: 'POST',
        body: new FormData(form)
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.message || 'No se pudo enviar el mensaje.');
      }

      showToast('¡Mensaje enviado con éxito! Te responderemos pronto.', 'success');
      form.reset();
    } catch (error) {
      console.error('Error al enviar el formulario de contacto:', error);
      showToast('Error al enviar el mensaje. Intenta nuevamente.', 'error');
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });

  const formReserva = document.getElementById('reservaForm');
  const servicio = document.getElementById('servicio') || document.getElementById('servicioAnon');
  const fechaInput = document.getElementById('fecha') || document.getElementById('fechaAnon');
  const hora = document.getElementById('horaCita') || document.getElementById('hora') || document.getElementById('horaAnon');
  
  // Nuevos campos opcionales o esperados para fecha/hora de término
  const fechaFinInput = document.getElementById('fechaFin') || document.getElementById('fechaFinAnon');
  const horaFinInput = document.getElementById('horaFin') || document.getElementById('horaFinAnon');
  
  const aviso = document.getElementById('avisoHorario') || document.getElementById('avisoHorarioAnon');
  const avisoReserva = document.getElementById('avisoReserva') || document.getElementById('avisoReservaAnon');
  const duracionInput = document.getElementById('duracion') || document.getElementById('duracionAnon');
  const modalAgendarCita = document.getElementById('modalAgendarCita');

  const profesionalSelect = document.getElementById('profesionalId') || document.getElementById('profesionalIdAnon') || document.getElementById('profesional');
  const labelProfesional = document.getElementById('labelProfesional') || document.getElementById('labelProfesionalAnon');

  // Contenedor visual para el resumen del precio estimado en el modal
  const resumenPrecioDiv = document.getElementById('resumenPrecio');
  const spanPrecioTotal = document.getElementById('precioTotal');
  const spanPrecioDesglose = document.getElementById('precioDesglose');
  const checkboxHonorarios = document.getElementById('desglosarHonorarios');
  const spanPrecioRetencion = document.getElementById('precioRetencion');
  let profesionalTarifasCache = null;
  let profesionalEmailCache = '';

  initAuthHandlers();

  if (servicio && profesionalSelect) {
    servicio.addEventListener('change', async (e) => {
      const selectedService = e.target.value;
      profesionalTarifasCache = null;
      profesionalEmailCache = '';
      if (resumenPrecioDiv) resumenPrecioDiv.classList.add('hidden');
      if (!selectedService) {
        labelProfesional.classList.add('hidden');
        profesionalSelect.disabled = true;
        profesionalSelect.innerHTML = '<option value="">Selecciona profesional...</option>';
        if (fechaInput) { fechaInput.value = ''; fechaInput.disabled = true; }
        if (hora) { hora.innerHTML = '<option value="">Selecciona fecha y profesional primero</option>'; hora.disabled = true; }
        return;
      }
      
      const rolStr = selectedService;
      profesionalSelect.innerHTML = '<option value="">Cargando profesionales...</option>';
      labelProfesional.classList.remove('hidden');
      profesionalSelect.disabled = true;
      
      try {
        let profesionales = [];
        let lastErr = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            profesionales = await getActiveProfessionals(rolStr);
            lastErr = null;
            break;
          } catch (err) {
            lastErr = err;
            await new Promise(r => setTimeout(r, 300));
          }
        }

        profesionalSelect.innerHTML = '<option value="">Selecciona profesional...</option>';
        if (lastErr) {
          profesionalSelect.innerHTML = '<option value="">Error al cargar profesionales</option>';
          profesionalSelect.disabled = true;
          labelProfesional.classList.remove('hidden');
          if (typeof showToast === 'function') showToast('No se pudieron cargar los profesionales.', 'error');
          if (fechaInput) { fechaInput.value = ''; fechaInput.disabled = true; }
          if (hora) { hora.innerHTML = '<option value="">Selecciona fecha y profesional primero</option>'; hora.disabled = true; }
          return;
        }

        if (!Array.isArray(profesionales) || profesionales.length === 0) {
          profesionalSelect.innerHTML = '<option value="">No hay profesionales disponibles</option>';
          profesionalSelect.disabled = true;
        } else {
          profesionales.forEach(p => {
             const opt = document.createElement('option');
             opt.value = p.id;
             opt.dataset.nombre = p.nombre;
             opt.textContent = p.nombre;
             profesionalSelect.appendChild(opt);
          });
          profesionalSelect.disabled = false;
          if (fechaInput) { fechaInput.value = ''; fechaInput.disabled = true; }
          if (hora) { hora.innerHTML = '<option value="">Selecciona fecha y profesional primero</option>'; hora.disabled = true; }
        }
      } catch (errOuter) {
        profesionalSelect.innerHTML = '<option value="">Error al cargar profesionales</option>';
        profesionalSelect.disabled = true;
      }
    });
  }

  // Al seleccionar profesional, precargamos sus tarifas desde Firestore
  if (profesionalSelect) {
    profesionalSelect.addEventListener('change', async (e) => {
      const profId = e.target.value;
      profesionalTarifasCache = null; 
      profesionalEmailCache = '';
      if (resumenPrecioDiv) resumenPrecioDiv.classList.add('hidden');

      if (!profId) {
        if (fechaInput) { fechaInput.value = ''; fechaInput.disabled = true; }
        if (hora) { hora.innerHTML = '<option value="">Selecciona fecha y profesional primero</option>'; hora.disabled = true; }
        return;
      }

      fechaInput.disabled = false;
      const today = new Date();
      const yyyy = today.getFullYear();
      const mm = String(today.getMonth() + 1).padStart(2, '0');
      const dd = String(today.getDate()).padStart(2, '0');
      fechaInput.min = `${yyyy}-${mm}-${dd}`;
      fechaInput.value = '';
      if (hora) { hora.innerHTML = '<option value="">Selecciona fecha y profesional primero</option>'; hora.disabled = true; }

      // Obtener tarifas del profesional seleccionado
      try {
        const docSnap = await getDoc(doc(db, 'directorio', profId));
        if (docSnap.exists()) {
          const profesionalData = docSnap.data();
          profesionalTarifasCache = profesionalData.tarifas || null;
          profesionalEmailCache = profesionalData.email || '';
        }
      } catch(err) {
        console.error("Error al cargar tarifas del profesional:", err);
      }
      procesarCalculoCita();
    });
  }

  if (fechaInput && hora && profesionalSelect) {
    fechaInput.addEventListener('change', async (e) => {
      const fechaVal = e.target.value;
      const profId = profesionalSelect.value;
      hora.innerHTML = '<option value="">Cargando horarios...</option>';
      hora.disabled = true;
      if (!fechaVal || !profId) {
        hora.innerHTML = '<option value="">Selecciona fecha y profesional primero</option>';
        return;
      }

      try {
        const available = await getAvailableHoursForProfessional(profId, fechaVal);
        if (!available || available.length === 0) {
          hora.innerHTML = '<option value="">No hay horarios disponibles</option>';
        } else {
          hora.innerHTML = '<option value="">Selecciona horario...</option>';
          available.forEach(h => {
            const opt = document.createElement('option');
            opt.value = h;
            opt.textContent = h;
            hora.appendChild(opt);
          });
          hora.disabled = false;
        }
      } catch (err) {
        hora.innerHTML = '<option value="">Error al obtener horarios</option>';
      }
    });
  }

  document.querySelectorAll('.input-rut').forEach(input => {
    input.addEventListener('input', (e) => {
      e.target.value = formatRut(e.target.value);
    });
  });

  function validarHorario() {
    if (!servicio || !fechaInput || !hora || !aviso) return true;
    const tipo = servicio.value;
    const fechaVal = fechaInput.value;
    const horaVal = hora.value;

    aviso.textContent = '';
    if (avisoReserva) avisoReserva.textContent = '';

    if (tipo === 'cuidadora') {
      return true;
    }

    if (tipo === 'consejera') {
      if (!fechaVal) return true;
      const dateObj = new Date(fechaVal + 'T00:00');
      const day = dateObj.getDay();

      if (day === 0) {
        aviso.textContent = 'Las consejeras no atienden los domingos.';
        return false;
      }
      if (horaVal) {
        const [hh] = horaVal.split(':');
        const hour = parseInt(hh, 10);
        if (day >= 1 && day <= 5) {
          if (hour < 8 || hour > 18) { aviso.textContent = 'Horario: 08:00 a 18:00'; return false; }
        } else if (day === 6) {
          if (hour < 9 || hour > 17) { aviso.textContent = 'Horario: 09:00 a 17:00'; return false; }
        }
      }
    }
    return true;
  }

  function calcularFechaFin(fechaVal, horaVal) {
    const inicio = new Date(`${fechaVal}T${horaVal}:00`);
    if (isNaN(inicio.getTime())) return null;
    if (fechaFinInput?.value && horaFinInput?.value) {
      const fin = new Date(`${fechaFinInput.value}T${horaFinInput.value}:00`);
      if (!isNaN(fin.getTime()) && fin > inicio) return fin;
    }
    const horas = parseInt(duracionInput?.value, 10);
    const duracionHoras = horas > 0 ? horas : 1;
    return new Date(inicio.getTime() + duracionHoras * 60 * 60 * 1000);
  }

  function mostrarResumenPrecio(inicio, fin, tipo) {
    if (!resumenPrecioDiv || !spanPrecioTotal || !spanPrecioDesglose) return;
    if (spanPrecioRetencion) spanPrecioRetencion.classList.add('hidden');
    if (!profesionalTarifasCache) {
      spanPrecioTotal.textContent = 'No disponible';
      spanPrecioDesglose.textContent = 'La profesional aún no tiene tarifas configuradas.';
      resumenPrecioDiv.classList.remove('hidden');
      return;
    }
    const tarifasAplicables = obtenerTarifasAplicables(profesionalTarifasCache, tipo);
    const tieneTarifa = tarifasAplicables.baseHora > 0 || tarifasAplicables.finDeSemanaHora > 0 || tarifasAplicables.festivoHora > 0;
    if (!tieneTarifa) {
      spanPrecioTotal.textContent = 'No disponible';
      spanPrecioDesglose.textContent = 'La profesional aún no tiene tarifas configuradas.';
      resumenPrecioDiv.classList.remove('hidden');
      return;
    }
    const aplicarRetencion = Boolean(checkboxHonorarios?.checked);
    const cotizacion = calcularCostoServicio(inicio, fin, tarifasAplicables, { retencionHonorarios: aplicarRetencion });
    spanPrecioTotal.textContent = `$${cotizacion.total.toLocaleString('cl-CL')}`;
    const modalidadTxt = /consejer/i.test(String(tipo || '')) ? ` · Modalidad ${tarifasAplicables.modalidadEfectiva}` : '';
    spanPrecioDesglose.textContent = `${cotizacion.desglose}${modalidadTxt}`;

    if (spanPrecioRetencion) {
      if (cotizacion.incluyeBoletaHonorarios) {
        const tasaTxt = String(cotizacion.tasaRetencion).replace('.', ',');
        spanPrecioRetencion.textContent = `Retención honorarios (${tasaTxt}%): $${cotizacion.retencionHonorarios.toLocaleString('cl-CL')} · Líquido a recibir: $${cotizacion.liquidoPrestadora.toLocaleString('cl-CL')}`;
        spanPrecioRetencion.classList.remove('hidden');
      } else {
        spanPrecioRetencion.classList.add('hidden');
      }
    }
    resumenPrecioDiv.classList.remove('hidden');
  }

  function procesarCalculoCita() {
    const esValido = validarHorario(); 
    if (!esValido) {
      if (resumenPrecioDiv) resumenPrecioDiv.classList.add('hidden');
      return false;
    }

    if (!fechaInput?.value || !hora?.value || (profesionalSelect && !profesionalSelect.value)) {
      if (resumenPrecioDiv) resumenPrecioDiv.classList.add('hidden');
      return true;
    }

    const dateInicio = new Date(`${fechaInput.value}T${hora.value}:00`);
    const dateFin = calcularFechaFin(fechaInput.value, hora.value);

    if (!dateFin || dateFin <= dateInicio) {
       if (aviso) aviso.textContent = 'La fecha/hora de fin debe ser posterior a la de inicio.';
       if (resumenPrecioDiv) resumenPrecioDiv.classList.add('hidden');
       return false;
    }

    mostrarResumenPrecio(dateInicio, dateFin, servicio?.value);
    return true;
  }

  if (servicio) servicio.addEventListener('change', procesarCalculoCita);
  if (fechaInput) fechaInput.addEventListener('change', procesarCalculoCita);
  if (hora) hora.addEventListener('change', procesarCalculoCita);
  if (fechaFinInput) fechaFinInput.addEventListener('change', procesarCalculoCita);
  if (horaFinInput) horaFinInput.addEventListener('change', procesarCalculoCita);
  if (duracionInput) duracionInput.addEventListener('input', procesarCalculoCita);
  if (checkboxHonorarios) checkboxHonorarios.addEventListener('change', procesarCalculoCita);

  if (formReserva) {
    formReserva.addEventListener('submit', async (e) => {
      e.preventDefault();

      if (!procesarCalculoCita()) {
        if (avisoReserva) avisoReserva.textContent = "Por favor, corrige el horario seleccionado.";
        return;
      }

      if (profesionalSelect && !profesionalSelect.disabled && !profesionalSelect.value) {
        showToast('Debes seleccionar un profesional para continuar.', 'warning');
        if (avisoReserva) avisoReserva.textContent = "Por favor, selecciona un profesional.";
        return;
      }

      const btnSubmit = formReserva.querySelector('button[type="submit"]');
      const originalText = btnSubmit.textContent;

      const data = Object.fromEntries(new FormData(formReserva).entries());
      const currentUser = auth.currentUser;

      if (profesionalSelect && profesionalSelect.value) {
         const selectedOption = profesionalSelect.options[profesionalSelect.selectedIndex];
         data.profesionalId = profesionalSelect.value;
         data.profesionalNombre = selectedOption.dataset.nombre || selectedOption.textContent;
      }

      // Calcular costo final para asegurar que se guarde correctamente en la base de datos
      let costoFinalGuardado = 0;
      let retencionHonorarios = 0;
      let liquidoPrestadora = 0;
      let tasaRetencionHonorarios = null;
      let incluyeBoletaHonorarios = Boolean(checkboxHonorarios?.checked);
      if (fechaInput?.value && hora?.value && profesionalTarifasCache && duracionInput?.value) {
          const start = new Date(`${fechaInput.value}T${hora.value}:00`);
          const end = calcularFechaFin(fechaInput.value, hora.value);
          const rolVal = servicio.value;
          if (end && end > start) {
            const objTarifas = obtenerTarifasAplicables(profesionalTarifasCache, rolVal);
            const costo = calcularCostoServicio(start, end, objTarifas, { retencionHonorarios: incluyeBoletaHonorarios });
            costoFinalGuardado = costo.total;
            retencionHonorarios = costo.retencionHonorarios;
            liquidoPrestadora = costo.liquidoPrestadora;
            tasaRetencionHonorarios = costo.tasaRetencion;
          }
      }

      btnSubmit.textContent = 'Enviando...';
      btnSubmit.disabled = true;

      try {
        await addDoc(collection(db, "reservas"), {
          ...data,
          uid: currentUser ? currentUser.uid : null,
          email: currentUser ? currentUser.email : (data.email || 'Anónimo'),
          costoTotal: costoFinalGuardado,
          incluyeBoletaHonorarios,
          tasaRetencionHonorarios,
          retencionHonorarios,
          liquidoPrestadora,
          creadoEn: new Date().toISOString(),
          estado: 'pendiente'
        });

        const servicioSeleccionado = servicio?.value || data.servicio || '';
        const modalidadSeleccionada = data.modalidad || '';
        const fechaSeleccionada = fechaInput?.value || data.fecha || '';
        const horaSeleccionada = hora?.value || data.hora || '';
        const nombreProfesional = data.profesionalNombre || profesionalSelect?.selectedOptions[0]?.textContent || 'Profesional';
        const correoPadre = data.email || '';
        void Promise.allSettled([
          emailService.sendBookingCreatedToProvider({
            profId: data.profesionalId,
            profEmail: profesionalEmailCache,
            profNombre: nombreProfesional,
            padreNombre: data.nombre || 'Padre/Madre',
            servicio: servicioSeleccionado,
            modalidad: modalidadSeleccionada,
            fecha: fechaSeleccionada,
            hora: horaSeleccionada
          }),
          ...(correoPadre && String(correoPadre).includes('@') ? [
            emailService.sendBookingCreatedToParent({
              padreEmail: correoPadre,
              padreNombre: data.nombre || 'Padre/Madre',
              profNombre: nombreProfesional,
              servicio: servicioSeleccionado,
              modalidad: modalidadSeleccionada,
              fecha: fechaSeleccionada,
              hora: horaSeleccionada
            })
          ] : [])
        ]);

        if (avisoReserva) avisoReserva.textContent = "Reserva enviada con éxito.";
        formReserva.reset();
        window.setTimeout(() => {
          modalAgendarCita?.close();
          if (window.location.pathname.includes('mi-cuenta')) {
            window.location.reload();
          }
        }, 1500);
      } catch (err) {
        console.error(err);
        if (avisoReserva) avisoReserva.textContent = "Error al enviar reserva.";
      } finally {
        btnSubmit.disabled = false;
        btnSubmit.textContent = originalText;
      }
    });
  }
}