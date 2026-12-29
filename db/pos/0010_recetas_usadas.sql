-- 0010 · Recetas ya usadas. Antes de vender un controlado se buscan las ventas anteriores con esa misma receta, para que
-- el regente la autorice sabiendo que ya se usó. Solo agrega una función y dos índices: no cambia ningún dato.

-- Los dígitos de un número de receta, una matrícula o un documento, sin ceros a la izquierda (NULL si no tiene ninguno):
-- «RX-0055», «N° 55» y «55» son el mismo número, lo haya escrito como lo haya escrito cada cajero.
CREATE FUNCTION pos.digitos(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
    SELECT nullif(ltrim(regexp_replace(t, '[^0-9]', '', 'g'), '0'), '')
$$;

-- La fecha distingue las recetas sin número («S/N»).
CREATE INDEX recetas_digitos_idx ON pos.recetas (pos.digitos(numero), fecha_emision);
CREATE INDEX venta_items_receta_idx ON pos.venta_items (receta_id) WHERE receta_id IS NOT NULL;
