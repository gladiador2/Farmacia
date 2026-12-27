-- 0001 · Base del esquema pos: funciones comunes, ajustes y bitácora.
CREATE FUNCTION pos.solo_agregar() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'La tabla %.% no admite %', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE FUNCTION pos.fijar_actualizado_en() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    NEW.actualizado_en := now();
    RETURN NEW;
END;
$$;

-- Minúsculas sin tildes. Primero quita las tildes (mayúsculas y minúsculas: 48 caracteres de cada lado) y después pasa
-- a minúsculas. Así no depende de la colación de la base: con colación "C", lower() solo cambia letras ASCII.
-- La misma regla en JS: lib/catalogo/busqueda.ts normalizar().
CREATE FUNCTION pos.normalizar(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
    SELECT lower(translate(coalesce(t, ''),
        'áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ',
        'aaaaaeeeeiiiiooooouuuuncAAAAAEEEEIIIIOOOOOUUUUNC'))
$$;

-- «Hoy» en Paraguay: los vencimientos se comparan con esta fecha.
CREATE FUNCTION pos.hoy() RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
    SELECT (now() AT TIME ZONE 'America/Asuncion')::date
$$;

-- Solo los valores cambiados; los por defecto viven en lib/pos/ajustes.ts.
CREATE TABLE pos.ajustes (
    clave            text PRIMARY KEY,
    valor            jsonb NOT NULL,
    actualizado_por  integer REFERENCES sifen.usuarios (id) ON DELETE SET NULL,
    actualizado_en   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ajustes_clave_formato CHECK (clave ~ '^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$')
);
CREATE TRIGGER ajustes_actualizado_en BEFORE UPDATE ON pos.ajustes
    FOR EACH ROW EXECUTE FUNCTION pos.fijar_actualizado_en();

CREATE TABLE pos.bitacora (
    id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    accion      text NOT NULL,                 -- 'sesion.iniciar', 'venta.anular', 'lote.cambiar_estado', ...
    exito       boolean NOT NULL DEFAULT true,
    usuario_id  integer REFERENCES sifen.usuarios (id),
    entidad     text,
    entidad_id  text,
    detalle     jsonb,                         -- nunca claves, tokens ni datos de pacientes
    ip          text,
    creado_en   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT bitacora_accion_formato CHECK (accion ~ '^[a-z_]+(\.[a-z_]+)+$')
);
CREATE INDEX bitacora_creado_en_idx ON pos.bitacora (creado_en DESC);
CREATE INDEX bitacora_usuario_idx ON pos.bitacora (usuario_id, creado_en DESC) WHERE usuario_id IS NOT NULL;
CREATE TRIGGER bitacora_solo_agregar BEFORE UPDATE OR DELETE ON pos.bitacora
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();
CREATE TRIGGER bitacora_sin_vaciar BEFORE TRUNCATE ON pos.bitacora
    FOR EACH STATEMENT EXECUTE FUNCTION pos.solo_agregar();
