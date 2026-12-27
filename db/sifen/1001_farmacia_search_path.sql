-- =====================================================================================
-- 1001 · PROPIA DE FARMACIA (no viene de BackendApp)
--
-- Las migraciones 0001 y 0002 son copias idénticas de BackendApp (db/migraciones) y se
-- aplican en el esquema `sifen`. Las funciones de los disparadores nombran tablas sin
-- esquema: se les fija search_path para que funcionen también desde una conexión cuyo
-- search_path no incluya `sifen` (por ejemplo, la del POS en lib/db.ts).
--
-- Numeración: las migraciones copiadas de BackendApp conservan su número (0003, 0004...);
-- las propias de farmacia usan 1001 en adelante para no chocar con ellas.
-- =====================================================================================

ALTER FUNCTION fijar_actualizado_en() SET search_path = sifen, public;
ALTER FUNCTION documentos_antes_de_actualizar() SET search_path = sifen, public;
ALTER FUNCTION numeraciones_no_bajar_ultimo() SET search_path = sifen, public;
