-- 0012 · Sucursales. Cada lote, ingreso, venta, devolución, caja, folio del libro y autorización pasa a tener la suya.
-- Lo que ya existe queda en la sucursal 1. Solo agrega: el código publicado antes de esta migración sigue funcionando
-- igual, porque lo que inserta sin decir la sucursal va a la 1 y los índices de antes siguen. Lo que impide tener la
-- segunda sucursal (esos índices y esos valores por defecto) se saca recién en 0013.

CREATE TABLE pos.sucursales (
    id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre           text NOT NULL,
    establecimiento  text,                    -- con qué factura · NULL = el de «Emisión por defecto»
    punto            text,
    activa           boolean NOT NULL DEFAULT true,
    creada_por       integer REFERENCES sifen.usuarios (id),
    creada_en        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT sucursales_nombre_largo CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 60),
    CONSTRAINT sucursales_emision_completa CHECK ((establecimiento IS NULL) = (punto IS NULL)),
    CONSTRAINT sucursales_emision FOREIGN KEY (establecimiento, punto) REFERENCES sifen.puntos_expedicion (establecimiento, codigo)
);
CREATE UNIQUE INDEX sucursales_nombre_unico ON pos.sucursales (pos.normalizar(btrim(nombre)));
CREATE UNIQUE INDEX sucursales_establecimiento_unico ON pos.sucursales (establecimiento) WHERE establecimiento IS NOT NULL;
-- Hasta 0013 hay una sola: los índices de antes todavía impiden repetir en otra un lote, un folio o una caja.
CREATE UNIQUE INDEX sucursales_una_sola ON pos.sucursales ((true));
INSERT INTO pos.sucursales (nombre) VALUES ('Casa central');

-- En cuáles trabaja cada usuario. Ver las demás es otra cosa: el permiso sucursales.ver_todas.
CREATE TABLE pos.usuario_sucursales (
    usuario_id   integer NOT NULL REFERENCES sifen.usuarios (id) ON DELETE CASCADE,
    sucursal_id  integer NOT NULL REFERENCES pos.sucursales (id),
    PRIMARY KEY (usuario_id, sucursal_id)
);
CREATE INDEX usuario_sucursales_sucursal_idx ON pos.usuario_sucursales (sucursal_id);
INSERT INTO pos.usuario_sucursales (usuario_id, sucursal_id) SELECT id, 1 FROM sifen.usuarios;

-- ADD COLUMN con DEFAULT no reescribe la tabla ni dispara los triggers de solo agregar.
ALTER TABLE pos.lotes             ADD COLUMN sucursal_id integer NOT NULL DEFAULT 1 REFERENCES pos.sucursales (id);
ALTER TABLE pos.ingresos          ADD COLUMN sucursal_id integer NOT NULL DEFAULT 1 REFERENCES pos.sucursales (id);
ALTER TABLE pos.movimientos_stock ADD COLUMN sucursal_id integer NOT NULL DEFAULT 1 REFERENCES pos.sucursales (id);
ALTER TABLE pos.libro_controlados ADD COLUMN sucursal_id integer NOT NULL DEFAULT 1 REFERENCES pos.sucursales (id);
ALTER TABLE pos.ventas            ADD COLUMN sucursal_id integer NOT NULL DEFAULT 1 REFERENCES pos.sucursales (id);
ALTER TABLE pos.devoluciones      ADD COLUMN sucursal_id integer NOT NULL DEFAULT 1 REFERENCES pos.sucursales (id);
ALTER TABLE pos.cajas             ADD COLUMN sucursal_id integer NOT NULL DEFAULT 1 REFERENCES pos.sucursales (id);
ALTER TABLE pos.movimientos_caja  ADD COLUMN sucursal_id integer NOT NULL DEFAULT 1 REFERENCES pos.sucursales (id);
ALTER TABLE pos.autorizaciones    ADD COLUMN sucursal_id integer NOT NULL DEFAULT 1 REFERENCES pos.sucursales (id);
-- La bitácora admite NULL = de la empresa (usuarios, catálogo, ajustes). Lo que no lo diga, hasta 0013, es de la 1.
ALTER TABLE pos.bitacora          ADD COLUMN sucursal_id integer DEFAULT 1 REFERENCES pos.sucursales (id);

-- La base impide mezclar: un movimiento es de la sucursal de su lote, de su venta, de su ingreso y de su devolución.
ALTER TABLE pos.lotes        ADD CONSTRAINT lotes_id_y_sucursal        UNIQUE (id, sucursal_id);
ALTER TABLE pos.ingresos     ADD CONSTRAINT ingresos_id_y_sucursal     UNIQUE (id, sucursal_id);
ALTER TABLE pos.ventas       ADD CONSTRAINT ventas_id_y_sucursal       UNIQUE (id, sucursal_id);
ALTER TABLE pos.devoluciones ADD CONSTRAINT devoluciones_id_y_sucursal UNIQUE (id, sucursal_id);
ALTER TABLE pos.cajas        ADD CONSTRAINT cajas_id_y_sucursal        UNIQUE (id, sucursal_id);
ALTER TABLE pos.movimientos_stock
    ADD CONSTRAINT movimientos_lote_sucursal FOREIGN KEY (lote_id, sucursal_id) REFERENCES pos.lotes (id, sucursal_id),
    ADD CONSTRAINT movimientos_venta_sucursal FOREIGN KEY (venta_id, sucursal_id) REFERENCES pos.ventas (id, sucursal_id),
    ADD CONSTRAINT movimientos_ingreso_sucursal FOREIGN KEY (ingreso_id, sucursal_id) REFERENCES pos.ingresos (id, sucursal_id),
    ADD CONSTRAINT movimientos_devolucion_sucursal FOREIGN KEY (devolucion_id, sucursal_id) REFERENCES pos.devoluciones (id, sucursal_id);
ALTER TABLE pos.libro_controlados
    ADD CONSTRAINT libro_lote_sucursal FOREIGN KEY (lote_id, sucursal_id) REFERENCES pos.lotes (id, sucursal_id);
ALTER TABLE pos.ventas
    ADD CONSTRAINT ventas_anulacion_caja_sucursal FOREIGN KEY (anulacion_caja_id, sucursal_id) REFERENCES pos.cajas (id, sucursal_id);
ALTER TABLE pos.devoluciones
    ADD CONSTRAINT devoluciones_venta_sucursal FOREIGN KEY (venta_id, sucursal_id) REFERENCES pos.ventas (id, sucursal_id),
    ADD CONSTRAINT devoluciones_caja_sucursal FOREIGN KEY (caja_id, sucursal_id) REFERENCES pos.cajas (id, sucursal_id);
ALTER TABLE pos.movimientos_caja
    ADD CONSTRAINT movimientos_caja_caja_sucursal FOREIGN KEY (caja_id, sucursal_id) REFERENCES pos.cajas (id, sucursal_id),
    ADD CONSTRAINT movimientos_caja_venta_sucursal FOREIGN KEY (venta_id, sucursal_id) REFERENCES pos.ventas (id, sucursal_id);

-- Lo que hoy no se repite en la empresa no se repite en la sucursal. Los índices de antes conviven hasta 0013.
CREATE UNIQUE INDEX lotes_numero_por_sucursal ON pos.lotes (sucursal_id, articulo_id, numero);
CREATE UNIQUE INDEX lotes_generico_por_sucursal ON pos.lotes (sucursal_id, articulo_id) WHERE es_generico;
CREATE UNIQUE INDEX libro_folio_por_sucursal ON pos.libro_controlados (sucursal_id, articulo_id, folio);
CREATE UNIQUE INDEX cajas_nombre_por_sucursal ON pos.cajas (sucursal_id, pos.normalizar(btrim(nombre)));
CREATE INDEX ventas_sucursal_idx ON pos.ventas (sucursal_id, id DESC);
CREATE INDEX movimientos_sucursal_idx ON pos.movimientos_stock (sucursal_id, id DESC);

CREATE OR REPLACE FUNCTION pos.lotes_proteger() RETURNS trigger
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
    IF NEW.sucursal_id <> OLD.sucursal_id THEN
        RAISE EXCEPTION 'Un lote no cambia de sucursal' USING ERRCODE = 'check_violation';
    END IF;
    NEW.actualizado_en := now();
    RETURN NEW;
END;
$$;

-- Igual que en 0005, con la misma firma: la sucursal la da el lote. El saldo del artículo, los folios y la cadena del
-- libro pasan a ser los de esa sucursal (con una sola, son los mismos de antes).
CREATE OR REPLACE FUNCTION pos.registrar_movimiento(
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
    SELECT coalesce(sum(saldo), 0)::integer INTO v_saldo_art
      FROM pos.lotes WHERE articulo_id = v_articulo_id AND sucursal_id = v_lote.sucursal_id;

    INSERT INTO pos.movimientos_stock (fecha, tipo, articulo_id, lote_id, sucursal_id, cantidad, saldo_lote, saldo_articulo,
        costo_unitario, venta_id, devolucion_id, ingreso_id, revierte_id, usuario_id, motivo)
    VALUES (v_fecha, p_tipo, v_articulo_id, p_lote_id, v_lote.sucursal_id, p_cantidad, v_saldo_lote, v_saldo_art,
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
          FROM pos.libro_controlados WHERE articulo_id = v_articulo_id AND sucursal_id = v_lote.sucursal_id
         ORDER BY folio DESC LIMIT 1;
        v_folio := coalesce(v_folio, 0) + 1;
        INSERT INTO pos.libro_controlados (articulo_id, folio, fecha, tipo, lote_id, sucursal_id, numero_lote, vencimiento,
            cantidad, saldo_lote, saldo_articulo, movimiento_id, venta_id, receta_id, receta_numero,
            prescriptor_nombre, prescriptor_registro, paciente_nombre, paciente_documento,
            usuario_id, autorizado_por, observacion, hash_anterior, hash)
        VALUES (v_articulo_id, v_folio, v_fecha, v_tipo_libro, p_lote_id, v_lote.sucursal_id, v_lote.numero, v_lote.vencimiento,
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

-- El libro de una sucursal. Sin filas = libro íntegro.
CREATE FUNCTION pos.verificar_libro(p_sucursal_id integer, p_articulo_id integer)
RETURNS TABLE (folio_con_problema integer, problema text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
    r                 record;
    v_folio_esperado  integer := 1;
    v_hash_esperado   text := NULL;
    v_saldo           integer := 0;
BEGIN
    FOR r IN SELECT * FROM pos.libro_controlados l
              WHERE l.sucursal_id = p_sucursal_id AND l.articulo_id = p_articulo_id ORDER BY l.folio LOOP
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
    IF v_saldo <> (SELECT coalesce(sum(saldo), 0) FROM pos.lotes WHERE sucursal_id = p_sucursal_id AND articulo_id = p_articulo_id) THEN
        folio_con_problema := NULL; problema := 'El saldo del libro no coincide con el stock de los lotes'; RETURN NEXT;
    END IF;
END;
$$;

-- La de antes, para el código publicado: los libros de ese artículo en todas las sucursales.
CREATE OR REPLACE FUNCTION pos.verificar_libro(p_articulo_id integer)
RETURNS TABLE (folio_con_problema integer, problema text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
    RETURN QUERY SELECT v.folio_con_problema, v.problema
                   FROM pos.sucursales s CROSS JOIN LATERAL pos.verificar_libro(s.id, p_articulo_id) v ORDER BY s.id;
END;
$$;

-- Como pos.v_stock_articulos (que sigue siendo el total de la empresa), con una fila por sucursal y artículo.
CREATE VIEW pos.v_stock_sucursales AS
SELECT s.id AS sucursal_id, a.id AS articulo_id,
       coalesce(sum(l.saldo), 0)::integer AS saldo_total,
       coalesce(sum(l.saldo) FILTER (WHERE l.estado = 'disponible'
           AND (l.vencimiento IS NULL OR l.vencimiento >= pos.hoy())), 0)::integer AS saldo_vendible,
       min(l.vencimiento) FILTER (WHERE l.saldo > 0 AND l.estado = 'disponible'
           AND l.vencimiento >= pos.hoy()) AS proximo_vencimiento
FROM pos.sucursales s
CROSS JOIN pos.articulos a
LEFT JOIN pos.lotes l ON l.articulo_id = a.id AND l.sucursal_id = s.id
GROUP BY s.id, a.id;

INSERT INTO pos.permisos (codigo, modulo, descripcion) VALUES
    ('sucursales.ver_todas', 'sucursales', 'Ver los datos de todas las sucursales, no solo de las asignadas'),
    ('sucursales.administrar', 'sucursales', 'Crear y editar sucursales y elegir en cuáles trabaja cada usuario');
INSERT INTO pos.rol_permisos (rol_id, permiso) SELECT id, 'sucursales.ver_todas' FROM pos.roles WHERE codigo = 'auditor';
