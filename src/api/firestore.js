import { db, auth } from '../firebase.js';
import { collection, query, where, getDocs, updateDoc, doc, setDoc, getDoc, orderBy, limit, addDoc, deleteDoc, runTransaction, serverTimestamp, arrayUnion, writeBatch } from 'firebase/firestore';

export function buildDirectorioData(usuario) {
    const roles = Array.isArray(usuario.rol) ? usuario.rol : [usuario.rol].filter(Boolean);
    const esPrestador = roles.some(rol => ['consejera', 'cuidadora'].includes(rol));
    const data = {
        nombre: String(usuario.nombre || '').trim(),
        rol: roles,
        estado: usuario.estado
    };
    if (esPrestador) {
        data.email = String(usuario.email || '').trim();
        if (usuario.tarifas) data.tarifas = usuario.tarifas;
    }
    return data;
}

export async function getUserProfileWithSubcollections(uid) {
    try {
        const userRef = doc(db, 'usuarios', uid);
        const userSnap = await getDoc(userRef);
        if (!userSnap.exists()) {
            return null;
        }
        const userData = { id: userSnap.id, ...userSnap.data() };
        const [caregiverResult, counselorResult] = await Promise.allSettled([
            getDocs(collection(db, 'usuarios', uid, 'caregiverProfile')),
            getDocs(collection(db, 'usuarios', uid, 'counselorProfile'))
        ]);
        const userRoles = userData.rol?.map(r => r.toLowerCase()) || [];
        const hasCaregiverRole = userRoles.includes('cuidadora') || userRoles.includes('caregiver');
        const hasCounselorRole = userRoles.includes('consejera') || userRoles.includes('counselor');
        if (hasCaregiverRole && caregiverResult.status === 'rejected') {
            console.error('Error crítico al leer subcolección de cuidadora:', caregiverResult.reason);
            throw new Error('No se pudo cargar el perfil de cuidadora. Verifica las reglas de seguridad de Firestore.');
        }
        if (caregiverResult.status === 'fulfilled' && !caregiverResult.value.empty) {
            const docSnap = caregiverResult.value.docs[0];
            userData.caregiverProfile = { id: docSnap.id, ...docSnap.data() };
        }
        if (hasCounselorRole && counselorResult.status === 'rejected') {
            console.error('Error crítico al leer subcolección de consejera:', counselorResult.reason);
            throw new Error('No se pudo cargar el perfil de consejera. Verifica las reglas de seguridad de Firestore.');
        }
        if (counselorResult.status === 'fulfilled' && !counselorResult.value.empty) {
            const docSnap = counselorResult.value.docs[0];
            userData.counselorProfile = { id: docSnap.id, ...docSnap.data() };
        }
        return userData;
    } catch (error) {
        console.error('Error al obtener perfil del usuario con subcolecciones:', error);
        throw error;
    }
}

export async function fetchAdminStats() {
    try {
        const [
            activeUsersSnap,
            pendingUsersSnap,
            activeAppointmentsSnap,
            pendingAppointmentsSnap,
            completedAppointmentsSnap,
            consejerasSnap,
            cuidadorasSnap,
            fichasSnap,
            bitacorasSnap
        ] = await Promise.all([
            getDocs(query(collection(db, "usuarios"), where("estado", "==", "activo"))),
            getDocs(query(collection(db, "usuarios"), where("estado", "==", "pendiente"))),
            getDocs(query(collection(db, "reservas"), where("estado", "in", ["Pendiente", "pendiente", "Aprobado", "aprobado"]))),
            getDocs(query(collection(db, "reservas"), where("estado", "in", ["Pendiente", "pendiente"]))),
            getDocs(query(collection(db, "reservas"), where("estado", "in", ["completada", "Completada"]))),
            getDocs(query(collection(db, "usuarios"), where("rol", "array-contains", "consejera"))),
            getDocs(query(collection(db, "usuarios"), where("rol", "array-contains", "cuidadora"))),
            getDocs(collection(db, "fichas_atencion")),
            getDocs(collection(db, "bitacoras"))
        ]);
        return {
            totalUsers: activeUsersSnap.size + pendingUsersSnap.size,
            activeAppointments: activeAppointmentsSnap.size,
            pendingAppointments: pendingAppointmentsSnap.size,
            citasCompletadas: completedAppointmentsSnap.size,
            totalPrestadores: new Set([...consejerasSnap.docs.map(d => d.id), ...cuidadorasSnap.docs.map(d => d.id)]).size,
            pendingPrestadores: pendingUsersSnap.size,
            totalFichas: fichasSnap.size,
            totalBitacoras: bitacorasSnap.size
        };
    } catch (e) {
        console.error("Error al obtener estadísticas:", e);
        throw e;
    }
}

export async function fetchUserAppointments(uid, nidoId = null) {
    if (!uid) return [];

    try {
        const consultas = [
            query(collection(db, "reservas"), where("uid", "==", uid))
        ];
        if (nidoId) {
            consultas.push(query(collection(db, "reservas"), where("nidoId", "==", nidoId)));
        }

        const snapshots = await Promise.all(consultas.map(consulta => getDocs(consulta)));
        const citasPorId = new Map();
        snapshots.forEach(snap => {
            snap.docs.forEach(doc => citasPorId.set(doc.id, { id: doc.id, ...doc.data() }));
        });
        const docs = [...citasPorId.values()];
        return docs.sort((a, b) => {
            const tA = a.creadoEn?.toDate ? a.creadoEn.toDate().getTime() : new Date(a.creadoEn || 0).getTime();
            const tB = b.creadoEn?.toDate ? b.creadoEn.toDate().getTime() : new Date(b.creadoEn || 0).getTime();
            return tB - tA;
        });
    } catch (error) {
        console.error("Error al obtener citas del usuario:", error);
        throw error;
    }
}

export async function fetchServiceAppointments(servicio, uid) {
    if (!uid) return [];

    try {
        const tipoServicio = servicio === 'Consultor' ? 'Consultor'
            : servicio === 'Cuidador' ? 'Cuidadora'
                : servicio;
        const campoProfesional = servicio === 'Consultor' ? 'consejeraId'
            : servicio === 'Cuidador' ? 'cuidadoraId'
                : null;
        const consultas = [
            query(collection(db, "reservas"), where("profesionalId", "==", uid)),
            query(collection(db, "reservas"), where("prestadorId", "==", uid))
        ];
        if (campoProfesional) {
            consultas.push(query(collection(db, "reservas"), where(campoProfesional, "==", uid)));
        }

        const snapshots = await Promise.all(consultas.map(consulta => getDocs(consulta)));
        const citasPorId = new Map();
        snapshots.forEach(snap => {
            snap.docs.forEach(doc => citasPorId.set(doc.id, { id: doc.id, ...doc.data() }));
        });
        const all = [...citasPorId.values()];
        // Excluir citas canceladas o rechazadas de la vista activa
        const ESTADOS_EXCLUIDOS = ['cancelada', 'rechazada'];
        const activas = all.filter(a => {
            const estado = (a.estado || 'pendiente').toString().toLowerCase().trim();
            return !ESTADOS_EXCLUIDOS.includes(estado);
        });

        return activas.filter(a => {
            const coincideTipo = a.tipoServicio === tipoServicio;
            if (!uid) return coincideTipo;
            if (!campoProfesional) return coincideTipo;

            const idProfesional = a.profesionalId || a.prestadorId;
            return a[campoProfesional] === uid ||
                (coincideTipo && idProfesional === uid);
        });
    } catch (error) {
        console.error("Error al obtener citas del servicio:", error);
        throw error;
    }
}

export async function getPendingUsers() {
    try {
        const q = query(collection(db, "usuarios"), where("estado", "==", "pendiente"));
        const snap = await getDocs(q);
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error al obtener usuarios pendientes:", error);
        throw error;
    }
}

export async function getPendingAppointments() {
    try {
        const q = query(collection(db, "reservas"), where("estado", "in", ["Pendiente", "pendiente"]));
        const snap = await getDocs(q);
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error al obtener citas pendientes:", error);
        throw error;
    }
}

export async function getPendingTips() {
    try {
        const q = query(collection(db, "tips"), where("estado", "==", "pendiente"));
        const snap = await getDocs(q);
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error al obtener tips pendientes:", error);
        throw error;
    }
}

export async function getPendingPrestadores() {
    try {
        const q = query(collection(db, "usuarios"), where("estado", "==", "pendiente"));
        const snap = await getDocs(q);
        return snap.docs
            .map(doc => ({ id: doc.id, ...doc.data() }))
            .filter(user => {
                const roles = Array.isArray(user.rol) ? user.rol : [user.rol].filter(Boolean);
                return roles.includes('consejera') || roles.includes('cuidadora');
            });
    } catch (error) {
        console.error("Error al obtener prestadores pendientes:", error);
        throw error;
    }
}

export async function getActiveProfessionals(rolStr) {
    try {
        const q = query(collection(db, "directorio"), where("estado", "==", "activo"), where("rol", "array-contains", rolStr));
        const snap = await getDocs(q);
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error al obtener profesionales activos:", error);
        throw error;
    }
}

export async function getLatestUsers() {
    try {
        const q = query(collection(db, "usuarios"), orderBy("fechaRegistro", "desc"), limit(5));
        const snap = await getDocs(q);
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error al obtener últimos usuarios:", error);
        throw error;
    }
}

export async function getAllUsers() {
    try {
        const snap = await getDocs(collection(db, "usuarios"));
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error al obtener todos los usuarios:", error);
        throw error;
    }
}

export async function syncDirectorio() {
    const snap = await getDocs(collection(db, "usuarios"));
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 400) {
        const batch = writeBatch(db);
        docs.slice(i, i + 400).forEach(userDoc => {
            batch.set(doc(db, 'directorio', userDoc.id), buildDirectorioData(userDoc.data()));
        });
        await batch.commit();
    }
    return docs.length;
}

export async function getAllNidos() {
    try {
        const snap = await getDocs(collection(db, "nidos"));
        const docs = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        return docs.sort((a, b) => new Date(b.creadoEn || 0) - new Date(a.creadoEn || 0));
    } catch (error) {
        console.error("Error al obtener todos los nidos:", error);
        throw error;
    }
}

export async function updateUserProfile(uid, updateData) {
    const adminUid = auth.currentUser?.uid;
    const allowedRoles = ['padre', 'consejera', 'cuidadora', 'admin'];
    const allowedStatuses = ['activo', 'pendiente', 'inactivo'];
    const roles = Array.isArray(updateData.rol) ? [...new Set(updateData.rol)] : [];
    const changes = {
        nombre: String(updateData.nombre || '').trim(),
        email: String(updateData.email || '').trim(),
        telefono: String(updateData.telefono || '').trim(),
        rut: String(updateData.rut || '').trim(),
        estado: updateData.estado,
        rol: roles,
        puedeCrearTips: (roles.includes('consejera') || roles.includes('cuidadora')) &&
            updateData.puedeCrearTips === true
    };
    if (roles.includes('padre')) {
        const direccion = updateData.direccion || {};
        const calle = String(direccion.calle || '').trim();
        const numero = String(direccion.numero || '').trim();
        const departamento = String(direccion.departamento || '').trim();
        const comuna = String(direccion.comuna || '').trim();
        const referencia = String(direccion.referencia || '').trim();
        changes.direccion = {
            calle,
            numero,
            departamento,
            comuna,
            referencia,
            texto: [[calle, numero].filter(Boolean).join(' '), comuna].filter(Boolean).join(', ')
        };
    }
    if (roles.includes('consejera') || roles.includes('cuidadora')) {
        changes.referencias = String(updateData.referencias || '').trim();
        changes.certificadoUrl = updateData.certificadoUrl || null;
    }
    if (!adminUid || typeof uid !== 'string' || !uid.trim()) throw new Error('No se pudo identificar la actualización.');
    if (!changes.nombre || !changes.email || !allowedStatuses.includes(changes.estado)) throw new Error('Los datos del usuario no son válidos.');
    if (roles.length === 0 || roles.some(role => !allowedRoles.includes(role))) throw new Error('Los roles del usuario no son válidos.');

    await runTransaction(db, async transaction => {
        const adminRef = doc(db, 'usuarios', adminUid);
        const userRef = doc(db, 'usuarios', uid);
        const auditLogRef = doc(collection(db, 'auditLogs'));
        const adminSnap = await transaction.get(adminRef);
        if (!adminSnap.exists() || !Array.isArray(adminSnap.data().rol) || !adminSnap.data().rol.includes('admin')) {
            throw new Error('La cuenta actual no tiene permisos de administrador.');
        }
        const userSnap = await transaction.get(userRef);
        transaction.update(userRef, changes);
        transaction.set(doc(db, 'directorio', uid), buildDirectorioData({
            ...changes,
            tarifas: userSnap.exists() ? userSnap.data().tarifas : null
        }));
        transaction.set(auditLogRef, {
            adminUid, action: 'UPDATE_USER', targetType: 'USER', targetId: uid, changes, timestamp: serverTimestamp()
        });
    });
}

export async function deleteUserProfile(uid) {
    const adminUid = auth.currentUser?.uid;
    if (!adminUid || typeof uid !== 'string' || !uid.trim()) throw new Error('No se pudo identificar al usuario.');
    if (adminUid === uid) throw new Error('No puedes desactivar tu propia cuenta.');

    await runTransaction(db, async transaction => {
        const adminRef = doc(db, 'usuarios', adminUid);
        const userRef = doc(db, 'usuarios', uid);
        const auditLogRef = doc(collection(db, 'auditLogs'));
        const adminSnap = await transaction.get(adminRef);
        if (!adminSnap.exists() || !Array.isArray(adminSnap.data().rol) || !adminSnap.data().rol.includes('admin')) {
            throw new Error('La cuenta actual no tiene permisos de administrador.');
        }
        transaction.update(userRef, { estado: 'inactivo' });
        transaction.set(doc(db, 'directorio', uid), { estado: 'inactivo' }, { merge: true });
        transaction.set(auditLogRef, {
            adminUid, action: 'DELETE_USER', targetType: 'USER', targetId: uid, reason: 'Desactivado desde el panel de administración.', timestamp: serverTimestamp()
        });
    });
}

export async function getCaregiverBlockedDays(uid) {
    try {
        const q = query(collection(db, `usuarios/${uid}/bloqueos`), orderBy("date", "asc"));
        const snap = await getDocs(q);
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error cargando bloqueos:", error);
        throw error;
    }
}

export async function addCaregiverBlockedDay(uid, date, motivo) {
    try {
        const docRef = await addDoc(collection(db, `usuarios/${uid}/bloqueos`), { date, motivo, creadoEn: new Date().toISOString() });
        return docRef.id;
    } catch (error) {
        console.error("Error agregando bloqueo:", error);
        throw error;
    }
}

export async function removeCaregiverBlockedDay(uid, bloqueoId) {
    try {
        await deleteDoc(doc(db, `usuarios/${uid}/bloqueos`, bloqueoId));
    } catch (error) {
        console.error("Error eliminando bloqueo:", error);
        throw error;
    }
}

export async function saveConsejeraSchedule(uid, horarios) {
    try {
        await updateDoc(doc(db, "usuarios", uid), { horarios });
    } catch (error) {
        console.error("Error guardando horario:", error);
        throw error;
    }
}

export async function saveUserTarifas(uid, tarifas) {
    try {
        await updateDoc(doc(db, "usuarios", uid), { tarifas });
        await updateDoc(doc(db, "directorio", uid), { tarifas });
    } catch (error) {
        console.error("Error guardando tarifas:", error);
        throw error;
    }
}

export async function getAvailabilitySlots(uid, tipoServicio) {
    try {
        const q = query(collection(db, `usuarios/${uid}/disponibilidad`), orderBy("fechaInicio", "asc"));
        const snap = await getDocs(q);
        const slots = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        return tipoServicio ? slots.filter(slot => slot.tipoServicio === tipoServicio) : slots;
    } catch (error) {
        console.error("Error cargando slots de disponibilidad:", error);
        throw error;
    }
}

export async function getAvailableHoursForProfessional(uid, fecha) {
    try {
        if (!uid || !fecha) return [];
        const slots = await getAvailabilitySlots(uid);
        const matches = slots.filter(s => s.fechaInicio && s.fechaInicio.startsWith(fecha) && !s.reservado);
        const hours = matches.map(s => {
            const d = new Date(s.fechaInicio);
            const hh = String(d.getHours()).padStart(2, '0');
            const mm = String(d.getMinutes()).padStart(2, '0');
            return `${hh}:${mm}`;
        });
        const unique = Array.from(new Set(hours));
        unique.sort();
        return unique;
    } catch (error) {
        console.error('Error al obtener horas disponibles:', error);
        throw error;
    }
}

export async function addAvailabilitySlot(uid, slotData) {
    try {
        const data = {
            ...slotData,
            reservado: false,
            bookingId: null,
            creadoEn: serverTimestamp(),
            actualizadoEn: serverTimestamp(),
        };
        const docRef = await addDoc(collection(db, `usuarios/${uid}/disponibilidad`), data);
        return docRef.id;
    } catch (error) {
        console.error("Error agregando slot de disponibilidad:", error);
        throw error;
    }
}

export async function removeAvailabilitySlot(uid, slotId) {
    try {
        await deleteDoc(doc(db, `usuarios/${uid}/disponibilidad`, slotId));
    } catch (error) {
        console.error("Error eliminando slot de disponibilidad:", error);
        throw error;
    }
}

function generarSecretoNido() {
    const bytes = new Uint8Array(18);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export async function crearNidoFamiliar(uidUsuario, hijosArray) {
    try {
        if (!Array.isArray(hijosArray) || hijosArray.length === 0) throw new Error("Debe ingresar al menos un hijo/bebé.");
        const nuevoNidoRef = doc(collection(db, "nidos"));
        await setDoc(nuevoNidoRef, {
            hijos: hijosArray, padresUids: [uidUsuario], estado: 'activo', creadoEn: new Date().toISOString()
        });
        await updateDoc(doc(db, "usuarios", uidUsuario), { nidoId: nuevoNidoRef.id });
        return nuevoNidoRef.id;
    } catch (error) {
        console.error("Error al crear el nido familiar:", error);
        throw error;
    }
}

export async function obtenerCodigoNido(nidoId) {
    if (!nidoId) throw new Error("Falta el identificador del nido.");
    const secretoRef = doc(db, "nidos", nidoId, "privado", "invitacion");
    const secretoSnap = await getDoc(secretoRef);
    let secreto = secretoSnap.exists() ? secretoSnap.data().secreto : null;
    if (!secreto) {
        secreto = generarSecretoNido();
        await setDoc(secretoRef, { secreto, creadoEn: new Date().toISOString() });
    }
    return `${nidoId}.${secreto}`;
}

export async function unirseANidoConCodigo(uidUsuario, codigo) {
    const texto = String(codigo || '').trim();
    const punto = texto.indexOf('.');
    const nidoId = punto > 0 ? texto.slice(0, punto) : '';
    const secreto = punto > 0 ? texto.slice(punto + 1) : '';
    if (!/^[A-Za-z0-9]{10,40}$/.test(nidoId) || !secreto) throw new Error("CODIGO_INVALIDO");
    try {
        await setDoc(doc(db, "nidos", nidoId, "miembros", uidUsuario), { secreto, creadoEn: new Date().toISOString() });
    } catch (error) {
        if (error.code === 'permission-denied') throw new Error("CODIGO_INVALIDO");
        throw error;
    }
    try {
        await updateDoc(doc(db, "nidos", nidoId), { padresUids: arrayUnion(uidUsuario) });
    } catch (error) {
        if (error.code === 'permission-denied') throw new Error("CODIGO_INVALIDO");
        throw error;
    }
    await updateDoc(doc(db, "usuarios", uidUsuario), { nidoId });
    return nidoId;
}

export async function deleteNidoProfile(nidoId) {
    const adminUid = auth.currentUser?.uid;
    if (!adminUid || typeof nidoId !== 'string' || !nidoId.trim()) throw new Error('No se pudo identificar al nido.');
    await runTransaction(db, async transaction => {
        const adminRef = doc(db, 'usuarios', adminUid);
        const nidoRef = doc(db, 'nidos', nidoId);
        const auditLogRef = doc(collection(db, 'auditLogs'));
        const adminSnap = await transaction.get(adminRef);
        if (!adminSnap.exists() || !Array.isArray(adminSnap.data().rol) || !adminSnap.data().rol.includes('admin')) {
            throw new Error('La cuenta actual no tiene permisos de administrador.');
        }
        transaction.update(nidoRef, { estado: 'inactivo', fechaDesactivacion: new Date().toISOString() });
        transaction.set(auditLogRef, { adminUid, action: 'DELETE_NIDO', targetType: 'NIDO', targetId: nidoId, reason: 'Desactivado desde el panel de administración.', timestamp: serverTimestamp() });
    });
}

export async function reactivarNidoProfile(nidoId) {
    const adminUid = auth.currentUser?.uid;
    if (!adminUid || typeof nidoId !== 'string' || !nidoId.trim()) throw new Error('No se pudo identificar al nido.');
    await runTransaction(db, async transaction => {
        const adminRef = doc(db, 'usuarios', adminUid);
        const nidoRef = doc(db, 'nidos', nidoId);
        const auditLogRef = doc(collection(db, 'auditLogs'));
        const adminSnap = await transaction.get(adminRef);
        if (!adminSnap.exists() || !Array.isArray(adminSnap.data().rol) || !adminSnap.data().rol.includes('admin')) {
            throw new Error('La cuenta actual no tiene permisos de administrador.');
        }
        transaction.update(nidoRef, { estado: 'activo', fechaReactivacion: new Date().toISOString() });
        transaction.set(auditLogRef, { adminUid, action: 'REACTIVATE_NIDO', targetType: 'NIDO', targetId: nidoId, timestamp: serverTimestamp() });
    });
}

export async function obtenerDatosNido(nidoId) {
    if (!nidoId) return null;
    try {
        const docSnap = await getDoc(doc(db, "nidos", nidoId));
        if (docSnap.exists()) return { id: docSnap.id, ...docSnap.data() };
        return null;
    } catch (error) {
        console.error("Error al obtener datos del nido:", error);
        throw error;
    }
}

export async function saveEncuesta(encuestaData) {
    try {
        if (!auth.currentUser) throw new Error('Debes iniciar sesión para guardar una encuesta.');
        const docRef = await addDoc(collection(db, "encuestas"), {
            reservaId: encuestaData.reservaId,
            nidoId: encuestaData.nidoId,
            prestadorId: encuestaData.prestadorId,
            prestadorNombre: encuestaData.prestadorNombre,
            calificacion: encuestaData.calificacion,
            comentario: encuestaData.comentario,
            publicarTestimonio: encuestaData.publicarTestimonio,
            nombreTestimonio: encuestaData.nombreTestimonio,
            fecha: new Date().toISOString(),
            padreUid: auth.currentUser.uid
        });
        return docRef.id;
    } catch (error) {
        console.error("Error al guardar la encuesta:", error);
        throw error;
    }
}

export async function getEncuestasByPrestador(prestadorId) {
    try {
        const q = query(collection(db, "encuestas"), where("prestadorId", "==", prestadorId));
        const snap = await getDocs(q);
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error al obtener encuestas del prestador:", error);
        throw error;
    }
}

export async function getEncuestasByNido(nidoId) {
    try {
        const q = query(collection(db, "encuestas"), where("nidoId", "==", nidoId));
        const snap = await getDocs(q);
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error al obtener encuestas del nido:", error);
        throw error;
    }
}

export async function fetchAllEncuestas() {
    try {
        const q = query(collection(db, "encuestas"), orderBy("fecha", "desc"));
        const snap = await getDocs(q);
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error al obtener todas las encuestas:", error);
        throw error;
    }
}

export async function fetchTestimoniosAprobados() {
    try {
        const q = query(collection(db, "encuestas"), where("estado", "==", "aprobado"));
        const snap = await getDocs(q);
        let testimonios = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        testimonios = testimonios.filter(testimonio => testimonio.publicarTestimonio === true);
        testimonios.sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
        return testimonios.slice(0, 3);
    } catch (error) {
        console.error("Error al obtener testimonios aprobados:", error);
        throw error;
    }
}

export async function approveEncuesta(encuestaId) {
    const adminUid = auth.currentUser?.uid;
    if (!adminUid || typeof encuestaId !== 'string' || !encuestaId.trim()) throw new Error('No se pudo identificar la encuesta.');
    await runTransaction(db, async transaction => {
        const adminRef = doc(db, 'usuarios', adminUid);
        const encuestaRef = doc(db, 'encuestas', encuestaId);
        const auditLogRef = doc(collection(db, 'auditLogs'));
        const adminSnap = await transaction.get(adminRef);
        if (!adminSnap.exists() || !Array.isArray(adminSnap.data().rol) || !adminSnap.data().rol.includes('admin')) {
            throw new Error('La cuenta actual no tiene permisos de administrador.');
        }
        transaction.update(encuestaRef, { estado: 'aprobado' });
        transaction.set(auditLogRef, { adminUid, action: 'APPROVE_ENCUESTA', targetType: 'ENCUESTA', targetId: encuestaId, timestamp: serverTimestamp() });
    });
}

export async function deleteEncuesta(encuestaId) {
    const adminUid = auth.currentUser?.uid;
    if (!adminUid || typeof encuestaId !== 'string' || !encuestaId.trim()) throw new Error('No se pudo identificar la encuesta.');
    await runTransaction(db, async transaction => {
        const adminRef = doc(db, 'usuarios', adminUid);
        const encuestaRef = doc(db, 'encuestas', encuestaId);
        const auditLogRef = doc(collection(db, 'auditLogs'));
        const adminSnap = await transaction.get(adminRef);
        if (!adminSnap.exists() || !Array.isArray(adminSnap.data().rol) || !adminSnap.data().rol.includes('admin')) {
            throw new Error('La cuenta actual no tiene permisos de administrador.');
        }
        transaction.delete(encuestaRef);
        transaction.set(auditLogRef, { adminUid, action: 'DELETE_ENCUESTA', targetType: 'ENCUESTA', targetId: encuestaId, reason: 'Moderada desde el panel de administración.', timestamp: serverTimestamp() });
    });
}

export async function saveFichaCuidado(fichaData) {
    try {
        const docRef = await addDoc(collection(db, "bitacoras"), { ...fichaData, creadoEn: new Date().toISOString() });
        if (fichaData.reservaId) {
            await updateDoc(doc(db, "reservas", fichaData.reservaId), { estado: 'completada' });
        }
        return docRef.id;
    } catch (error) {
        console.error("Error al guardar ficha de cuidado:", error);
        throw error;
    }
}

export async function saveFichaAtencion(fichaData) {
    try {
        const docRef = await addDoc(collection(db, "fichas_atencion"), { ...fichaData, creadoEn: new Date().toISOString() });
        if (fichaData.reservaId) {
            await updateDoc(doc(db, "reservas", fichaData.reservaId), { estado: 'completada' });
        }
        return docRef.id;
    } catch (error) {
        console.error("Error al guardar ficha de atención:", error);
        throw error;
    }
}

export async function fetchFichasCuidadoPorNido(nidoId) {
    try {
        const q = query(collection(db, "bitacoras"), where("nidoId", "==", nidoId));
        const snap = await getDocs(q);
        const docs = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        return docs.sort((a, b) => new Date(b.creadoEn) - new Date(a.creadoEn));
    } catch (error) {
        console.error("Error al obtener fichas del nido:", error);
        throw error;
    }
}

export async function fetchFichasCuidadoPorPrestador(prestadorId) {
    if (!prestadorId) return [];
    try {
        const q = query(collection(db, "bitacoras"), where("prestadorId", "==", prestadorId));
        const snap = await getDocs(q);
        const docs = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        return docs.sort((a, b) => new Date(b.creadoEn) - new Date(a.creadoEn));
    } catch (error) {
        console.error("Error al obtener fichas del prestador:", error);
        throw error;
    }
}

export async function fetchFichasAtencionPorNido(nidoId) {
    try {
        const q = query(collection(db, "fichas_atencion"), where("nidoId", "==", nidoId));
        const snap = await getDocs(q);
        const docs = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        return docs.sort((a, b) => new Date(b.creadoEn) - new Date(a.creadoEn));
    } catch (error) {
        console.error("Error al obtener fichas de atención del nido:", error);
        throw error;
    }
}

export async function fetchFichasAtencionPorPrestador(prestadorId) {
    if (!prestadorId) return [];
    try {
        const q = query(collection(db, "fichas_atencion"), where("prestadorId", "==", prestadorId));
        const snap = await getDocs(q);
        const docs = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        return docs.sort((a, b) => new Date(b.creadoEn) - new Date(a.creadoEn));
    } catch (error) {
        console.error("Error al obtener fichas de atención del prestador:", error);
        throw error;
    }
}

export async function fetchAllBitacoras() {
    try {
        const snap = await getDocs(collection(db, "bitacoras"));
        const docs = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        return docs.sort((a, b) => new Date(b.creadoEn || 0) - new Date(a.creadoEn || 0));
    } catch (error) {
        console.error("Error al obtener todas las bitácoras:", error);
        throw error;
    }
}

export async function fetchAllFichasAtencion() {
    try {
        const snap = await getDocs(collection(db, "fichas_atencion"));
        const docs = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        return docs.sort((a, b) => new Date(b.creadoEn || 0) - new Date(a.creadoEn || 0));
    } catch (error) {
        console.error("Error al obtener todas las fichas de atención:", error);
        throw error;
    }
}

export async function fetchActiveProducts() {
    try {
        const q = query(collection(db, "productos"), where("activo", "==", true));
        const snap = await getDocs(q);
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error al obtener productos:", error);
        throw error;
    }
}

export async function fetchServiciosActivos() {
    try {
        const q = query(collection(db, "servicios"), where("activo", "==", true));
        const snap = await getDocs(q);
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error al obtener servicios activos:", error);
        throw error;
    }
}

export async function fetchAllServicios() {
    try {
        const snap = await getDocs(collection(db, "servicios"));
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error al obtener todos los servicios:", error);
        throw error;
    }
}

export async function toggleServicioStatus(id, nuevoEstado) {
    try {
        await updateDoc(doc(db, "servicios", id), { activo: nuevoEstado });
    } catch (error) {
        console.error("Error al actualizar el estado del servicio:", error);
        throw error;
    }
}

export async function createServicio(data) {
    try {
        const nombre = String(data.nombre || '').trim();
        const descripcion = String(data.descripcion || '').trim();
        const icono = String(data.icono || '').trim();
        if (!nombre || !descripcion) throw new Error('El nombre y la descripción del servicio son obligatorios.');

        const docRef = await addDoc(collection(db, "servicios"), {
            nombre,
            descripcion,
            icono,
            activo: true,
            creadoEn: new Date().toISOString()
        });
        return docRef.id;
    } catch (error) {
        console.error("Error al crear servicio:", error);
        throw error;
    }
}

export async function updateServicio(id, data) {
    try {
        if (typeof id !== 'string' || !id.trim()) throw new Error('No se pudo identificar el servicio.');

        const nombre = String(data.nombre || '').trim();
        const descripcion = String(data.descripcion || '').trim();
        const icono = String(data.icono || '').trim();
        if (!nombre || !descripcion) throw new Error('El nombre y la descripción del servicio son obligatorios.');

        await updateDoc(doc(db, "servicios", id), { nombre, descripcion, icono });
    } catch (error) {
        console.error("Error al actualizar servicio:", error);
        throw error;
    }
}

export async function deleteServicio(id) {
    try {
        if (typeof id !== 'string' || !id.trim()) throw new Error('No se pudo identificar el servicio.');
        await deleteDoc(doc(db, "servicios", id));
    } catch (error) {
        console.error("Error al eliminar servicio:", error);
        throw error;
    }
}

export async function createProduct(productData) {
    try {
        const docRef = await addDoc(collection(db, "productos"), { ...productData, activo: true, creadoEn: new Date().toISOString() });
        return docRef.id;
    } catch (error) {
        console.error("Error al crear producto:", error);
        throw error;
    }
}

export async function updateProduct(productId, productData) {
    const adminUid = auth.currentUser?.uid;
    const allowedCategories = ['Lactancia', 'Higiene', 'Accesorios'];
    const changes = {
        nombre: String(productData.nombre || '').trim(), precio: Number(productData.precio),
        stock: Number(productData.stock), categoria: productData.categoria, imagenUrl: String(productData.imagenUrl || '').trim()
    };
    if (!adminUid || typeof productId !== 'string' || !productId.trim()) throw new Error('No se pudo identificar el producto.');
    if (!changes.nombre || !Number.isFinite(changes.precio) || changes.precio < 0) throw new Error('El nombre o precio del producto no son válidos.');
    if (!Number.isInteger(changes.stock) || changes.stock < 0) throw new Error('El stock del producto no es válido.');
    if (!allowedCategories.includes(changes.categoria)) throw new Error('La categoría del producto no es válida.');

    await runTransaction(db, async transaction => {
        const adminRef = doc(db, 'usuarios', adminUid);
        const productRef = doc(db, 'productos', productId);
        const auditLogRef = doc(collection(db, 'auditLogs'));
        const adminSnap = await transaction.get(adminRef);
        if (!adminSnap.exists() || !Array.isArray(adminSnap.data().rol) || !adminSnap.data().rol.includes('admin')) {
            throw new Error('La cuenta actual no tiene permisos de administrador.');
        }
        transaction.update(productRef, changes);
        transaction.set(auditLogRef, { adminUid, action: 'UPDATE_PRODUCT', targetType: 'PRODUCT', targetId: productId, changes, timestamp: serverTimestamp() });
    });
}

export async function deleteProduct(productId) {
    try {
        await updateDoc(doc(db, "productos", productId), { activo: false });
    } catch (error) {
        console.error("Error al eliminar producto:", error);
        throw error;
    }
}

export async function createPedido(pedidoData) {
    try {
        await runTransaction(db, async (transaction) => {
            let totalCalculado = 0;
            const productosVerificados = [];
            for (const item of pedidoData.productos) {
                const prodRef = doc(db, "productos", item.productoId);
                const prodDoc = await transaction.get(prodRef);
                if (!prodDoc.exists()) throw new Error(`Producto no existe.`);
                const dbData = prodDoc.data();
                const actualStock = dbData.stock || 0;
                if (actualStock < item.cantidad) throw new Error(`Stock insuficiente. Stock actual: ${actualStock}`);
                const precioReal = dbData.precio || 0;
                totalCalculado += precioReal * item.cantidad;
                productosVerificados.push({ productoId: item.productoId, nombre: dbData.nombre || item.nombre, precio: precioReal, cantidad: item.cantidad });
                transaction.update(prodRef, { stock: actualStock - item.cantidad });
            }
            const nuevoPedidoRef = doc(collection(db, "pedidos"));
            transaction.set(nuevoPedidoRef, {
                compradorUid: pedidoData.compradorUid, nidoId: pedidoData.nidoId || null, direccion: pedidoData.direccion || '',
                telefono: pedidoData.telefono || '', productos: productosVerificados, total: totalCalculado, estado: pedidoData.estado || 'pagado', creadoEn: new Date().toISOString()
            });
        });
    } catch (error) {
        console.error("Error al realizar el pedido en transacción:", error);
        throw error;
    }
}

export async function fetchPedidosUsuario(uid) {
    try {
        const q = query(collection(db, "pedidos"), where("compradorUid", "==", uid));
        const snap = await getDocs(q);
        const docs = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        return docs.sort((a, b) => new Date(b.creadoEn) - new Date(a.creadoEn));
    } catch (error) {
        console.error("Error al obtener pedidos del usuario:", error);
        throw error;
    }
}

export async function fetchTodosPedidos() {
    try {
        const snap = await getDocs(collection(db, "pedidos"));
        const docs = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        return docs.sort((a, b) => new Date(b.creadoEn) - new Date(a.creadoEn));
    } catch (error) {
        console.error("Error al obtener todos los pedidos:", error);
        throw error;
    }
}

export async function fetchAllTips() {
    try {
        const q = query(collection(db, "tips"), orderBy("creadoEn", "desc"));
        const snap = await getDocs(q);
        return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
        console.error("Error al obtener todos los tips:", error);
        throw error;
    }
}

export async function createTip(tipData) {
    try {
        const docRef = await addDoc(collection(db, "tips"), { ...tipData, creadoEn: new Date().toISOString() });
        return docRef.id;
    } catch (error) {
        console.error("Error al crear el tip:", error);
        throw error;
    }
}

export async function deleteTip(tipId) {
    const adminUid = auth.currentUser?.uid;
    if (!adminUid || typeof tipId !== 'string' || !tipId.trim()) throw new Error('No se pudo identificar el tip.');
    await runTransaction(db, async transaction => {
        const adminRef = doc(db, 'usuarios', adminUid);
        const tipRef = doc(db, 'tips', tipId);
        const auditLogRef = doc(collection(db, 'auditLogs'));
        const adminSnap = await transaction.get(adminRef);
        if (!adminSnap.exists() || !Array.isArray(adminSnap.data().rol) || !adminSnap.data().rol.includes('admin')) {
            throw new Error('La cuenta actual no tiene permisos de administrador.');
        }
        transaction.delete(tipRef);
        transaction.set(auditLogRef, { adminUid, action: 'DELETE_TIP', targetType: 'TIP', targetId: tipId, reason: 'Moderado desde el panel de administración.', timestamp: serverTimestamp() });
    });
}

export async function approveTip(tipId) {
    const adminUid = auth.currentUser?.uid;
    if (!adminUid || typeof tipId !== 'string' || !tipId.trim()) throw new Error('No se pudo identificar el tip.');
    await runTransaction(db, async transaction => {
        const adminRef = doc(db, 'usuarios', adminUid);
        const tipRef = doc(db, 'tips', tipId);
        const auditLogRef = doc(collection(db, 'auditLogs'));
        const adminSnap = await transaction.get(adminRef);
        if (!adminSnap.exists() || !Array.isArray(adminSnap.data().rol) || !adminSnap.data().rol.includes('admin')) {
            throw new Error('La cuenta actual no tiene permisos de administrador.');
        }
        transaction.update(tipRef, { estado: 'aprobado' });
        transaction.set(auditLogRef, { adminUid, action: 'APPROVE_TIP', targetType: 'TIP', targetId: tipId, timestamp: serverTimestamp() });
    });
}

export async function updateAppointmentDateTime(reservaId, nuevaFecha, nuevaHora) {
    try {
        const reservaRef = doc(db, 'reservas', reservaId);
        await updateDoc(reservaRef, { fecha: nuevaFecha, hora: nuevaHora });
    } catch (error) {
        console.error("Error al actualizar la fecha y hora de la cita:", error);
        throw error;
    }
}

// -----------------------------------------------------------
// NUEVO: FUNCION PARA APROBAR, RECHAZAR O ANULAR CITAS
// Y LIBERAR EL TURNO EN CASO DE RECHAZO O ANULACIÓN
// -----------------------------------------------------------
export async function actualizarEstadoCita(reservaId, nuevoEstado, slotId = null, profesionalId = null) {
    try {
        const reservaRef = doc(db, 'reservas', reservaId);
        await updateDoc(reservaRef, { estado: nuevoEstado });

        // Si se cancela o rechaza, devolver la disponibilidad del bloque al calendario
        if ((nuevoEstado === 'Cancelada' || nuevoEstado === 'Rechazada') && slotId && profesionalId) {
            const slotRef = doc(db, `usuarios/${profesionalId}/disponibilidad`, slotId);
            const slotSnap = await getDoc(slotRef);
            if (slotSnap.exists()) {
                await updateDoc(slotRef, {
                    reservado: false,
                    disponible: true
                });
            }
        }
    } catch (error) {
        console.error("Error al actualizar el estado de la cita:", error);
        throw error;
    }
}