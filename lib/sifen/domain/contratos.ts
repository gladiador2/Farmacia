// Tipos de las respuestas de la API (§10.2 de la especificación). Autocontenido: no importa nada. web/src/lib/tipos.ts es una copia idéntica.
export type Ambiente = 'test' | 'prod';
export type EstadoDocumento =
  | 'pendiente' | 'enviando' | 'en_lote' | 'aprobado' | 'aprobado_observacion'
  | 'rechazado' | 'cancelado' | 'inutilizado' | 'error';
export type Rol = 'administrador' | 'operador' | 'consulta';
export type Capacidad =
  | 'documentos:ver' | 'documentos:emitir' | 'documentos:anular' | 'numeracion:inutilizar'
  | 'configuracion:ver' | 'configuracion:editar' | 'usuarios:administrar' | 'sistema:ver' | 'asistente:consultar';
export type CodigoError =
  | 'VALIDACION' | 'NO_AUTENTICADO' | 'SIN_PERMISO' | 'CAMBIO_CLAVE_REQUERIDO' | 'NO_ENCONTRADO'
  | 'CONFLICTO' | 'ESTADO_NO_PERMITE' | 'PLAZO_VENCIDO' | 'CUERPO_DEMASIADO_GRANDE' | 'VALIDACION_SIFEN'
  | 'DEMASIADAS_SOLICITUDES' | 'SIFEN_NO_DISPONIBLE' | 'CORREO_NO_DISPONIBLE' | 'CONFIGURACION_INCOMPLETA'
  | 'PARCHES_FALTANTES' | 'INTERNO'
  | 'ASISTENTE_NO_DISPONIBLE' | 'ASISTENTE_OCUPADO' | 'ASISTENTE_SIN_RESPUESTA' | 'ASISTENTE_CONSULTA_RECHAZADA'
  | 'ASISTENTE_TIEMPO_AGOTADO';
export interface DetalleError { ruta: string; mensaje: string }
export interface Listado<T> { items: T[]; total: number; pagina: number; porPagina: number }

// Sesión
export interface UsuarioSesion { id: number; usuario: string; nombre: string; rol: Rol; capacidades: Capacidad[]; debeCambiarClave: boolean }
export interface EstadoSesion {
  autenticado: boolean; usuario: UsuarioSesion | null; autenticacionDesactivada: boolean;
  ambiente: Ambiente; simulado: boolean; emisor: string | null;   // emisor = nombre_fantasia o razon_social
  baseDatos: string | null;             // PGDATABASE; null sin sesión iniciada
}

// Documentos
export interface DocumentoResumen {
  id: number; ambiente: Ambiente; tipoDocumento: number; tipoDocumentoNombre: string;
  numero: string;                       // numero_completo: '001-001-0000043'
  cdc: string; fechaEmision: string; referencia: string | null; origen: 'integracion' | 'interfaz';
  estado: EstadoDocumento; estadoEtiqueta: string;
  receptorTipo: 'ruc' | 'documento' | 'innominado'; receptorDocumento: string | null; receptorNombre: string;
  total: number; moneda: string; version: number;
  codigoRespuesta: string | null; mensajeRespuesta: string | null;
  correoEstado: 'pendiente' | 'enviado' | 'omitido' | 'error';
  creadoEn: string; aprobadoEn: string | null;
}
export interface Accion { permitido: boolean; motivo: string | null }
export interface AccionesDisponibles {
  descargarKude: Accion; descargarXml: Accion; consultar: Accion; reenviar: Accion; corregir: Accion;
  cancelar: Accion & { hasta: string | null }; nominar: Accion; notaCredito: Accion; enviarCorreo: Accion;
}
export interface EntradaHistorial {
  fechaHora: string; evento: string; estadoAnterior: EstadoDocumento | null; estadoNuevo: EstadoDocumento | null;
  codigoRespuesta: string | null; mensaje: string | null; detalle: unknown; usuario: string | null; token: string | null;
}
export interface EventoResumen {
  id: number; tipo: 'cancelacion' | 'inutilizacion' | 'nominacion'; ambiente: Ambiente;
  documentoId: number | null; documentoNumero: string | null;
  numeracionId: number | null; numeroDesde: number | null; numeroHasta: number | null;
  motivo: string; estado: 'pendiente' | 'registrado' | 'rechazado' | 'error';
  codigoRespuesta: string | null; mensajeRespuesta: string | null;
  creadoEn: string; respondidoEn: string | null; usuario: string | null; token: string | null;
}
export interface DocumentoDetalle extends DocumentoResumen {
  totalIva: number; modoEnvio: 'sincrono' | 'lote'; intentos: number; proximoIntentoEn: string | null;
  lote: { numeroLote: string; estado: string } | null;
  firmadoEn: string; enviadoEn: string | null; rechazadoEn: string | null; canceladoEn: string | null;
  inutilizadoEn: string | null; correoEnviadoEn: string | null; receptorEmail: string | null;
  jsonEntrada: unknown; jsonCompleto: unknown;
  documentoAsociado: DocumentoResumen | null; notasCredito: DocumentoResumen[];
  historial: EntradaHistorial[]; eventos: EventoResumen[]; acciones: AccionesDisponibles;
  usuario: string | null; token: string | null;
}
export interface Totales {
  total: number; exenta: number; gravada5: number; gravada10: number;
  iva5: number; iva10: number; ivaTotal: number; redondeo: number;
}
export interface VistaPrevia {
  completo: { params: unknown; data: unknown; config: unknown } | null;
  totales: Totales | null; numeroProvisorio: string | null;
  advertencias: string[]; errores: DetalleError[];
}
export interface ResultadoEmision { yaExistia: boolean; documento: DocumentoResumen; advertencias: string[] }
export interface ResultadoEvento { evento: EventoResumen; documento: DocumentoResumen | null; advertencias: string[] }

// Numeración
export interface NumeracionEstado {
  id: number; timbradoId: number; timbradoNumero: string; ambiente: Ambiente;
  tipoDocumento: number; tipoDocumentoNombre: string; establecimiento: string; punto: string;
  ultimoNumero: number; proximoNumero: string;      // '001-001-0000044'
  activo: boolean; vigente: boolean;                 // vigente = timbrado activo y dentro de fechas hoy
}
export interface HuecosNumeracion {
  numeracion: NumeracionEstado; sinDocumento: number[]; truncado: boolean;
  rechazados: Array<{ numero: number; documentoId: number; fechaEmision: string }>;
}

// Consultas a SIFEN
export interface ConsultaRuc {
  ruc: string | null; razonSocial: string | null; estado: string | null; facturadorElectronico: boolean | null;
  codigo: string | null; mensaje: string | null; crudo: unknown;
}
export interface ConsultaCdc { existe: boolean; estado: string | null; codigo: string | null; mensaje: string | null; crudo: unknown }
export interface ConsultaLote {
  codigo: string | null; mensaje: string | null;
  documentos: Array<{ cdc: string | null; estado: string | null; codigo: string | null; mensaje: string | null }>;
  crudo: unknown;
}

// Semáforo de SIFEN: disponibilidad de los servicios publicada por la DNIT (https://semaforo-sifen.dnit.gov.py/semaforo/)
export type EstadoSemaforo = 'verde' | 'amarillo' | 'rojo' | 'desconocido';
export interface ServicioSemaforo {
  nombre: string;                           // tal como lo publica la DNIT, por ejemplo «Sincrónico - Producción»
  servicio: string;                         // sin el ambiente: «Sincrónico»
  ambiente: Ambiente | null;                // null si el nombre no dice el ambiente
  estado: EstadoSemaforo;
  esLote: boolean;                          // el tiempo es el promedio de procesamiento de lotes de los últimos 5 minutos
  tiempoPromedioMs: number | null;
}
export interface SemaforoSifen {
  servicios: ServicioSemaforo[];
  actualizadoSifen: string | null;          // la hora que publica la DNIT, en su formato (dd/mm/aaaa hh:mm:ss, hora de Paraguay)
  consultadoEn: string;                     // cuándo lo consultó este servidor, ISO 8601 en UTC
  fuente: string;                           // la página pública del semáforo
}

// Configuración
export interface PuntoExpedicion { establecimiento: string; codigo: string; descripcion: string | null; activo: boolean }
export interface Establecimiento {
  codigo: string; denominacion: string | null; direccion: string; numeroCasa: number;
  complementoDireccion1: string | null; complementoDireccion2: string | null;
  departamento: number; distrito: number; ciudad: number; ciudadDescripcion: string;
  telefono: string; email: string; activo: boolean; puntos: PuntoExpedicion[];
}
export interface Timbrado { id: number; numero: string; fechaInicio: string; fechaFin: string | null; ambiente: Ambiente; activo: boolean; observacion: string | null;
  cscConfigurado: boolean; idCsc: string | null }  // CSC propio del timbrado: nunca viaja el valor
export interface InfoCertificado {
  id: number; nombreArchivo: string; titular: string | null; rucTitular: string | null; emisor: string | null;
  numeroSerie: string | null; validoDesde: string; validoHasta: string; diasRestantes: number;
  activo: boolean; coincideConEmisor: boolean | null; cargadoEn: string;
}
export interface ConfiguracionCompleta {
  emisor: { ruc: string; razonSocial: string; nombreFantasia: string | null; tipoContribuyente: 1 | 2; tipoRegimen: number | null } | null;
  actividades: Array<{ codigo: string; descripcion: string; orden: number }>;
  establecimientos: Establecimiento[]; timbrados: Timbrado[]; numeraciones: NumeracionEstado[];
  csc: Record<Ambiente, { configurado: boolean; idCsc: string | null }>;  // valor por defecto del ambiente (tabla csc)
  timbradoPruebas: { numero: string | null; idCsc: string };  // número que debe tener el timbrado de test (null: falta el emisor) e id del CSC genérico
  certificados: InfoCertificado[];
  sifen: { ambiente: Ambiente; modoEnvio: 'sincrono' | 'lote'; simulado: boolean };
  emision: {
    establecimientoPorDefecto: string; puntoPorDefecto: string; tipoTransaccion: number; presencia: number;
    unidadMedidaPorDefecto: number; redondeoSedeco: boolean; plazoCreditoPorDefecto: string; esperaMaximaSegundos: number;
  };
  lotes: { intervaloSegundos: number };
  kude: { formato: 'A4' | 'Ticket'; logo: boolean };
  correo: { activo: boolean; alAprobarse: boolean; remitente: string; proveedorConfigurado: boolean };
  seguridad: { sesionHoras: number; maxIntentosLogin: number; bloqueoMinutos: number };
  faltantes: string[];     // lo que falta para emitir en el ambiente actual; lo usa el asistente de primeros pasos
}

// Usuarios, integraciones y auditoría
export interface UsuarioAdmin {
  id: number; usuario: string; nombre: string; email: string | null; rol: Rol; activo: boolean;
  debeCambiarClave: boolean; bloqueadoHasta: string | null; ultimoAccesoEn: string | null; creadoEn: string;
}
export interface TokenIntegracion {
  id: number; nombre: string; capacidades: Capacidad[]; creadoEn: string; creadoPor: string | null;
  expiraEn: string | null; revocadoEn: string | null; ultimoUsoEn: string | null; ultimoUsoIp: string | null;
}
export interface TokenCreado { token: TokenIntegracion; jwt: string }
export interface EntradaAuditoria {
  id: number; accion: string; exito: boolean; usuario: string | null; token: string | null;
  entidad: string | null; entidadId: string | null; detalle: unknown; ip: string | null; creadoEn: string;
}

// Plantillas, catálogos y sistema
export interface Plantilla { id: number; nombre: string; formato: 'minimo' | 'completo'; tipoDocumento: 1 | 5; contenido: unknown; actualizadoEn: string }
export interface ElementoCatalogo { codigo: string | number; descripcion: string }
export interface SaludPublica { estado: 'ok' | 'error'; version: string; baseDatos: boolean; migracionesAlDia: boolean }
export interface SaludSistema {
  estado: 'ok' | 'advertencia' | 'error'; version: string;
  baseDatos: { ok: boolean; latenciaMs: number | null; migracionesAlDia: boolean };
  cola: { trabajadores: number; ocupados: number; pendientes: number; enError: number; trabados: number };
  lotesEnProceso: number;
  certificado: { configurado: boolean; diasRestantes: number | null };
  ambiente: Ambiente; simulado: boolean; autenticacionDesactivada: boolean; escuchaEn: string;
  parches: { ok: boolean; faltantes: string[] };
  correo: { activo: boolean; proveedorConfigurado: boolean };
  versiones: { node: string; librerias: Record<string, string> };
  advertencias: string[];
}
export interface LlamadaSifen {
  id: number; operacion: string; ambiente: Ambiente; simulado: boolean; documentoId: number | null;
  resultado: 'respuesta' | 'error_comunicacion'; codigoRespuesta: string | null; mensaje: string | null;
  error: string | null; duracionMs: number; creadoEn: string;
}

// Asistente de consultas (GET /asistente/estado y POST /asistente/consultas; capacidad asistente:consultar, solo administrador)
export interface EstadoAsistente {
  habilitado: boolean;          // false: falta ASISTENTE_DB_CLAVE en el .env
  listo: boolean;               // habilitado, Ollama responde, el modelo está instalado y la base acepta al usuario de solo lectura
  modelo: string; maxFilas: number;
  motivo?: string;              // solo si no está listo: qué hacer, en español
}
export interface PedidoConsultaAsistente { pregunta: string }   // 3 a 500 caracteres
/** Un valor de celda: fechas, timestamps (hora de Paraguay, sin zona), numeric y bigint llegan como texto sin convertir. */
export type ValorAsistente = string | number | boolean | null;
export interface RespuestaAsistente {
  pregunta: string;             // la pregunta tal como se le pasó al modelo (saneada)
  sql: string;                  // el SQL generado que se ejecutó
  columnas: string[]; filas: ValorAsistente[][];   // cada fila en el orden de columnas
  truncado: boolean;            // había más de maxFilas filas
  maxFilas: number; modelo: string;
  duracionModeloMs: number; duracionConsultaMs: number;
}
// Errores propios: ASISTENTE_NO_DISPONIBLE (503), ASISTENTE_OCUPADO (429), ASISTENTE_SIN_RESPUESTA (422),
// ASISTENTE_CONSULTA_RECHAZADA (422; detalles trae { ruta: 'sql', mensaje: <SQL generado> } cuando hubo SQL),
// ASISTENTE_TIEMPO_AGOTADO (504). Además VALIDACION (400) y DEMASIADAS_SOLICITUDES (429, más de 20 consultas por minuto).
