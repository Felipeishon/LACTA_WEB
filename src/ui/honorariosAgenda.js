// Preferencia visual del navegador para mostrar u ocultar la retención de honorarios
// en las tarjetas de "Mi Agenda" de la prestadora (cuidadora o consejera).
const STORAGE_KEY = 'lacta_mostrar_retencion_honorarios';

export function mostrarRetencionHonorarios() {
  try {
    const valor = localStorage.getItem(STORAGE_KEY);
    return valor === null ? true : valor === '1';
  } catch {
    return true;
  }
}

function guardarMostrarRetencionHonorarios(activo) {
  try {
    localStorage.setItem(STORAGE_KEY, activo ? '1' : '0');
  } catch {
    // Si el navegador bloquea el almacenamiento, la preferencia dura solo la sesión.
  }
}

export function htmlToggleRetencionHonorarios() {
  const activo = mostrarRetencionHonorarios();
  return `
    <label class="inline-flex items-center gap-2 text-xs font-bold text-gray-600 cursor-pointer mt-3 select-none">
      <input type="checkbox" id="toggle-mostrar-honorarios" class="accent-[#e87a30] w-4 h-4" ${activo ? 'checked' : ''}>
      Mostrar retención de honorarios en las citas
    </label>
  `;
}

export function enlazarToggleRetencionHonorarios() {
  const chk = document.getElementById('toggle-mostrar-honorarios');
  if (!chk) return;
  const aplicar = () => {
    document.querySelectorAll('.honorarios-detalle').forEach(el => {
      el.classList.toggle('hidden', !chk.checked);
    });
  };
  chk.addEventListener('change', () => {
    guardarMostrarRetencionHonorarios(chk.checked);
    aplicar();
  });
  aplicar();
}
