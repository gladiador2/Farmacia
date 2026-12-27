-- =====================================================================================
-- 0001 · Esquema inicial de la API SIFEN (base propia, independiente de FenixERP)
--
-- La aplica scripts/migrar-base.mjs dentro de UNA transacción y la registra en
-- schema_migraciones con su sha256. Una migración aplicada NO se edita nunca: cualquier
-- cambio va en un archivo nuevo (0002_<descripcion>.sql).
--
-- Convenciones:
--   * Tablas en plural y snake_case; claves primarias "id integer GENERATED ALWAYS AS IDENTITY"
--     (integer y no bigint: node-postgres devuelve bigint como texto).
--   * Importes numeric(23,8) = tMontoBase del XSD de SIFEN v150 (node-postgres los devuelve
--     como texto: convertir con Number()).
--   * Marcas de tiempo del sistema: timestamptz. fecha_emision: timestamp SIN zona, hora de
--     Paraguay tal como va en el XML.
--   * Valores enumerados: text + CHECK (no tipos ENUM de PostgreSQL).
--   * Sin extensiones: gen_random_uuid() es nativa desde PostgreSQL 13.
--   * Límites de longitud tomados del XSD de SIFEN v150 donde el dato va al XML.
-- =====================================================================================

CREATE FUNCTION fijar_actualizado_en() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.actualizado_en := now();
    RETURN NEW;
END;
$$;

-- -------------------------------------------------------------------------------------
-- Usuarios, tokens de integración y auditoría
-- -------------------------------------------------------------------------------------

CREATE TABLE usuarios (
    id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    usuario             text NOT NULL,
    nombre              text NOT NULL,
    email               text,
    rol                 text NOT NULL,
    clave_hash          text NOT NULL,                 -- bcrypt, costo 12
    activo              boolean NOT NULL DEFAULT true,
    debe_cambiar_clave  boolean NOT NULL DEFAULT false,
    version_sesion      integer NOT NULL DEFAULT 1,    -- va en el JWT; subirla invalida las sesiones abiertas
    intentos_fallidos   integer NOT NULL DEFAULT 0,
    bloqueado_hasta     timestamptz,
    ultimo_acceso_en    timestamptz,
    creado_en           timestamptz NOT NULL DEFAULT now(),
    actualizado_en      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT usuarios_usuario_unico UNIQUE (usuario),
    CONSTRAINT usuarios_usuario_formato CHECK (usuario ~ '^[a-z0-9._-]{3,40}$'),
    CONSTRAINT usuarios_nombre_largo CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 150),
    CONSTRAINT usuarios_email_formato CHECK (email IS NULL OR (char_length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$')),
    CONSTRAINT usuarios_rol_valido CHECK (rol IN ('administrador', 'operador', 'consulta')),
    CONSTRAINT usuarios_intentos_no_negativos CHECK (intentos_fallidos >= 0),
    CONSTRAINT usuarios_version_sesion_positiva CHECK (version_sesion >= 1)
);
CREATE TRIGGER usuarios_actualizado_en BEFORE UPDATE ON usuarios
    FOR EACH ROW EXECUTE FUNCTION fijar_actualizado_en();

-- Tokens JWT de larga duración para el sistema de ventas. El JWT solo lleva el jti; las
-- capacidades, el vencimiento y la revocación se leen de esta tabla en cada petición.
CREATE TABLE tokens_integracion (
    id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    jti             uuid NOT NULL DEFAULT gen_random_uuid(),
    nombre          text NOT NULL,
    capacidades     text[] NOT NULL,
    creado_por      integer REFERENCES usuarios (id) ON DELETE SET NULL,
    creado_en       timestamptz NOT NULL DEFAULT now(),
    expira_en       timestamptz,                       -- NULL = sin vencimiento
    revocado_en     timestamptz,
    revocado_por    integer REFERENCES usuarios (id) ON DELETE SET NULL,
    ultimo_uso_en   timestamptz,
    ultimo_uso_ip   text,
    CONSTRAINT tokens_integracion_jti_unico UNIQUE (jti),
    CONSTRAINT tokens_integracion_nombre_largo CHECK (char_length(btrim(nombre)) BETWEEN 3 AND 80),
    CONSTRAINT tokens_integracion_capacidades_validas CHECK (
        cardinality(capacidades) > 0
        AND capacidades <@ ARRAY['documentos:ver', 'documentos:emitir', 'documentos:anular']::text[]
    ),
    CONSTRAINT tokens_integracion_expira_despues CHECK (expira_en IS NULL OR expira_en > creado_en)
);

CREATE TABLE auditoria (
    id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    accion      text NOT NULL,                         -- 'sesion.iniciar', 'configuracion.cambiar', ...
    exito       boolean NOT NULL DEFAULT true,
    usuario_id  integer REFERENCES usuarios (id) ON DELETE SET NULL,
    token_id    integer REFERENCES tokens_integracion (id) ON DELETE SET NULL,
    entidad     text,
    entidad_id  text,
    detalle     jsonb,
    ip          text,
    creado_en   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT auditoria_accion_formato CHECK (accion ~ '^[a-z_]+\.[a-z_]+$')
);
CREATE INDEX auditoria_creado_en_idx ON auditoria (creado_en DESC);
CREATE INDEX auditoria_usuario_idx ON auditoria (usuario_id, creado_en DESC) WHERE usuario_id IS NOT NULL;

-- -------------------------------------------------------------------------------------
-- Configuración
-- -------------------------------------------------------------------------------------

-- Solo guarda los valores que se cambiaron: los valores por defecto viven en el código
-- (config/configuracionApi.ts). Claves con forma 'seccion.nombre' (p. ej. 'sifen.ambiente').
CREATE TABLE configuracion (
    clave            text PRIMARY KEY,
    valor            jsonb NOT NULL,
    actualizado_por  integer REFERENCES usuarios (id) ON DELETE SET NULL,
    actualizado_en   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT configuracion_clave_formato CHECK (clave ~ '^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$')
);
CREATE TRIGGER configuracion_actualizado_en BEFORE UPDATE ON configuracion
    FOR EACH ROW EXECUTE FUNCTION fijar_actualizado_en();

-- Archivos pequeños que necesita el sistema (hoy solo el logo del KUDE). Se guardan en la
-- base para que el respaldo con pg_dump los incluya; el código los copia a DIR_DATOS/cache.
CREATE TABLE archivos (
    nombre           text PRIMARY KEY,
    tipo_mime        text NOT NULL,
    contenido        bytea NOT NULL,
    sha256           char(64) NOT NULL,
    actualizado_por  integer REFERENCES usuarios (id) ON DELETE SET NULL,
    actualizado_en   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT archivos_nombre_valido CHECK (nombre IN ('logo')),
    CONSTRAINT archivos_tipo_valido CHECK (tipo_mime IN ('image/png', 'image/jpeg')),
    CONSTRAINT archivos_tamano_maximo CHECK (octet_length(contenido) BETWEEN 1 AND 512000),
    CONSTRAINT archivos_sha256_formato CHECK (sha256 ~ '^[0-9a-f]{64}$')
);
CREATE TRIGGER archivos_actualizado_en BEFORE UPDATE ON archivos
    FOR EACH ROW EXECUTE FUNCTION fijar_actualizado_en();

-- -------------------------------------------------------------------------------------
-- Emisor (un solo contribuyente por instalación)
-- -------------------------------------------------------------------------------------

CREATE TABLE emisor (
    id                  smallint PRIMARY KEY DEFAULT 1,
    ruc                 text NOT NULL,                 -- sin DV (tRuc del XSD)
    dv                  smallint NOT NULL,
    razon_social        text NOT NULL,
    nombre_fantasia     text,
    tipo_contribuyente  smallint NOT NULL,             -- 1 persona física, 2 persona jurídica
    tipo_regimen        smallint,                      -- cTipReg 1..8, opcional
    actualizado_por     integer REFERENCES usuarios (id) ON DELETE SET NULL,
    actualizado_en      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT emisor_fila_unica CHECK (id = 1),
    CONSTRAINT emisor_ruc_formato CHECK (char_length(ruc) BETWEEN 3 AND 8 AND ruc ~ '^[1-9][0-9]*[0-9A-D]$'),
    CONSTRAINT emisor_dv_rango CHECK (dv BETWEEN 0 AND 9),
    CONSTRAINT emisor_razon_social_largo CHECK (char_length(btrim(razon_social)) BETWEEN 4 AND 255),
    CONSTRAINT emisor_nombre_fantasia_largo CHECK (nombre_fantasia IS NULL OR char_length(btrim(nombre_fantasia)) BETWEEN 4 AND 255),
    CONSTRAINT emisor_tipo_contribuyente_valido CHECK (tipo_contribuyente IN (1, 2)),
    CONSTRAINT emisor_tipo_regimen_valido CHECK (tipo_regimen IS NULL OR tipo_regimen BETWEEN 1 AND 8)
);
CREATE TRIGGER emisor_actualizado_en BEFORE UPDATE ON emisor
    FOR EACH ROW EXECUTE FUNCTION fijar_actualizado_en();

-- Actividades económicas del emisor (gActEco, de 1 a 9). La de menor "orden" es la principal.
CREATE TABLE actividades_economicas (
    codigo       text PRIMARY KEY,
    descripcion  text NOT NULL,
    orden        smallint NOT NULL DEFAULT 1,
    CONSTRAINT actividades_codigo_formato CHECK (codigo ~ '^[0-9A-Z]{1,8}$'),
    CONSTRAINT actividades_descripcion_largo CHECK (char_length(btrim(descripcion)) BETWEEN 1 AND 300),
    CONSTRAINT actividades_orden_positivo CHECK (orden >= 1)
);

CREATE TABLE establecimientos (
    codigo                  text PRIMARY KEY,           -- '001'
    denominacion            text,                       -- dDenSuc
    direccion               text NOT NULL,
    numero_casa             integer NOT NULL DEFAULT 0,
    complemento_direccion1  text,
    complemento_direccion2  text,
    departamento            smallint NOT NULL,          -- códigos de las constantes de xmlgen
    distrito                smallint NOT NULL,
    ciudad                  integer NOT NULL,
    telefono                text NOT NULL,              -- dTelEmi es obligatorio en el XSD
    email                   text NOT NULL,              -- dEmailE es obligatorio en el XSD
    activo                  boolean NOT NULL DEFAULT true,
    creado_en               timestamptz NOT NULL DEFAULT now(),
    actualizado_en          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT establecimientos_codigo_formato CHECK (codigo ~ '^[0-9]{3}$' AND codigo <> '000'),
    CONSTRAINT establecimientos_denominacion_largo CHECK (denominacion IS NULL OR char_length(btrim(denominacion)) BETWEEN 1 AND 30),
    CONSTRAINT establecimientos_direccion_largo CHECK (char_length(btrim(direccion)) BETWEEN 1 AND 255),
    CONSTRAINT establecimientos_numero_casa_rango CHECK (numero_casa BETWEEN 0 AND 999999),
    CONSTRAINT establecimientos_complemento1_largo CHECK (complemento_direccion1 IS NULL OR char_length(btrim(complemento_direccion1)) BETWEEN 1 AND 255),
    CONSTRAINT establecimientos_complemento2_largo CHECK (complemento_direccion2 IS NULL OR char_length(btrim(complemento_direccion2)) BETWEEN 1 AND 255),
    CONSTRAINT establecimientos_ubicacion_positiva CHECK (departamento > 0 AND distrito > 0 AND ciudad BETWEEN 1 AND 99999),
    CONSTRAINT establecimientos_telefono_largo CHECK (char_length(telefono) BETWEEN 6 AND 15),
    CONSTRAINT establecimientos_email_formato CHECK (char_length(email) BETWEEN 3 AND 80 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$')
);
CREATE TRIGGER establecimientos_actualizado_en BEFORE UPDATE ON establecimientos
    FOR EACH ROW EXECUTE FUNCTION fijar_actualizado_en();

CREATE TABLE puntos_expedicion (
    establecimiento  text NOT NULL REFERENCES establecimientos (codigo),
    codigo           text NOT NULL,                     -- '001'
    descripcion      text,
    activo           boolean NOT NULL DEFAULT true,
    creado_en        timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (establecimiento, codigo),
    CONSTRAINT puntos_codigo_formato CHECK (codigo ~ '^[0-9]{3}$' AND codigo <> '000'),
    CONSTRAINT puntos_descripcion_largo CHECK (descripcion IS NULL OR char_length(btrim(descripcion)) BETWEEN 1 AND 80)
);

-- -------------------------------------------------------------------------------------
-- Timbrados, CSC, certificados y numeración
-- -------------------------------------------------------------------------------------

-- Un timbrado de documentos electrónicos cubre todos los establecimientos y puntos del
-- emisor; la numeración va aparte (tabla numeraciones). En ambiente test SIFEN exige el
-- timbrado de pruebas (validación 4051).
CREATE TABLE timbrados (
    id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    numero          text NOT NULL,                      -- 8 dígitos
    fecha_inicio    date NOT NULL,                      -- params.timbradoFecha
    fecha_fin       date,
    ambiente        text NOT NULL,
    activo          boolean NOT NULL DEFAULT true,
    observacion     text,
    creado_en       timestamptz NOT NULL DEFAULT now(),
    actualizado_en  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT timbrados_numero_ambiente_unico UNIQUE (numero, ambiente),
    CONSTRAINT timbrados_numero_formato CHECK (numero ~ '^[0-9]{8}$'),
    CONSTRAINT timbrados_ambiente_valido CHECK (ambiente IN ('test', 'prod')),
    CONSTRAINT timbrados_vigencia_ordenada CHECK (fecha_fin IS NULL OR fecha_fin >= fecha_inicio)
);
CREATE TRIGGER timbrados_actualizado_en BEFORE UPDATE ON timbrados
    FOR EACH ROW EXECUTE FUNCTION fijar_actualizado_en();

-- Código de Seguridad del Contribuyente, uno por ambiente. El QR lleva IdCSC con 4 dígitos
-- (Manual Técnico v150 §13.8: "IdCSC=0001"). El CSC va cifrado con CLAVE_CIFRADO.
CREATE TABLE csc (
    ambiente         text PRIMARY KEY,
    id_csc           text NOT NULL,
    csc_cifrado      text NOT NULL,
    actualizado_por  integer REFERENCES usuarios (id) ON DELETE SET NULL,
    actualizado_en   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT csc_ambiente_valido CHECK (ambiente IN ('test', 'prod')),
    CONSTRAINT csc_id_formato CHECK (id_csc ~ '^[0-9]{4}$'),
    CONSTRAINT csc_cifrado_formato CHECK (csc_cifrado ~ '^v1\.')
);
CREATE TRIGGER csc_actualizado_en BEFORE UPDATE ON csc
    FOR EACH ROW EXECUTE FUNCTION fijar_actualizado_en();

-- El .p12 se guarda en la base (respaldo completo con pg_dump) y su clave va cifrada con
-- CLAVE_CIFRADO. Las librerías necesitan una ruta: el código lo copia a DIR_DATOS/certificados.
CREATE TABLE certificados (
    id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre_archivo   text NOT NULL,                     -- nombre original, solo para mostrar
    contenido        bytea NOT NULL,
    sha256           char(64) NOT NULL,
    clave_cifrada    text NOT NULL,
    titular          text,
    ruc_titular      text,
    emisor           text,
    numero_serie     text,
    valido_desde     timestamptz NOT NULL,
    valido_hasta     timestamptz NOT NULL,
    activo           boolean NOT NULL DEFAULT false,
    cargado_por      integer REFERENCES usuarios (id) ON DELETE SET NULL,
    creado_en        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT certificados_tamano_maximo CHECK (octet_length(contenido) BETWEEN 1 AND 65536),
    CONSTRAINT certificados_sha256_formato CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT certificados_clave_formato CHECK (clave_cifrada ~ '^v1\.'),
    CONSTRAINT certificados_vigencia_ordenada CHECK (valido_hasta > valido_desde)
);
CREATE UNIQUE INDEX certificados_un_solo_activo ON certificados (activo) WHERE activo;

-- Numeración fiscal: un contador por timbrado, tipo de documento, establecimiento y punto.
-- La emisión bloquea la fila (SELECT ... FOR UPDATE) y sube ultimo_numero en la misma
-- transacción que genera y firma el XML: un error nunca consume un número.
CREATE TABLE numeraciones (
    id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    timbrado_id      integer NOT NULL REFERENCES timbrados (id),
    tipo_documento   smallint NOT NULL,
    establecimiento  text NOT NULL,
    punto            text NOT NULL,
    ultimo_numero    integer NOT NULL DEFAULT 0,
    activo           boolean NOT NULL DEFAULT true,
    creado_en        timestamptz NOT NULL DEFAULT now(),
    actualizado_en   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT numeraciones_unica UNIQUE (timbrado_id, tipo_documento, establecimiento, punto),
    CONSTRAINT numeraciones_clave_compuesta UNIQUE (id, tipo_documento, establecimiento, punto),
    CONSTRAINT numeraciones_punto_existente FOREIGN KEY (establecimiento, punto)
        REFERENCES puntos_expedicion (establecimiento, codigo),
    CONSTRAINT numeraciones_tipo_valido CHECK (tipo_documento IN (1, 4, 5, 6, 7)),
    CONSTRAINT numeraciones_ultimo_rango CHECK (ultimo_numero BETWEEN 0 AND 9999999)
);
CREATE TRIGGER numeraciones_actualizado_en BEFORE UPDATE ON numeraciones
    FOR EACH ROW EXECUTE FUNCTION fijar_actualizado_en();
-- (el disparador que impide bajar ultimo_numero por debajo de un número usado está después
-- de crear documentos y eventos, porque los consulta)

-- -------------------------------------------------------------------------------------
-- Documentos electrónicos
-- -------------------------------------------------------------------------------------

-- Envíos por lote a SIFEN (siRecepLoteDE). Hoy cada lote lleva un documento.
CREATE TABLE lotes (
    id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ambiente             text NOT NULL,
    numero_lote          text NOT NULL,                 -- dProtConsLote
    estado               text NOT NULL DEFAULT 'en_proceso',
    codigo_respuesta     text,                          -- último dCodResLot
    mensaje_respuesta    text,
    consultas            integer NOT NULL DEFAULT 0,
    proxima_consulta_en  timestamptz,
    enviado_en           timestamptz NOT NULL DEFAULT now(),
    concluido_en         timestamptz,
    actualizado_en       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT lotes_numero_unico UNIQUE (ambiente, numero_lote),
    CONSTRAINT lotes_ambiente_valido CHECK (ambiente IN ('test', 'prod')),
    CONSTRAINT lotes_numero_formato CHECK (numero_lote ~ '^[0-9]{1,30}$'),
    CONSTRAINT lotes_estado_valido CHECK (estado IN ('en_proceso', 'concluido', 'inexistente', 'error')),
    CONSTRAINT lotes_concluido_con_fecha CHECK (estado <> 'concluido' OR concluido_en IS NOT NULL)
);
CREATE TRIGGER lotes_actualizado_en BEFORE UPDATE ON lotes
    FOR EACH ROW EXECUTE FUNCTION fijar_actualizado_en();
CREATE INDEX lotes_pendientes_idx ON lotes (proxima_consulta_en) WHERE estado = 'en_proceso';

-- Estados (ver especificación §6):
--   pendiente            firmado y esperando envío (o reintento en proximo_intento_en)
--   enviando             un trabajador lo está enviando ahora
--   en_lote              SIFEN recibió el lote; falta consultar el resultado
--   aprobado             0260 / Aprobado
--   aprobado_observacion Aprobado con observación
--   rechazado            SIFEN lo rechazó; se corrige (mismo CDC) o se inutiliza el número
--   cancelado            aprobado y luego cancelado con el evento de cancelación
--   inutilizado          número inutilizado ante SIFEN (nunca fue aprobado)
--   error                requiere intervención (reintentos agotados, plazo de 72 h vencido, ...)
CREATE TABLE documentos (
    id                     integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ambiente               text NOT NULL,
    tipo_documento         smallint NOT NULL,
    numeracion_id          integer NOT NULL,
    establecimiento        text NOT NULL,
    punto                  text NOT NULL,
    numero                 integer NOT NULL,
    numero_completo        text GENERATED ALWAYS AS (establecimiento || '-' || punto || '-' || lpad(numero::text, 7, '0')) STORED,
    cdc                    text NOT NULL,
    fecha_emision          timestamp NOT NULL,
    referencia             text,                        -- id de la venta en el sistema del cliente
    origen                 text NOT NULL,
    formato_entrada        text NOT NULL,
    estado                 text NOT NULL DEFAULT 'pendiente',
    estado_cambiado_en     timestamptz NOT NULL DEFAULT now(),
    modo_envio             text NOT NULL,
    receptor_tipo          text NOT NULL,
    receptor_documento     text,                        -- RUC con DV ('80069563-1') o número de documento
    receptor_nombre        text NOT NULL,
    receptor_email         text,
    moneda                 text NOT NULL DEFAULT 'PYG',
    total                  numeric(23, 8) NOT NULL,     -- dTotGralOpe
    total_iva              numeric(23, 8) NOT NULL DEFAULT 0, -- dTotIVA
    documento_asociado_id  integer REFERENCES documentos (id),
    json_entrada           jsonb NOT NULL,              -- lo que llegó (JSON mínimo o completo)
    json_completo          jsonb NOT NULL,              -- { params, data, config } antes de llamar a xmlgen
    xml_firmado            text NOT NULL,               -- XML firmado y con QR: lo que se envía
    version                integer NOT NULL DEFAULT 1,  -- sube con cada corrección (mismo CDC)
    intentos               integer NOT NULL DEFAULT 0,
    proximo_intento_en     timestamptz,
    lote_id                integer REFERENCES lotes (id),
    codigo_respuesta       text,                        -- último código de SIFEN
    mensaje_respuesta      text,
    firmado_en             timestamptz NOT NULL,
    enviado_en             timestamptz,                 -- primer envío
    aprobado_en            timestamptz,
    rechazado_en           timestamptz,
    cancelado_en           timestamptz,
    inutilizado_en         timestamptz,
    correo_estado          text NOT NULL DEFAULT 'pendiente',
    correo_enviado_en      timestamptz,
    usuario_id             integer REFERENCES usuarios (id) ON DELETE SET NULL,
    token_id               integer REFERENCES tokens_integracion (id) ON DELETE SET NULL,
    creado_en              timestamptz NOT NULL DEFAULT now(),
    actualizado_en         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT documentos_numero_unico UNIQUE (numeracion_id, numero),
    CONSTRAINT documentos_cdc_unico UNIQUE (cdc),
    CONSTRAINT documentos_numeracion_coherente FOREIGN KEY (numeracion_id, tipo_documento, establecimiento, punto)
        REFERENCES numeraciones (id, tipo_documento, establecimiento, punto),
    CONSTRAINT documentos_ambiente_valido CHECK (ambiente IN ('test', 'prod')),
    CONSTRAINT documentos_tipo_valido CHECK (tipo_documento IN (1, 4, 5, 6, 7)),
    CONSTRAINT documentos_numero_rango CHECK (numero BETWEEN 1 AND 9999999),
    CONSTRAINT documentos_cdc_formato CHECK (cdc ~ '^[0-9]{44}$'),
    CONSTRAINT documentos_referencia_formato CHECK (referencia IS NULL OR referencia ~ '^[A-Za-z0-9._/-]{1,64}$'),
    CONSTRAINT documentos_origen_valido CHECK (origen IN ('integracion', 'interfaz')),
    CONSTRAINT documentos_formato_valido CHECK (formato_entrada IN ('minimo', 'completo')),
    CONSTRAINT documentos_estado_valido CHECK (estado IN (
        'pendiente', 'enviando', 'en_lote', 'aprobado', 'aprobado_observacion',
        'rechazado', 'cancelado', 'inutilizado', 'error')),
    CONSTRAINT documentos_modo_valido CHECK (modo_envio IN ('sincrono', 'lote')),
    CONSTRAINT documentos_receptor_tipo_valido CHECK (receptor_tipo IN ('ruc', 'documento', 'innominado')),
    CONSTRAINT documentos_receptor_coherente CHECK (
        (receptor_tipo = 'innominado' AND receptor_documento IS NULL)
        OR (receptor_tipo <> 'innominado' AND receptor_documento IS NOT NULL)),
    CONSTRAINT documentos_moneda_formato CHECK (moneda ~ '^[A-Z]{3}$'),
    CONSTRAINT documentos_importes_no_negativos CHECK (total >= 0 AND total_iva >= 0),
    CONSTRAINT documentos_no_se_asocia_a_si_mismo CHECK (documento_asociado_id IS NULL OR documento_asociado_id <> id),
    CONSTRAINT documentos_version_positiva CHECK (version >= 1),
    CONSTRAINT documentos_intentos_no_negativos CHECK (intentos >= 0),
    CONSTRAINT documentos_en_lote_con_lote CHECK (estado <> 'en_lote' OR lote_id IS NOT NULL),
    CONSTRAINT documentos_aprobado_con_fecha CHECK (estado NOT IN ('aprobado', 'aprobado_observacion') OR aprobado_en IS NOT NULL),
    CONSTRAINT documentos_rechazado_con_fecha CHECK (estado <> 'rechazado' OR rechazado_en IS NOT NULL),
    CONSTRAINT documentos_cancelado_con_fecha CHECK (estado <> 'cancelado' OR (cancelado_en IS NOT NULL AND aprobado_en IS NOT NULL)),
    CONSTRAINT documentos_inutilizado_con_fecha CHECK (estado <> 'inutilizado' OR inutilizado_en IS NOT NULL),
    CONSTRAINT documentos_correo_estado_valido CHECK (correo_estado IN ('pendiente', 'enviado', 'omitido', 'error'))
);

-- Los datos que forman el CDC no cambian nunca (una corrección reutiliza el mismo CDC).
-- Además mantiene estado_cambiado_en y actualizado_en.
CREATE FUNCTION documentos_antes_de_actualizar() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.cdc IS DISTINCT FROM OLD.cdc
       OR NEW.ambiente IS DISTINCT FROM OLD.ambiente
       OR NEW.tipo_documento IS DISTINCT FROM OLD.tipo_documento
       OR NEW.numeracion_id IS DISTINCT FROM OLD.numeracion_id
       OR NEW.numero IS DISTINCT FROM OLD.numero
       OR NEW.fecha_emision IS DISTINCT FROM OLD.fecha_emision THEN
        RAISE EXCEPTION 'documento %: no se pueden cambiar cdc, ambiente, tipo_documento, numeracion_id, numero ni fecha_emision', OLD.id
            USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.estado IS DISTINCT FROM OLD.estado THEN
        NEW.estado_cambiado_en := now();
    END IF;
    NEW.actualizado_en := now();
    RETURN NEW;
END;
$$;
CREATE TRIGGER documentos_antes_de_actualizar BEFORE UPDATE ON documentos
    FOR EACH ROW EXECUTE FUNCTION documentos_antes_de_actualizar();

-- Idempotencia: una venta (referencia) genera un solo documento activo por tipo y ambiente.
-- Un documento cancelado o inutilizado libera la referencia para volver a emitir.
CREATE UNIQUE INDEX documentos_referencia_activa ON documentos (ambiente, tipo_documento, referencia)
    WHERE referencia IS NOT NULL AND estado NOT IN ('cancelado', 'inutilizado');
CREATE INDEX documentos_cola_idx ON documentos (proximo_intento_en NULLS FIRST, id) WHERE estado = 'pendiente';
CREATE INDEX documentos_en_curso_idx ON documentos (estado, estado_cambiado_en) WHERE estado IN ('enviando', 'en_lote');
CREATE INDEX documentos_fecha_emision_idx ON documentos (fecha_emision DESC);
CREATE INDEX documentos_creado_en_idx ON documentos (creado_en DESC);
CREATE INDEX documentos_estado_idx ON documentos (estado);
CREATE INDEX documentos_receptor_idx ON documentos (receptor_documento) WHERE receptor_documento IS NOT NULL;
CREATE INDEX documentos_asociado_idx ON documentos (documento_asociado_id) WHERE documento_asociado_id IS NOT NULL;
CREATE INDEX documentos_lote_idx ON documentos (lote_id) WHERE lote_id IS NOT NULL;

CREATE TABLE documento_historial (
    id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    documento_id     integer NOT NULL REFERENCES documentos (id) ON DELETE CASCADE,
    evento           text NOT NULL,
    estado_anterior  text,
    estado_nuevo     text,
    codigo_respuesta text,
    mensaje          text,
    detalle          jsonb,
    usuario_id       integer REFERENCES usuarios (id) ON DELETE SET NULL,
    token_id         integer REFERENCES tokens_integracion (id) ON DELETE SET NULL,
    creado_en        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT historial_evento_valido CHECK (evento IN (
        'creado', 'envio', 'reintento', 'veredicto', 'error', 'consulta', 'conciliacion',
        'reenvio', 'correccion', 'cancelacion', 'inutilizacion', 'nominacion', 'correo'))
);
CREATE INDEX historial_documento_idx ON documento_historial (documento_id, creado_en);

-- Eventos SIFEN emitidos por el sistema (siRecepEvento).
CREATE TABLE eventos (
    id                 integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tipo               text NOT NULL,
    ambiente           text NOT NULL,
    documento_id       integer REFERENCES documentos (id),      -- cancelación y nominación
    numeracion_id      integer REFERENCES numeraciones (id),    -- inutilización
    numero_desde       integer,
    numero_hasta       integer,
    motivo             text NOT NULL,
    datos              jsonb,                                   -- p. ej. el receptor nominado
    estado             text NOT NULL DEFAULT 'pendiente',
    codigo_respuesta   text,
    mensaje_respuesta  text,
    xml_firmado        text,
    usuario_id         integer REFERENCES usuarios (id) ON DELETE SET NULL,
    token_id           integer REFERENCES tokens_integracion (id) ON DELETE SET NULL,
    creado_en          timestamptz NOT NULL DEFAULT now(),
    respondido_en      timestamptz,
    CONSTRAINT eventos_tipo_valido CHECK (tipo IN ('cancelacion', 'inutilizacion', 'nominacion')),
    CONSTRAINT eventos_ambiente_valido CHECK (ambiente IN ('test', 'prod')),
    CONSTRAINT eventos_estado_valido CHECK (estado IN ('pendiente', 'registrado', 'rechazado', 'error')),
    CONSTRAINT eventos_motivo_largo CHECK (char_length(btrim(motivo)) BETWEEN 5 AND 500),
    CONSTRAINT eventos_destino_coherente CHECK (
        (tipo = 'inutilizacion'
            AND documento_id IS NULL AND numeracion_id IS NOT NULL
            AND numero_desde BETWEEN 1 AND 9999999 AND numero_hasta BETWEEN numero_desde AND 9999999
            AND numero_hasta - numero_desde < 1000
            AND char_length(btrim(motivo)) <= 150)
        OR (tipo <> 'inutilizacion'
            AND documento_id IS NOT NULL AND numeracion_id IS NULL
            AND numero_desde IS NULL AND numero_hasta IS NULL)),
    CONSTRAINT eventos_respondido_con_fecha CHECK (estado = 'pendiente' OR respondido_en IS NOT NULL)
);
CREATE INDEX eventos_tipo_idx ON eventos (tipo, creado_en DESC);
CREATE INDEX eventos_documento_idx ON eventos (documento_id) WHERE documento_id IS NOT NULL;
CREATE INDEX eventos_numeracion_idx ON eventos (numeracion_id, numero_desde) WHERE numeracion_id IS NOT NULL;

-- ultimo_numero puede subir (p. ej. para continuar una numeración usada antes con otro
-- sistema) pero no bajar por debajo de un número que ya tiene documento o inutilización.
CREATE FUNCTION numeraciones_no_bajar_ultimo() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.ultimo_numero < OLD.ultimo_numero AND (
        EXISTS (SELECT 1 FROM documentos d WHERE d.numeracion_id = NEW.id AND d.numero > NEW.ultimo_numero)
        OR EXISTS (SELECT 1 FROM eventos e WHERE e.numeracion_id = NEW.id AND e.estado = 'registrado'
                   AND e.numero_hasta > NEW.ultimo_numero)
    ) THEN
        RAISE EXCEPTION 'numeración %: ultimo_numero no puede bajar a % porque hay números posteriores usados o inutilizados', NEW.id, NEW.ultimo_numero
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER numeraciones_no_bajar_ultimo BEFORE UPDATE OF ultimo_numero ON numeraciones
    FOR EACH ROW EXECUTE FUNCTION numeraciones_no_bajar_ultimo();

-- Registro de cada llamada a SIFEN (real o simulada), con la respuesta interpretada.
CREATE TABLE sifen_llamadas (
    id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    operacion         text NOT NULL,
    ambiente          text NOT NULL,
    simulado          boolean NOT NULL DEFAULT false,
    documento_id      integer REFERENCES documentos (id) ON DELETE SET NULL,
    lote_id           integer REFERENCES lotes (id) ON DELETE SET NULL,
    evento_id         integer REFERENCES eventos (id) ON DELETE SET NULL,
    resultado         text NOT NULL,
    codigo_respuesta  text,
    mensaje           text,
    respuesta         jsonb,                            -- respuesta convertida con xml2js
    error             text,
    duracion_ms       integer NOT NULL,
    usuario_id        integer REFERENCES usuarios (id) ON DELETE SET NULL,
    creado_en         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT llamadas_operacion_valida CHECK (operacion IN (
        'recibe', 'recibe_lote', 'consulta_lote', 'consulta_cdc', 'consulta_ruc', 'evento')),
    CONSTRAINT llamadas_ambiente_valido CHECK (ambiente IN ('test', 'prod')),
    CONSTRAINT llamadas_resultado_valido CHECK (resultado IN ('respuesta', 'error_comunicacion')),
    CONSTRAINT llamadas_duracion_no_negativa CHECK (duracion_ms >= 0)
);
CREATE INDEX llamadas_documento_idx ON sifen_llamadas (documento_id, creado_en) WHERE documento_id IS NOT NULL;
CREATE INDEX llamadas_creado_en_idx ON sifen_llamadas (creado_en DESC);

CREATE TABLE plantillas_json (
    id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre          text NOT NULL,
    formato         text NOT NULL,
    tipo_documento  smallint NOT NULL DEFAULT 1,
    contenido       jsonb NOT NULL,
    creado_por      integer REFERENCES usuarios (id) ON DELETE SET NULL,
    creado_en       timestamptz NOT NULL DEFAULT now(),
    actualizado_en  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT plantillas_nombre_unico UNIQUE (nombre),
    CONSTRAINT plantillas_nombre_largo CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 80),
    CONSTRAINT plantillas_formato_valido CHECK (formato IN ('minimo', 'completo')),
    CONSTRAINT plantillas_tipo_valido CHECK (tipo_documento IN (1, 5))
);
CREATE TRIGGER plantillas_json_actualizado_en BEFORE UPDATE ON plantillas_json
    FOR EACH ROW EXECUTE FUNCTION fijar_actualizado_en();
