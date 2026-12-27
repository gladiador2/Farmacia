-- =====================================================================================
-- 0002 · CSC por timbrado
--
-- En producción cada timbrado tiene su propio Código de Seguridad del Contribuyente.
-- El CSC (id de 4 dígitos + valor cifrado con CLAVE_CIFRADO, contexto «csc.timbrado.<id>»)
-- se guarda en el propio timbrado. La tabla csc (uno por ambiente) se conserva como valor
-- por defecto del ambiente: en prod se usa si el timbrado no tiene CSC propio; en test, si
-- existe una fila, reemplaza al CSC genérico de pruebas (id 0001).
-- =====================================================================================

ALTER TABLE timbrados
    ADD COLUMN id_csc       text,
    ADD COLUMN csc_cifrado  text,
    ADD CONSTRAINT timbrados_csc_completo CHECK ((id_csc IS NULL) = (csc_cifrado IS NULL)),
    ADD CONSTRAINT timbrados_csc_id_formato CHECK (id_csc IS NULL OR id_csc ~ '^[0-9]{4}$'),
    ADD CONSTRAINT timbrados_csc_cifrado_formato CHECK (csc_cifrado IS NULL OR csc_cifrado ~ '^v1\.');
