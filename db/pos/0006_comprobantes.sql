-- 0006 · Plantillas de ticket versionadas (inmutables) e historial de logos (para reimprimir igual).
CREATE TABLE pos.plantillas_comprobante (
    id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tipo        text NOT NULL,
    version     integer NOT NULL,
    config      jsonb NOT NULL,               -- ConfigTicket (8.2)
    vigente     boolean NOT NULL DEFAULT true,
    creada_por  integer REFERENCES sifen.usuarios (id),
    creada_en   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT plantillas_tipo_valido CHECK (tipo IN ('ticket')),
    CONSTRAINT plantillas_version_unica UNIQUE (tipo, version),
    CONSTRAINT plantillas_version_positiva CHECK (version > 0)
);
CREATE UNIQUE INDEX plantillas_una_vigente ON pos.plantillas_comprobante (tipo) WHERE vigente;

CREATE FUNCTION pos.plantillas_inmutables() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Una versión de plantilla no se borra: las ventas la referencian'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.config IS DISTINCT FROM OLD.config OR NEW.tipo <> OLD.tipo OR NEW.version <> OLD.version
       OR (NOT OLD.vigente AND NEW.vigente) THEN
        RAISE EXCEPTION 'Una versión de plantilla no se modifica: se guarda una versión nueva'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER plantillas_inmutables BEFORE UPDATE OR DELETE ON pos.plantillas_comprobante
    FOR EACH ROW EXECUTE FUNCTION pos.plantillas_inmutables();

INSERT INTO pos.plantillas_comprobante (tipo, version, config) VALUES ('ticket', 1, '{
    "anchoPapel": 80, "encabezado": [], "mensajeFinal": [],
    "mostrarLogo": true, "mostrarCajero": true, "mostrarCliente": true, "mostrarFechaHora": true,
    "mostrarCantidadArticulos": true, "mostrarLoteVencimiento": true, "mostrarPrincipioActivo": false,
    "mostrarCondicionVenta": true, "mostrarAvisoCadenaFrio": true, "leyendaControlados": null, "copias": 1
}'::jsonb);

CREATE TABLE pos.logos_historial (
    sha256        char(64) PRIMARY KEY,
    tipo_mime     text NOT NULL,
    contenido     bytea NOT NULL,
    archivado_en  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT logos_sha256_formato CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT logos_tipo_valido CHECK (tipo_mime IN ('image/png', 'image/jpeg')),
    CONSTRAINT logos_tamano CHECK (octet_length(contenido) BETWEEN 1 AND 512000)
);
CREATE TRIGGER logos_solo_agregar BEFORE UPDATE OR DELETE ON pos.logos_historial
    FOR EACH ROW EXECUTE FUNCTION pos.solo_agregar();
