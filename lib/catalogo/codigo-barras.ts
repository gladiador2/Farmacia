// Una sola regla para guardar un código de barras, buscarlo y escanearlo: si la búsqueda aceptara menos que el alta,
// habría productos que el lector no encuentra. Es la misma del CHECK codigos_barra_formato (db/pos/0004_catalogo.sql).
export const CODIGO_BARRAS = /^[0-9A-Za-z-]{4,32}$/
