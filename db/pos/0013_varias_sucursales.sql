-- 0013 · Desde acá puede haber más de una sucursal. Saca lo que lo impedía; no borra ningún dato. El código que no escribe la
-- sucursal en cada operación deja de poder vender: se aplica con el servidor parado y junto con el código que la escribe
-- (DEPLOYMENT.md). Mientras haya una sola se deshace con pendientes/deshacer_0013.sql.

DROP INDEX pos.sucursales_una_sola;

-- El número de lote, el lote genérico, el folio y el nombre de la caja ya no se repiten dentro de cada sucursal (0012).
ALTER TABLE pos.lotes DROP CONSTRAINT lotes_numero_unico;
DROP INDEX pos.lotes_un_generico;
ALTER TABLE pos.libro_controlados DROP CONSTRAINT libro_folio_unico;
DROP INDEX pos.cajas_nombre_unico;

-- Olvidarse de la sucursal pasa a ser un error, no «la 1».
ALTER TABLE pos.lotes             ALTER COLUMN sucursal_id DROP DEFAULT;
ALTER TABLE pos.ingresos          ALTER COLUMN sucursal_id DROP DEFAULT;
ALTER TABLE pos.movimientos_stock ALTER COLUMN sucursal_id DROP DEFAULT;
ALTER TABLE pos.libro_controlados ALTER COLUMN sucursal_id DROP DEFAULT;
ALTER TABLE pos.ventas            ALTER COLUMN sucursal_id DROP DEFAULT;
ALTER TABLE pos.devoluciones      ALTER COLUMN sucursal_id DROP DEFAULT;
ALTER TABLE pos.cajas             ALTER COLUMN sucursal_id DROP DEFAULT;
ALTER TABLE pos.movimientos_caja  ALTER COLUMN sucursal_id DROP DEFAULT;
ALTER TABLE pos.autorizaciones    ALTER COLUMN sucursal_id DROP DEFAULT;
ALTER TABLE pos.bitacora          ALTER COLUMN sucursal_id DROP DEFAULT;

-- Con una sola nadie necesita tenerla asignada; con dos, sí.
INSERT INTO pos.usuario_sucursales (usuario_id, sucursal_id)
SELECT u.id, 1 FROM sifen.usuarios u WHERE NOT EXISTS (SELECT 1 FROM pos.usuario_sucursales x WHERE x.usuario_id = u.id);
