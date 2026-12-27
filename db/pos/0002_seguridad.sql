-- 0002 · Permisos, roles, sesiones y autorizaciones. Los usuarios son sifen.usuarios (ya existe).
CREATE TABLE pos.permisos (
    codigo       text PRIMARY KEY,
    modulo       text NOT NULL,
    descripcion  text NOT NULL,
    CONSTRAINT permisos_codigo_formato CHECK (codigo ~ '^[a-z_]+(\.[a-z_]+)+$')
);

CREATE TABLE pos.roles (
    id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    codigo       text NOT NULL,
    nombre       text NOT NULL,
    descripcion  text,
    es_sistema   boolean NOT NULL DEFAULT false,        -- los de fábrica no se borran ni cambian de código
    creado_en    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT roles_codigo_unico UNIQUE (codigo),
    CONSTRAINT roles_codigo_formato CHECK (codigo ~ '^[a-z_]{3,40}$'),
    CONSTRAINT roles_nombre_largo CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 80)
);

CREATE TABLE pos.rol_permisos (
    rol_id   integer NOT NULL REFERENCES pos.roles (id) ON DELETE CASCADE,
    permiso  text NOT NULL REFERENCES pos.permisos (codigo) ON DELETE CASCADE,
    PRIMARY KEY (rol_id, permiso)
);

CREATE TABLE pos.usuario_roles (
    usuario_id  integer NOT NULL REFERENCES sifen.usuarios (id) ON DELETE CASCADE,
    rol_id      integer NOT NULL REFERENCES pos.roles (id),
    PRIMARY KEY (usuario_id, rol_id)
);

-- Excepciones por usuario: concedido = true suma un permiso; false lo quita aunque un rol lo dé.
CREATE TABLE pos.usuario_permisos (
    usuario_id  integer NOT NULL REFERENCES sifen.usuarios (id) ON DELETE CASCADE,
    permiso     text NOT NULL REFERENCES pos.permisos (codigo) ON DELETE CASCADE,
    concedido   boolean NOT NULL,
    PRIMARY KEY (usuario_id, permiso)
);

CREATE TABLE pos.perfiles_usuario (
    usuario_id            integer PRIMARY KEY REFERENCES sifen.usuarios (id) ON DELETE CASCADE,
    documento             text,
    registro_profesional  text,                 -- matrícula del farmacéutico (va al libro de controlados)
    cargo                 text
);

CREATE TABLE pos.sesiones (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash           char(64) NOT NULL,     -- sha256 hex del token de la cookie (el token no se guarda)
    usuario_id           integer NOT NULL REFERENCES sifen.usuarios (id) ON DELETE CASCADE,
    version_sesion       integer NOT NULL,      -- copia de sifen.usuarios.version_sesion al entrar
    creada_en            timestamptz NOT NULL DEFAULT now(),
    expira_en            timestamptz NOT NULL,  -- vencimiento absoluto (seguridad.sesionHoras del motor)
    ultima_actividad_en  timestamptz NOT NULL DEFAULT now(),
    inactividad_minutos  integer NOT NULL,      -- copia de sesion.inactividadMinutos al entrar
    solo_cambio_clave    boolean NOT NULL DEFAULT false,
    ip                   text,
    agente               text,
    revocada_en          timestamptz,
    motivo_revocacion    text,
    CONSTRAINT sesiones_token_unico UNIQUE (token_hash),
    CONSTRAINT sesiones_token_formato CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    CONSTRAINT sesiones_expira_despues CHECK (expira_en > creada_en),
    CONSTRAINT sesiones_inactividad_valida CHECK (inactividad_minutos BETWEEN 1 AND 1440),
    CONSTRAINT sesiones_motivo_valido CHECK (motivo_revocacion IS NULL OR motivo_revocacion IN
        ('salida', 'expirada', 'inactividad', 'clave_cambiada', 'usuario_desactivado', 'administrador')),
    CONSTRAINT sesiones_revocada_con_motivo CHECK ((revocada_en IS NULL) = (motivo_revocacion IS NULL))
);
CREATE INDEX sesiones_usuario_activas_idx ON pos.sesiones (usuario_id) WHERE revocada_en IS NULL;

-- Autorización de un supervisor (regente) para una sola venta: dispensar un controlado o cambiar de lote.
CREATE TABLE pos.autorizaciones (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    permiso         text NOT NULL REFERENCES pos.permisos (codigo),
    autorizado_por  integer NOT NULL REFERENCES sifen.usuarios (id),
    solicitado_por  integer NOT NULL REFERENCES sifen.usuarios (id),
    contexto        jsonb NOT NULL,             -- { "articuloIds": [..] } o { "lotes": [{ "articuloId", "loteId" }], "motivo" }
    creada_en       timestamptz NOT NULL DEFAULT now(),
    expira_en       timestamptz NOT NULL,
    usada_en        timestamptz,
    venta_id        integer,                    -- FK en 0007
    CONSTRAINT autorizaciones_otra_persona CHECK (autorizado_por <> solicitado_por),
    CONSTRAINT autorizaciones_expira_despues CHECK (expira_en > creada_en),
    CONSTRAINT autorizaciones_uso_completo CHECK ((usada_en IS NULL) = (venta_id IS NULL))
);
