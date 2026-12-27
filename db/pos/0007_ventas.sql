-- 0007 · Recetas, ventas (con copia de todo lo impreso), pagos y devoluciones.
CREATE TABLE pos.recetas (
    id                        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tipo                      text NOT NULL,          -- simple · archivada (retenida) · oficial (formulario especial)
    numero                    text NOT NULL,
    fecha_emision             date NOT NULL,
    prescriptor_nombre        text NOT NULL,
    prescriptor_registro      text,                   -- matrícula profesional
    prescriptor_especialidad  text,
    paciente_nombre           text,
    paciente_documento_tipo   smallint,               -- 1 CI · 2 pasaporte · 3 cédula extranjera · 4 residencia · 9 otro
    paciente_documento        text,
    paciente_domicilio        text,
    retenida                  boolean NOT NULL DEFAULT false,
    observacion               text,
    registrada_por            integer NOT NULL REFERENCES sifen.usuarios (id),
    creada_en                 timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT recetas_tipo_valido CHECK (tipo IN ('simple', 'archivada', 'oficial')),
    CONSTRAINT recetas_numero_largo CHECK (char_length(btrim(numero)) BETWEEN 1 AND 40),
    CONSTRAINT recetas_prescriptor_largo CHECK (char_length(btrim(prescriptor_nombre)) BETWEEN 3 AND 120),
    CONSTRAINT recetas_documento_tipo CHECK (paciente_documento_tipo IS NULL OR paciente_documento_tipo IN (1, 2, 3, 4, 9)),
    CONSTRAINT recetas_documento_completo CHECK ((paciente_documento IS NULL) = (paciente_documento_tipo IS NULL))
);
CREATE TRIGGER recetas_solo_agregar BEFORE UPDATE OR DELETE ON pos.recetas
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();

CREATE TABLE pos.ventas (
    id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    idempotencia         uuid NOT NULL,              -- la genera el navegador por intento de cobro
    hash_pedido          char(64) NOT NULL,          -- sha256 del JSON canónico del pedido
    estado               text NOT NULL DEFAULT 'confirmada',
    fecha                timestamptz NOT NULL DEFAULT now(),
    usuario_id           integer NOT NULL REFERENCES sifen.usuarios (id),
    cliente              jsonb,                      -- ClienteMinimo del motor, tal como se validó · NULL = innominado
    total                integer NOT NULL,
    descuento_total      integer NOT NULL DEFAULT 0,
    gravada10            integer NOT NULL DEFAULT 0,
    iva10                integer NOT NULL DEFAULT 0,
    gravada5             integer NOT NULL DEFAULT 0,
    iva5                 integer NOT NULL DEFAULT 0,
    exenta               integer NOT NULL DEFAULT 0,
    total_iva            integer NOT NULL DEFAULT 0,
    documento_id         integer REFERENCES sifen.documentos (id),
    referencia_sifen     text,                       -- 'V-<id>'
    plantilla_ticket_id  integer NOT NULL REFERENCES pos.plantillas_comprobante (id),
    logo_sha256          char(64) REFERENCES pos.logos_historial (sha256),
    kude_formato         text,
    snapshot_emisor      jsonb NOT NULL,             -- SnapshotEmisor (8.1)
    anulada_en           timestamptz,
    anulada_por          integer REFERENCES sifen.usuarios (id),   -- NULL si la anuló el conciliador
    motivo_anulacion     text,
    anulacion_error      text,
    CONSTRAINT ventas_idempotencia_unica UNIQUE (idempotencia),
    CONSTRAINT ventas_referencia_unica UNIQUE (referencia_sifen),
    CONSTRAINT ventas_estado_valido CHECK (estado IN ('confirmada', 'anulacion_pendiente', 'anulada')),
    CONSTRAINT ventas_importes CHECK (total >= 0 AND descuento_total >= 0 AND total_iva = iva10 + iva5),
    CONSTRAINT ventas_kude_formato CHECK (kude_formato IS NULL OR kude_formato IN ('A4', 'Ticket')),
    CONSTRAINT ventas_factura_con_referencia CHECK (documento_id IS NULL OR referencia_sifen IS NOT NULL),
    CONSTRAINT ventas_anulada_completa CHECK (estado <> 'anulada' OR (anulada_en IS NOT NULL AND motivo_anulacion IS NOT NULL))
);
CREATE INDEX ventas_fecha_idx ON pos.ventas (fecha DESC);
CREATE INDEX ventas_documento_idx ON pos.ventas (documento_id) WHERE documento_id IS NOT NULL;
CREATE INDEX ventas_anulacion_pendiente_idx ON pos.ventas (id) WHERE estado = 'anulacion_pendiente';

-- Una línea = una presentación de un lote. Todo lo impreso se copia: la venta no depende del catálogo de mañana.
CREATE TABLE pos.venta_items (
    id                        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    venta_id                  integer NOT NULL REFERENCES pos.ventas (id),
    linea                     smallint NOT NULL,
    articulo_id               integer NOT NULL REFERENCES pos.articulos (id),
    presentacion_id           integer NOT NULL REFERENCES pos.presentaciones (id),
    lote_id                   integer NOT NULL REFERENCES pos.lotes (id),
    movimiento_id             integer NOT NULL REFERENCES pos.movimientos_stock (id),
    codigo_item               text NOT NULL,
    descripcion               text NOT NULL,
    presentacion_nombre       text NOT NULL,
    numero_lote               text NOT NULL,
    vencimiento               date,
    factor                    integer NOT NULL,
    cantidad                  integer NOT NULL,     -- en la presentación
    cantidad_base             integer NOT NULL,
    precio_unitario           integer NOT NULL,     -- IVA incluido
    descuento                 integer NOT NULL DEFAULT 0,   -- por unidad
    total                     integer NOT NULL,
    iva_tipo                  smallint NOT NULL,
    iva_tasa                  smallint NOT NULL,
    iva_base                  smallint NOT NULL,
    condicion_venta           text NOT NULL,
    es_controlado             boolean NOT NULL,
    requiere_cadena_frio      boolean NOT NULL DEFAULT false,
    principios                text,                 -- «Paracetamol 500 mg» para el ticket
    receta_id                 integer REFERENCES pos.recetas (id),
    lote_sugerido_id          integer REFERENCES pos.lotes (id),   -- FEFO al vender
    motivo_cambio_lote        text,
    autorizacion_cambio_lote  uuid REFERENCES pos.autorizaciones (id),
    autorizacion_dispensa     uuid REFERENCES pos.autorizaciones (id),
    CONSTRAINT venta_items_linea_unica UNIQUE (venta_id, linea),
    CONSTRAINT venta_items_movimiento_unico UNIQUE (movimiento_id),
    CONSTRAINT venta_items_cantidades CHECK (linea > 0 AND factor > 0 AND cantidad > 0 AND cantidad_base = cantidad * factor),
    CONSTRAINT venta_items_importes CHECK (precio_unitario >= 0 AND descuento BETWEEN 0 AND precio_unitario
        AND total = (precio_unitario - descuento) * cantidad),
    CONSTRAINT venta_items_receta CHECK (condicion_venta = 'venta_libre' OR receta_id IS NOT NULL),
    CONSTRAINT venta_items_cambio_lote CHECK (lote_sugerido_id IS NULL OR lote_sugerido_id = lote_id OR motivo_cambio_lote IS NOT NULL)
);
CREATE INDEX venta_items_venta_idx ON pos.venta_items (venta_id);

CREATE TABLE pos.venta_pagos (
    id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    venta_id     integer NOT NULL REFERENCES pos.ventas (id),
    tipo         text NOT NULL,                -- subconjunto de TIPOS_PAGO del motor (lib/sifen/domain/catalogos.ts:32)
    monto        integer NOT NULL,             -- aplicado a la venta (es lo que va al DE)
    entregado    integer,                      -- solo efectivo
    vuelto       integer,
    descripcion  text,                         -- obligatoria con 'otro' (el motor la exige, de 4 a 30 caracteres)
    tarjeta      jsonb,                        -- forma de objetoTarjeta del motor: { marca, procesamiento, codigoAutorizacion, ultimosDigitos }
    CONSTRAINT venta_pagos_tipo_valido CHECK (tipo IN
        ('efectivo', 'tarjeta_debito', 'tarjeta_credito', 'transferencia', 'billetera', 'pago_electronico', 'otro')),
    CONSTRAINT venta_pagos_monto CHECK (monto > 0),
    CONSTRAINT venta_pagos_efectivo CHECK (entregado IS NULL OR (tipo = 'efectivo' AND entregado >= monto AND vuelto = entregado - monto)),
    CONSTRAINT venta_pagos_otro CHECK (tipo <> 'otro' OR descripcion IS NOT NULL),
    CONSTRAINT venta_pagos_tarjeta CHECK (tarjeta IS NULL OR tipo IN ('tarjeta_debito', 'tarjeta_credito'))
);
CREATE INDEX venta_pagos_venta_idx ON pos.venta_pagos (venta_id);

CREATE TABLE pos.devoluciones (
    id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    venta_id          integer NOT NULL REFERENCES pos.ventas (id),
    estado            text NOT NULL DEFAULT 'borrador',
    motivo_sifen      smallint NOT NULL,          -- 1..8 del catálogo de SIFEN (2 = devolución)
    motivo            text NOT NULL,
    referencia_sifen  text,                       -- 'D-<id>'
    documento_nc_id   integer REFERENCES sifen.documentos (id),
    total             integer NOT NULL,
    usuario_id        integer NOT NULL REFERENCES sifen.usuarios (id),
    creada_en         timestamptz NOT NULL DEFAULT now(),
    confirmada_en     timestamptz,
    error             text,
    CONSTRAINT devoluciones_estado_valido CHECK (estado IN ('borrador', 'confirmada', 'fallida')),
    CONSTRAINT devoluciones_motivo_sifen CHECK (motivo_sifen BETWEEN 1 AND 8),
    CONSTRAINT devoluciones_referencia_unica UNIQUE (referencia_sifen),
    CONSTRAINT devoluciones_total CHECK (total >= 0),
    CONSTRAINT devoluciones_confirmada CHECK (estado <> 'confirmada' OR confirmada_en IS NOT NULL)
);
CREATE INDEX devoluciones_venta_idx ON pos.devoluciones (venta_id);

CREATE TABLE pos.devolucion_items (
    id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    devolucion_id  integer NOT NULL REFERENCES pos.devoluciones (id),
    venta_item_id  integer NOT NULL REFERENCES pos.venta_items (id),
    cantidad       integer NOT NULL,              -- en la presentación vendida
    cantidad_base  integer NOT NULL,
    movimiento_id  integer REFERENCES pos.movimientos_stock (id),   -- se completa al confirmar
    CONSTRAINT devolucion_items_unico UNIQUE (devolucion_id, venta_item_id),
    CONSTRAINT devolucion_items_movimiento_unico UNIQUE (movimiento_id),
    CONSTRAINT devolucion_items_cantidades CHECK (cantidad > 0 AND cantidad_base > 0)
);

ALTER TABLE pos.movimientos_stock
    ADD CONSTRAINT movimientos_venta_fk FOREIGN KEY (venta_id) REFERENCES pos.ventas (id),
    ADD CONSTRAINT movimientos_devolucion_fk FOREIGN KEY (devolucion_id) REFERENCES pos.devoluciones (id);
ALTER TABLE pos.libro_controlados
    ADD CONSTRAINT libro_venta_fk FOREIGN KEY (venta_id) REFERENCES pos.ventas (id),
    ADD CONSTRAINT libro_receta_fk FOREIGN KEY (receta_id) REFERENCES pos.recetas (id);
ALTER TABLE pos.autorizaciones
    ADD CONSTRAINT autorizaciones_venta_fk FOREIGN KEY (venta_id) REFERENCES pos.ventas (id);
