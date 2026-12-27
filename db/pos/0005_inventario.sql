-- 0005 · Lotes, ingresos, kardex (movimientos_stock), libro de controlados y la función única de movimientos.
CREATE TABLE pos.lotes (
    id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    articulo_id     integer NOT NULL REFERENCES pos.articulos (id),
    numero          text NOT NULL,             -- lote del fabricante; 'S/L' en el lote genérico
    vencimiento     date,                      -- último día válido; NULL solo en el lote genérico
    saldo           integer NOT NULL DEFAULT 0, -- unidades base; solo lo cambia pos.registrar_movimiento
    estado          text NOT NULL DEFAULT 'disponible',
    motivo_estado   text,
    costo_unitario  numeric(15, 4) NOT NULL DEFAULT 0,   -- por unidad base
    es_generico     boolean NOT NULL DEFAULT false,
    recibido_en     timestamptz NOT NULL DEFAULT now(),
    actualizado_en  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT lotes_numero_unico UNIQUE (articulo_id, numero),
    CONSTRAINT lotes_numero_formato CHECK (numero ~ '^[A-Za-z0-9./_-]{1,40}$'),
    CONSTRAINT lotes_saldo_no_negativo CHECK (saldo >= 0),
    CONSTRAINT lotes_estado_valido CHECK (estado IN ('disponible', 'cuarentena', 'bloqueado', 'retirado')),
    CONSTRAINT lotes_estado_con_motivo CHECK (estado = 'disponible' OR motivo_estado IS NOT NULL),
    CONSTRAINT lotes_costo_no_negativo CHECK (costo_unitario >= 0),
    CONSTRAINT lotes_generico_sin_vencimiento CHECK (NOT es_generico OR vencimiento IS NULL)
);
CREATE UNIQUE INDEX lotes_un_generico ON pos.lotes (articulo_id) WHERE es_generico;
CREATE INDEX lotes_fefo_idx ON pos.lotes (articulo_id, vencimiento, id) WHERE saldo > 0;
CREATE INDEX lotes_vencimiento_idx ON pos.lotes (vencimiento) WHERE saldo > 0;

CREATE TABLE pos.ingresos (
    id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    proveedor    text NOT NULL,
    comprobante  text,
    fecha        date NOT NULL DEFAULT pos.hoy(),
    usuario_id   integer NOT NULL REFERENCES sifen.usuarios (id),
    observacion  text,
    creado_en    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ingresos_proveedor_largo CHECK (char_length(btrim(proveedor)) BETWEEN 1 AND 120)
);

CREATE TABLE pos.movimientos_stock (
    id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha           timestamptz NOT NULL DEFAULT now(),
    tipo            text NOT NULL,
    articulo_id     integer NOT NULL REFERENCES pos.articulos (id),
    lote_id         integer NOT NULL REFERENCES pos.lotes (id),
    cantidad        integer NOT NULL,          -- unidades base, con signo
    saldo_lote      integer NOT NULL,          -- después del movimiento
    saldo_articulo  integer NOT NULL,
    costo_unitario  numeric(15, 4) NOT NULL DEFAULT 0,
    venta_id        integer,                   -- FK en 0007
    devolucion_id   integer,                   -- FK en 0007
    ingreso_id      integer REFERENCES pos.ingresos (id),
    revierte_id     integer REFERENCES pos.movimientos_stock (id),
    usuario_id      integer REFERENCES sifen.usuarios (id),
    motivo          text,
    CONSTRAINT movimientos_tipo_valido CHECK (tipo IN ('apertura', 'ingreso_compra', 'venta', 'anulacion_venta',
        'devolucion_venta', 'ajuste_positivo', 'ajuste_negativo', 'baja_vencimiento', 'baja_retiro')),
    CONSTRAINT movimientos_signo CHECK (
        (tipo IN ('apertura', 'ingreso_compra', 'anulacion_venta', 'devolucion_venta', 'ajuste_positivo') AND cantidad > 0)
        OR (tipo IN ('venta', 'ajuste_negativo', 'baja_vencimiento', 'baja_retiro') AND cantidad < 0)),
    CONSTRAINT movimientos_saldos CHECK (saldo_lote >= 0 AND saldo_articulo >= saldo_lote),
    CONSTRAINT movimientos_reversion CHECK ((tipo IN ('anulacion_venta', 'devolucion_venta')) = (revierte_id IS NOT NULL)),
    CONSTRAINT movimientos_motivo CHECK
        (tipo NOT IN ('ajuste_positivo', 'ajuste_negativo', 'baja_vencimiento', 'baja_retiro') OR motivo IS NOT NULL)
);
CREATE INDEX movimientos_articulo_idx ON pos.movimientos_stock (articulo_id, id);
CREATE INDEX movimientos_lote_idx ON pos.movimientos_stock (lote_id, id);
CREATE INDEX movimientos_venta_idx ON pos.movimientos_stock (venta_id) WHERE venta_id IS NOT NULL;

-- Libro de controlados: autocontenido (copia lote, receta, prescriptor y paciente) y encadenado por hash.
CREATE TABLE pos.libro_controlados (
    id                    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    articulo_id           integer NOT NULL REFERENCES pos.articulos (id),
    folio                 integer NOT NULL,     -- correlativo por artículo
    fecha                 timestamptz NOT NULL,
    tipo                  text NOT NULL,
    lote_id               integer NOT NULL REFERENCES pos.lotes (id),
    numero_lote           text NOT NULL,
    vencimiento           date,
    cantidad              integer NOT NULL,     -- unidades base, con signo
    saldo_lote            integer NOT NULL,
    saldo_articulo        integer NOT NULL,
    movimiento_id         integer NOT NULL REFERENCES pos.movimientos_stock (id),
    venta_id              integer,              -- FK en 0007
    receta_id             integer,              -- FK en 0007
    receta_numero         text,
    prescriptor_nombre    text,
    prescriptor_registro  text,
    paciente_nombre       text,
    paciente_documento    text,
    usuario_id            integer NOT NULL REFERENCES sifen.usuarios (id),
    autorizado_por        integer REFERENCES sifen.usuarios (id),
    observacion           text,
    hash_anterior         char(64),
    hash                  char(64) NOT NULL,
    CONSTRAINT libro_folio_unico UNIQUE (articulo_id, folio),
    CONSTRAINT libro_movimiento_unico UNIQUE (movimiento_id),
    CONSTRAINT libro_folio_positivo CHECK (folio > 0),
    CONSTRAINT libro_tipo_valido CHECK (tipo IN ('apertura', 'entrada_compra', 'entrada_devolucion',
        'salida_dispensacion', 'anulacion_dispensacion', 'salida_baja', 'ajuste_positivo', 'ajuste_negativo')),
    CONSTRAINT libro_cantidad_no_cero CHECK (cantidad <> 0),
    CONSTRAINT libro_saldos CHECK (saldo_lote >= 0 AND saldo_articulo >= saldo_lote),
    CONSTRAINT libro_dispensacion_con_receta CHECK (tipo <> 'salida_dispensacion' OR
        (receta_numero IS NOT NULL AND prescriptor_nombre IS NOT NULL AND paciente_documento IS NOT NULL)),
    CONSTRAINT libro_encadenado CHECK ((folio = 1) = (hash_anterior IS NULL))
);

-- ---------- Guardas: el saldo, el kardex y el libro solo cambian por pos.registrar_movimiento ----------
CREATE FUNCTION pos.solo_desde_registrar_movimiento() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF coalesce(current_setting('pos.movimiento', true), '') <> 'si' THEN
        RAISE EXCEPTION '%.% solo se escribe con pos.registrar_movimiento', TG_TABLE_SCHEMA, TG_TABLE_NAME
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION pos.lotes_proteger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.saldo <> 0 THEN
            RAISE EXCEPTION 'Un lote se crea con saldo 0: el stock entra con pos.registrar_movimiento'
                USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.saldo IS DISTINCT FROM OLD.saldo AND coalesce(current_setting('pos.movimiento', true), '') <> 'si' THEN
        RAISE EXCEPTION 'El saldo de un lote solo cambia con pos.registrar_movimiento'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.articulo_id <> OLD.articulo_id THEN
        RAISE EXCEPTION 'Un lote no cambia de artículo' USING ERRCODE = 'check_violation';
    END IF;
    NEW.actualizado_en := now();
    RETURN NEW;
END;
$$;
CREATE TRIGGER lotes_proteger BEFORE INSERT OR UPDATE ON pos.lotes
    FOR EACH ROW EXECUTE FUNCTION pos.lotes_proteger();
CREATE TRIGGER lotes_sin_borrar BEFORE DELETE ON pos.lotes
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();

CREATE TRIGGER movimientos_solo_funcion BEFORE INSERT ON pos.movimientos_stock
    FOR EACH ROW EXECUTE FUNCTION pos.solo_desde_registrar_movimiento();
CREATE TRIGGER movimientos_solo_agregar BEFORE UPDATE OR DELETE ON pos.movimientos_stock
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();
CREATE TRIGGER movimientos_sin_vaciar BEFORE TRUNCATE ON pos.movimientos_stock
    FOR EACH STATEMENT EXECUTE FUNCTION pos.solo_agregar();
CREATE TRIGGER libro_solo_funcion BEFORE INSERT ON pos.libro_controlados
    FOR EACH ROW EXECUTE FUNCTION pos.solo_desde_registrar_movimiento();
CREATE TRIGGER libro_solo_agregar BEFORE UPDATE OR DELETE ON pos.libro_controlados
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();
CREATE TRIGGER libro_sin_vaciar BEFORE TRUNCATE ON pos.libro_controlados
    FOR EACH STATEMENT EXECUTE FUNCTION pos.solo_agregar();

-- Cambiar si un artículo controla lote o es controlado exige stock 0 (si no, el libro no cuadra).
CREATE FUNCTION pos.articulos_control_sin_stock() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF (NEW.es_controlado IS DISTINCT FROM OLD.es_controlado OR NEW.controla_lote IS DISTINCT FROM OLD.controla_lote)
       AND EXISTS (SELECT 1 FROM pos.lotes WHERE articulo_id = NEW.id AND saldo > 0) THEN
        RAISE EXCEPTION 'Para cambiar el control de lote o de controlados, el stock del artículo debe estar en 0'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER articulos_control_sin_stock BEFORE UPDATE OF es_controlado, controla_lote ON pos.articulos
    FOR EACH ROW EXECUTE FUNCTION pos.articulos_control_sin_stock();

-- ---------- Hash del libro (mismo cálculo al escribir y al verificar) ----------
CREATE FUNCTION pos.hash_libro(
    p_hash_anterior text, p_articulo_id integer, p_folio integer, p_fecha timestamptz, p_tipo text,
    p_lote_id integer, p_numero_lote text, p_vencimiento date, p_cantidad integer, p_saldo_lote integer,
    p_saldo_articulo integer, p_movimiento_id integer, p_receta_numero text, p_paciente_documento text,
    p_usuario_id integer
) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
    SELECT encode(sha256(convert_to(concat_ws('|',
        coalesce(p_hash_anterior, '-'), p_articulo_id::text, p_folio::text,
        to_char(p_fecha AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
        p_tipo, p_lote_id::text, p_numero_lote, coalesce(to_char(p_vencimiento, 'YYYY-MM-DD'), '-'),
        p_cantidad::text, p_saldo_lote::text, p_saldo_articulo::text, p_movimiento_id::text,
        coalesce(p_receta_numero, '-'), coalesce(p_paciente_documento, '-'), p_usuario_id::text), 'UTF8')), 'hex')
$$;

-- ---------- La única forma de mover stock ----------
-- p_datos: { ventaId, devolucionId, ingresoId, revierteId, motivo, costoUnitario,
--            libro: { recetaId, recetaNumero, prescriptorNombre, prescriptorRegistro, pacienteNombre,
--                     pacienteDocumento, autorizadoPor, observacion } }
-- Quien mueve varios artículos en una transacción bloquea antes los artículos en orden de id (ver 5.4).
CREATE FUNCTION pos.registrar_movimiento(
    p_tipo        text,
    p_lote_id     integer,
    p_cantidad    integer,
    p_usuario_id  integer,
    p_datos       jsonb DEFAULT '{}'::jsonb
) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    v_articulo_id  integer;
    v_controlado   boolean;
    v_lote         pos.lotes%ROWTYPE;
    v_saldo_lote   integer;
    v_saldo_art    integer;
    v_mov_id       integer;
    v_fecha        timestamptz := clock_timestamp();
    v_libro        jsonb := coalesce(p_datos -> 'libro', '{}'::jsonb);
    v_tipo_libro   text;
    v_folio        integer;
    v_hash_ant     text;
BEGIN
    IF p_cantidad IS NULL OR p_cantidad = 0 THEN
        RAISE EXCEPTION 'La cantidad de un movimiento no puede ser 0' USING ERRCODE = 'check_violation';
    END IF;
    SELECT articulo_id INTO v_articulo_id FROM pos.lotes WHERE id = p_lote_id;
    IF v_articulo_id IS NULL THEN
        RAISE EXCEPTION 'No existe el lote %', p_lote_id USING ERRCODE = 'no_data_found';
    END IF;
    -- Orden fijo de bloqueo en todo el sistema: primero el artículo, después el lote.
    SELECT es_controlado INTO v_controlado FROM pos.articulos WHERE id = v_articulo_id FOR UPDATE;
    SELECT * INTO v_lote FROM pos.lotes WHERE id = p_lote_id FOR UPDATE;

    PERFORM set_config('pos.movimiento', 'si', true);
    -- lotes_saldo_no_negativo corta acá si no alcanza (check_violation → STOCK_INSUFICIENTE)
    UPDATE pos.lotes SET saldo = saldo + p_cantidad WHERE id = p_lote_id RETURNING saldo INTO v_saldo_lote;
    SELECT coalesce(sum(saldo), 0)::integer INTO v_saldo_art FROM pos.lotes WHERE articulo_id = v_articulo_id;

    INSERT INTO pos.movimientos_stock (fecha, tipo, articulo_id, lote_id, cantidad, saldo_lote, saldo_articulo,
        costo_unitario, venta_id, devolucion_id, ingreso_id, revierte_id, usuario_id, motivo)
    VALUES (v_fecha, p_tipo, v_articulo_id, p_lote_id, p_cantidad, v_saldo_lote, v_saldo_art,
        coalesce((p_datos ->> 'costoUnitario')::numeric, v_lote.costo_unitario),
        (p_datos ->> 'ventaId')::integer, (p_datos ->> 'devolucionId')::integer,
        (p_datos ->> 'ingresoId')::integer, (p_datos ->> 'revierteId')::integer,
        p_usuario_id, p_datos ->> 'motivo')
    RETURNING id INTO v_mov_id;

    IF v_controlado THEN
        IF p_usuario_id IS NULL THEN
            RAISE EXCEPTION 'Un movimiento de un controlado necesita al usuario responsable'
                USING ERRCODE = 'not_null_violation';
        END IF;
        v_tipo_libro := CASE p_tipo
            WHEN 'apertura' THEN 'apertura'
            WHEN 'ingreso_compra' THEN 'entrada_compra'
            WHEN 'venta' THEN 'salida_dispensacion'
            WHEN 'anulacion_venta' THEN 'anulacion_dispensacion'
            WHEN 'devolucion_venta' THEN 'entrada_devolucion'
            WHEN 'ajuste_positivo' THEN 'ajuste_positivo'
            WHEN 'ajuste_negativo' THEN 'ajuste_negativo'
            ELSE 'salida_baja'
        END;
        SELECT folio, hash INTO v_folio, v_hash_ant
          FROM pos.libro_controlados WHERE articulo_id = v_articulo_id ORDER BY folio DESC LIMIT 1;
        v_folio := coalesce(v_folio, 0) + 1;
        INSERT INTO pos.libro_controlados (articulo_id, folio, fecha, tipo, lote_id, numero_lote, vencimiento,
            cantidad, saldo_lote, saldo_articulo, movimiento_id, venta_id, receta_id, receta_numero,
            prescriptor_nombre, prescriptor_registro, paciente_nombre, paciente_documento,
            usuario_id, autorizado_por, observacion, hash_anterior, hash)
        VALUES (v_articulo_id, v_folio, v_fecha, v_tipo_libro, p_lote_id, v_lote.numero, v_lote.vencimiento,
            p_cantidad, v_saldo_lote, v_saldo_art, v_mov_id, (p_datos ->> 'ventaId')::integer,
            (v_libro ->> 'recetaId')::integer, v_libro ->> 'recetaNumero',
            v_libro ->> 'prescriptorNombre', v_libro ->> 'prescriptorRegistro',
            v_libro ->> 'pacienteNombre', v_libro ->> 'pacienteDocumento',
            p_usuario_id, (v_libro ->> 'autorizadoPor')::integer, v_libro ->> 'observacion',
            v_hash_ant,
            pos.hash_libro(v_hash_ant, v_articulo_id, v_folio, v_fecha, v_tipo_libro, p_lote_id, v_lote.numero,
                v_lote.vencimiento, p_cantidad, v_saldo_lote, v_saldo_art, v_mov_id,
                v_libro ->> 'recetaNumero', v_libro ->> 'pacienteDocumento', p_usuario_id));
    END IF;
    PERFORM set_config('pos.movimiento', '', true);
    RETURN v_mov_id;
END;
$$;

-- Verifica folios, cadena de hash, contenido y saldos de un artículo. Sin filas = libro íntegro.
CREATE FUNCTION pos.verificar_libro(p_articulo_id integer)
RETURNS TABLE (folio_con_problema integer, problema text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
    r                 record;
    v_folio_esperado  integer := 1;
    v_hash_esperado   text := NULL;
    v_saldo           integer := 0;
BEGIN
    FOR r IN SELECT * FROM pos.libro_controlados l WHERE l.articulo_id = p_articulo_id ORDER BY l.folio LOOP
        IF r.folio <> v_folio_esperado THEN
            folio_con_problema := r.folio; problema := 'Falta el folio ' || v_folio_esperado; RETURN NEXT;
        END IF;
        IF r.hash_anterior IS DISTINCT FROM v_hash_esperado THEN
            folio_con_problema := r.folio; problema := 'La cadena de hash está cortada'; RETURN NEXT;
        END IF;
        IF r.hash <> pos.hash_libro(r.hash_anterior, r.articulo_id, r.folio, r.fecha, r.tipo, r.lote_id,
                r.numero_lote, r.vencimiento, r.cantidad, r.saldo_lote, r.saldo_articulo, r.movimiento_id,
                r.receta_numero, r.paciente_documento, r.usuario_id) THEN
            folio_con_problema := r.folio; problema := 'El contenido del folio fue alterado'; RETURN NEXT;
        END IF;
        IF r.saldo_articulo <> v_saldo + r.cantidad THEN
            folio_con_problema := r.folio; problema := 'El saldo no sigue al del folio anterior'; RETURN NEXT;
        END IF;
        v_folio_esperado := r.folio + 1;
        v_hash_esperado := r.hash;
        v_saldo := r.saldo_articulo;
    END LOOP;
    IF v_saldo <> (SELECT coalesce(sum(saldo), 0) FROM pos.lotes WHERE articulo_id = p_articulo_id) THEN
        folio_con_problema := NULL; problema := 'El saldo del libro no coincide con el stock de los lotes'; RETURN NEXT;
    END IF;
END;
$$;

CREATE VIEW pos.v_stock_articulos AS
SELECT a.id AS articulo_id,
       coalesce(sum(l.saldo), 0)::integer AS saldo_total,
       coalesce(sum(l.saldo) FILTER (WHERE l.estado = 'disponible'
           AND (l.vencimiento IS NULL OR l.vencimiento >= pos.hoy())), 0)::integer AS saldo_vendible,
       min(l.vencimiento) FILTER (WHERE l.saldo > 0 AND l.estado = 'disponible'
           AND l.vencimiento >= pos.hoy()) AS proximo_vencimiento
FROM pos.articulos a
LEFT JOIN pos.lotes l ON l.articulo_id = a.id
GROUP BY a.id;
