-- 0004 · Catálogo: artículos (con flags de farmacia), principios activos, presentaciones y códigos de barra.
CREATE TABLE pos.principios_activos (
    id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre              text NOT NULL,
    nombre_normalizado  text GENERATED ALWAYS AS (pos.normalizar(nombre)) STORED,
    CONSTRAINT principios_nombre_largo CHECK (char_length(btrim(nombre)) BETWEEN 2 AND 120),
    CONSTRAINT principios_nombre_unico UNIQUE (nombre_normalizado)
);

CREATE TABLE pos.articulos (
    id                       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku                      text NOT NULL,
    nombre_comercial         text NOT NULL,
    categoria                text NOT NULL DEFAULT 'General',
    rubro                    text NOT NULL DEFAULT 'general',
    laboratorio              text,
    unidad_base              text NOT NULL DEFAULT 'unidad',      -- comprimido, cápsula, ml, unidad
    controla_lote            boolean NOT NULL DEFAULT false,       -- false: un único lote genérico «S/L»
    condicion_venta          text NOT NULL DEFAULT 'venta_libre',
    es_controlado            boolean NOT NULL DEFAULT false,
    lista_control            text,                                  -- informativo: «Lista IV»
    max_unidades_por_receta  integer,                               -- unidades base; NULL = sin tope
    requiere_cadena_frio     boolean NOT NULL DEFAULT false,
    temperatura_min          numeric(4, 1),
    temperatura_max          numeric(4, 1),
    iva_tipo                 smallint NOT NULL DEFAULT 1,           -- 1 gravado · 2 exonerado · 3 exento · 4 gravado parcial
    iva_tasa                 smallint NOT NULL DEFAULT 10,
    iva_base                 smallint NOT NULL DEFAULT 100,         -- % gravado (solo tipo 4)
    stock_minimo             integer NOT NULL DEFAULT 0,            -- unidades base
    color                    text NOT NULL DEFAULT 'mint',
    icono                    text NOT NULL DEFAULT '◈',
    activo                   boolean NOT NULL DEFAULT true,
    creado_en                timestamptz NOT NULL DEFAULT now(),
    actualizado_en           timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT articulos_sku_unico UNIQUE (sku),
    CONSTRAINT articulos_sku_formato CHECK (sku ~ '^[A-Za-z0-9._-]{1,40}$'),
    CONSTRAINT articulos_nombre_largo CHECK (char_length(btrim(nombre_comercial)) BETWEEN 1 AND 120),
    CONSTRAINT articulos_rubro_valido CHECK (rubro IN ('general', 'farmacia', 'bodega')),
    CONSTRAINT articulos_condicion_valida CHECK (condicion_venta IN
        ('venta_libre', 'bajo_receta', 'receta_archivada', 'controlado_psicotropico', 'controlado_estupefaciente')),
    CONSTRAINT articulos_controlado_coherente CHECK
        (es_controlado = (condicion_venta IN ('controlado_psicotropico', 'controlado_estupefaciente'))),
    CONSTRAINT articulos_controlado_con_lote CHECK (NOT es_controlado OR controla_lote),
    CONSTRAINT articulos_max_receta CHECK (max_unidades_por_receta IS NULL OR max_unidades_por_receta > 0),
    CONSTRAINT articulos_temperaturas CHECK
        (temperatura_min IS NULL OR temperatura_max IS NULL OR temperatura_min <= temperatura_max),
    CONSTRAINT articulos_iva_coherente CHECK (
        (iva_tipo IN (2, 3) AND iva_tasa = 0 AND iva_base = 0)
        OR (iva_tipo = 1 AND iva_tasa IN (5, 10) AND iva_base = 100)
        OR (iva_tipo = 4 AND iva_tasa IN (5, 10) AND iva_base BETWEEN 1 AND 99)),
    CONSTRAINT articulos_stock_minimo CHECK (stock_minimo >= 0)
);
CREATE TRIGGER articulos_actualizado_en BEFORE UPDATE ON pos.articulos
    FOR EACH ROW EXECUTE FUNCTION pos.fijar_actualizado_en();

CREATE TABLE pos.articulo_principios (
    articulo_id    integer NOT NULL REFERENCES pos.articulos (id) ON DELETE CASCADE,
    principio_id   integer NOT NULL REFERENCES pos.principios_activos (id),
    concentracion  text,                      -- «500 mg», «5 mg/ml»
    orden          smallint NOT NULL DEFAULT 1,
    PRIMARY KEY (articulo_id, principio_id)
);
CREATE INDEX articulo_principios_principio_idx ON pos.articulo_principios (principio_id);

-- Fraccionamiento: cada presentación descuenta `factor` unidades base del lote elegido.
CREATE TABLE pos.presentaciones (
    id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    articulo_id          integer NOT NULL REFERENCES pos.articulos (id) ON DELETE CASCADE,
    nombre               text NOT NULL,       -- «Caja x 20», «Blíster x 10», «Unidad»
    factor               integer NOT NULL,    -- unidades base que contiene
    precio               integer NOT NULL,    -- Gs., IVA incluido
    codigo_item          text NOT NULL,       -- items[].codigo del DE: único por presentación (la NC agrupa por código)
    unidad_medida_sifen  smallint NOT NULL DEFAULT 77,   -- catálogo de SIFEN (77 = unidad)
    es_base              boolean NOT NULL DEFAULT false,
    vendible             boolean NOT NULL DEFAULT true,
    orden                smallint NOT NULL DEFAULT 1,
    activo               boolean NOT NULL DEFAULT true,
    CONSTRAINT presentaciones_nombre_unico UNIQUE (articulo_id, nombre),
    CONSTRAINT presentaciones_codigo_unico UNIQUE (codigo_item),
    CONSTRAINT presentaciones_nombre_largo CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 60),
    CONSTRAINT presentaciones_factor_positivo CHECK (factor > 0),
    CONSTRAINT presentaciones_precio_no_negativo CHECK (precio >= 0),
    CONSTRAINT presentaciones_codigo_formato CHECK (codigo_item ~ '^[A-Za-z0-9._-]{1,50}$'),
    CONSTRAINT presentaciones_base_factor_uno CHECK (NOT es_base OR factor = 1)
);
CREATE UNIQUE INDEX presentaciones_una_base ON pos.presentaciones (articulo_id) WHERE es_base;

-- Un código de barras apunta a una presentación: escanear el blíster agrega el blíster.
CREATE TABLE pos.codigos_barra (
    codigo           text PRIMARY KEY,
    presentacion_id  integer NOT NULL REFERENCES pos.presentaciones (id) ON DELETE CASCADE,
    CONSTRAINT codigos_barra_formato CHECK (codigo ~ '^[0-9A-Za-z-]{4,32}$')
);
CREATE INDEX codigos_barra_presentacion_idx ON pos.codigos_barra (presentacion_id);

CREATE VIEW pos.v_articulos_busqueda AS
SELECT a.id AS articulo_id,
       pos.normalizar(concat_ws(' ', a.nombre_comercial, a.laboratorio, a.sku,
           (SELECT string_agg(p.nombre, ' ' ORDER BY ap.orden)
              FROM pos.articulo_principios ap
              JOIN pos.principios_activos p ON p.id = ap.principio_id
             WHERE ap.articulo_id = a.id))) AS texto
FROM pos.articulos a
WHERE a.activo;
