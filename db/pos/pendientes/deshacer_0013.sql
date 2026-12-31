-- Vuelve la base a 0012, para poder publicar otra vez el código anterior. Solo sirve mientras haya una sola sucursal.
DO $$
BEGIN
    IF (SELECT count(*) FROM pos.sucursales) > 1 THEN
        RAISE EXCEPTION 'Ya hay más de una sucursal: para volver atrás hace falta el respaldo';
    END IF;
END;
$$;
CREATE UNIQUE INDEX sucursales_una_sola ON pos.sucursales ((true));
ALTER TABLE pos.lotes ADD CONSTRAINT lotes_numero_unico UNIQUE (articulo_id, numero);
CREATE UNIQUE INDEX lotes_un_generico ON pos.lotes (articulo_id) WHERE es_generico;
ALTER TABLE pos.libro_controlados ADD CONSTRAINT libro_folio_unico UNIQUE (articulo_id, folio);
CREATE UNIQUE INDEX cajas_nombre_unico ON pos.cajas (pos.normalizar(btrim(nombre)));
ALTER TABLE pos.lotes             ALTER COLUMN sucursal_id SET DEFAULT 1;
ALTER TABLE pos.ingresos          ALTER COLUMN sucursal_id SET DEFAULT 1;
ALTER TABLE pos.movimientos_stock ALTER COLUMN sucursal_id SET DEFAULT 1;
ALTER TABLE pos.libro_controlados ALTER COLUMN sucursal_id SET DEFAULT 1;
ALTER TABLE pos.ventas            ALTER COLUMN sucursal_id SET DEFAULT 1;
ALTER TABLE pos.devoluciones      ALTER COLUMN sucursal_id SET DEFAULT 1;
ALTER TABLE pos.cajas             ALTER COLUMN sucursal_id SET DEFAULT 1;
ALTER TABLE pos.movimientos_caja  ALTER COLUMN sucursal_id SET DEFAULT 1;
ALTER TABLE pos.autorizaciones    ALTER COLUMN sucursal_id SET DEFAULT 1;
ALTER TABLE pos.bitacora          ALTER COLUMN sucursal_id SET DEFAULT 1;
DELETE FROM pos.schema_migraciones WHERE version = '0013';
