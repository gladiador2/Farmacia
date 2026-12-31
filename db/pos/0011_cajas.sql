-- 0011 · Cajas y arqueos. Cada venta, anulación, devolución, ingreso y retiro queda anotado en una caja; al cerrarla, el
-- arqueo compara lo que tiene que haber con lo que se contó, por medio de pago (sin billetes ni monedas).
-- Solo agrega: las ventas de antes de esta migración quedan sin caja y no entran en ningún arqueo.

CREATE TABLE pos.cajas (
    id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre      text NOT NULL,
    activa      boolean NOT NULL DEFAULT true,
    creada_por  integer REFERENCES sifen.usuarios (id),
    creada_en   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT cajas_nombre_largo CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 40)
);
CREATE UNIQUE INDEX cajas_nombre_unico ON pos.cajas (pos.normalizar(btrim(nombre)));
INSERT INTO pos.cajas (nombre) VALUES ('Caja 1');

-- Un arqueo va desde que se abre la caja hasta que se cierra.
CREATE TABLE pos.arqueos (
    id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    caja_id        integer NOT NULL REFERENCES pos.cajas (id),
    fondo_inicial  bigint NOT NULL,
    abierto_por    integer NOT NULL REFERENCES sifen.usuarios (id),
    abierto_en     timestamptz NOT NULL DEFAULT now(),
    cerrado_por    integer REFERENCES sifen.usuarios (id),
    cerrado_en     timestamptz,
    observacion    text,
    CONSTRAINT arqueos_id_y_caja UNIQUE (id, caja_id),
    CONSTRAINT arqueos_fondo CHECK (fondo_inicial >= 0),
    CONSTRAINT arqueos_cierre CHECK ((cerrado_en IS NULL) = (cerrado_por IS NULL) AND (observacion IS NULL OR cerrado_en IS NOT NULL))
);
CREATE UNIQUE INDEX arqueos_uno_abierto ON pos.arqueos (caja_id) WHERE cerrado_en IS NULL;

-- El resultado del cierre: qué tenía que haber y qué se contó de cada medio de pago.
CREATE TABLE pos.arqueo_medios (
    arqueo_id  integer NOT NULL REFERENCES pos.arqueos (id),
    medio      text NOT NULL,
    esperado   bigint NOT NULL,
    contado    bigint NOT NULL,
    PRIMARY KEY (arqueo_id, medio),
    CONSTRAINT arqueo_medios_medio CHECK (medio IN
        ('efectivo', 'tarjeta_debito', 'tarjeta_credito', 'transferencia', 'billetera', 'pago_electronico', 'otro')),
    CONSTRAINT arqueo_medios_efectivo CHECK (medio <> 'efectivo' OR contado >= 0)
);

-- Todo lo que cambia lo que tiene que haber en una caja, con su signo. Una operación con dos medios de pago son dos filas.
CREATE TABLE pos.movimientos_caja (
    id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    caja_id        integer NOT NULL REFERENCES pos.cajas (id),
    arqueo_id      integer,                 -- NULL = se confirmó con la caja cerrada: entra en su próximo arqueo
    tipo           text NOT NULL,
    medio          text NOT NULL,
    monto          integer NOT NULL,        -- lo que entra suma, lo que sale resta
    venta_id       integer REFERENCES pos.ventas (id),
    devolucion_id  integer REFERENCES pos.devoluciones (id),
    motivo         text,                    -- de un ingreso o un retiro
    usuario_id     integer NOT NULL REFERENCES sifen.usuarios (id),
    creado_en      timestamptz NOT NULL DEFAULT now(),
    idempotencia   uuid,                    -- de un ingreso o un retiro: repetir el pedido no lo anota dos veces
    hash_pedido    char(64),
    CONSTRAINT movimientos_caja_arqueo FOREIGN KEY (arqueo_id, caja_id) REFERENCES pos.arqueos (id, caja_id),
    CONSTRAINT movimientos_caja_medio CHECK (medio IN
        ('efectivo', 'tarjeta_debito', 'tarjeta_credito', 'transferencia', 'billetera', 'pago_electronico', 'otro')),
    CONSTRAINT movimientos_caja_tipo CHECK (
        (tipo = 'venta' AND monto > 0 AND venta_id IS NOT NULL AND devolucion_id IS NULL AND arqueo_id IS NOT NULL)
        OR (tipo = 'anulacion' AND monto < 0 AND venta_id IS NOT NULL AND devolucion_id IS NULL)
        OR (tipo = 'devolucion' AND monto < 0 AND venta_id IS NOT NULL AND devolucion_id IS NOT NULL)
        OR (tipo = 'ingreso' AND monto > 0 AND medio = 'efectivo' AND arqueo_id IS NOT NULL AND motivo IS NOT NULL AND venta_id IS NULL AND devolucion_id IS NULL)
        OR (tipo = 'retiro' AND monto < 0 AND medio = 'efectivo' AND arqueo_id IS NOT NULL AND motivo IS NOT NULL AND venta_id IS NULL AND devolucion_id IS NULL)),
    CONSTRAINT movimientos_caja_idempotencia_unica UNIQUE (idempotencia),
    CONSTRAINT movimientos_caja_idempotencia_con_hash CHECK ((idempotencia IS NULL) = (hash_pedido IS NULL))
);
CREATE INDEX movimientos_caja_arqueo_idx ON pos.movimientos_caja (arqueo_id, id);
CREATE INDEX movimientos_caja_venta_idx ON pos.movimientos_caja (venta_id) WHERE venta_id IS NOT NULL;
CREATE INDEX movimientos_caja_en_espera_idx ON pos.movimientos_caja (caja_id) WHERE arqueo_id IS NULL;
-- Una operación no se anota dos veces.
CREATE UNIQUE INDEX movimientos_caja_venta_unica ON pos.movimientos_caja (venta_id, medio) WHERE tipo = 'venta';
CREATE UNIQUE INDEX movimientos_caja_anulacion_unica ON pos.movimientos_caja (venta_id, medio) WHERE tipo = 'anulacion';
CREATE UNIQUE INDEX movimientos_caja_devolucion_unica ON pos.movimientos_caja (devolucion_id, medio) WHERE tipo = 'devolucion';

-- Un arqueo abierto solo se puede cerrar; uno cerrado no cambia más.
CREATE FUNCTION pos.proteger_arqueos() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF OLD.cerrado_en IS NOT NULL THEN
        RAISE EXCEPTION 'El arqueo % está cerrado: no se puede cambiar', OLD.id USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.cerrado_en IS NULL
       OR (to_jsonb(NEW) - ARRAY['cerrado_en', 'cerrado_por', 'observacion']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['cerrado_en', 'cerrado_por', 'observacion']) THEN
        RAISE EXCEPTION 'Un arqueo abierto solo se puede cerrar' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER arqueos_proteger BEFORE UPDATE ON pos.arqueos
    FOR EACH ROW EXECUTE FUNCTION pos.proteger_arqueos();
CREATE TRIGGER arqueos_sin_borrar BEFORE DELETE ON pos.arqueos
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();
CREATE TRIGGER arqueos_sin_vaciar BEFORE TRUNCATE ON pos.arqueos
    FOR EACH STATEMENT EXECUTE FUNCTION pos.solo_agregar();

-- En un arqueo cerrado no entra nada: ni movimientos ni conteos.
CREATE FUNCTION pos.exigir_arqueo_abierto() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF NEW.arqueo_id IS NOT NULL AND EXISTS (SELECT 1 FROM pos.arqueos WHERE id = NEW.arqueo_id AND cerrado_en IS NOT NULL) THEN
        RAISE EXCEPTION 'El arqueo % está cerrado: no se puede cambiar', NEW.arqueo_id USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER arqueo_medios_abierto BEFORE INSERT ON pos.arqueo_medios
    FOR EACH ROW EXECUTE FUNCTION pos.exigir_arqueo_abierto();
CREATE TRIGGER arqueo_medios_solo_agregar BEFORE UPDATE OR DELETE ON pos.arqueo_medios
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();
CREATE TRIGGER arqueo_medios_sin_vaciar BEFORE TRUNCATE ON pos.arqueo_medios
    FOR EACH STATEMENT EXECUTE FUNCTION pos.solo_agregar();

-- De un movimiento solo cambia una cosa, una vez: el que esperaba con la caja cerrada entra en el arqueo siguiente.
CREATE FUNCTION pos.proteger_movimientos_caja() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF OLD.arqueo_id IS NOT NULL OR NEW.arqueo_id IS NULL OR (to_jsonb(NEW) - 'arqueo_id') IS DISTINCT FROM (to_jsonb(OLD) - 'arqueo_id') THEN
        RAISE EXCEPTION 'Un movimiento de caja no se puede cambiar' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER movimientos_caja_abierto BEFORE INSERT OR UPDATE ON pos.movimientos_caja
    FOR EACH ROW EXECUTE FUNCTION pos.exigir_arqueo_abierto();
CREATE TRIGGER movimientos_caja_proteger BEFORE UPDATE ON pos.movimientos_caja
    FOR EACH ROW EXECUTE FUNCTION pos.proteger_movimientos_caja();
CREATE TRIGGER movimientos_caja_sin_borrar BEFORE DELETE ON pos.movimientos_caja
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();
CREATE TRIGGER movimientos_caja_sin_vaciar BEFORE TRUNCATE ON pos.movimientos_caja
    FOR EACH STATEMENT EXECUTE FUNCTION pos.solo_agregar();

-- De qué caja sale la plata y cómo se devuelve. Se guarda al pedirlo: la confirmación puede llegar después, con la
-- respuesta de SIFEN. «mismo» = como se pagó; «efectivo» = todo en efectivo. NULL en lo de antes de las cajas.
ALTER TABLE pos.ventas ADD COLUMN anulacion_caja_id integer REFERENCES pos.cajas (id);
ALTER TABLE pos.ventas ADD COLUMN anulacion_reintegro text CONSTRAINT ventas_anulacion_reintegro CHECK (anulacion_reintegro IN ('mismo', 'efectivo'));
ALTER TABLE pos.devoluciones ADD COLUMN caja_id integer REFERENCES pos.cajas (id);
ALTER TABLE pos.devoluciones ADD COLUMN reintegro text CONSTRAINT devoluciones_reintegro CHECK (reintegro IN ('mismo', 'efectivo'));

INSERT INTO pos.permisos (codigo, modulo, descripcion) VALUES
    ('caja.operar', 'caja', 'Abrir la caja, cerrarla con su arqueo y anotar ingresos y retiros de efectivo'),
    ('caja.ver', 'caja', 'Ver lo que tiene que haber con la caja abierta y los arqueos de todos');

-- Vender, anular y devolver piden la caja abierta: la opera quien ya podía hacerlo, también por una excepción propia.
INSERT INTO pos.rol_permisos (rol_id, permiso)
SELECT DISTINCT rol_id, 'caja.operar' FROM pos.rol_permisos WHERE permiso IN ('ventas.crear', 'ventas.anular', 'devoluciones.crear');
INSERT INTO pos.rol_permisos (rol_id, permiso)
SELECT DISTINCT rol_id, 'caja.ver' FROM pos.rol_permisos WHERE permiso IN ('ventas.anular', 'auditoria.ver');
INSERT INTO pos.usuario_permisos (usuario_id, permiso, concedido)
SELECT usuario_id, 'caja.operar', concedido FROM pos.usuario_permisos WHERE permiso = 'ventas.crear';
