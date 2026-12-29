-- Reintentos sin duplicar en compras y devoluciones, con la misma clave que ya usan las ventas (ventas.idempotencia).
-- La pantalla genera una clave por operación. Si se corta la respuesta y se vuelve a mandar el mismo pedido, el servidor
-- reconoce la clave y devuelve lo que ya registró en lugar de sumar el stock o emitir la nota de crédito otra vez.
-- hash_pedido es el sha256 del pedido: la misma clave con otros datos no es un reintento y se rechaza.
-- Solo agrega columnas, restricciones y un índice: las filas existentes quedan con la clave en NULL.

ALTER TABLE pos.ingresos ADD COLUMN idempotencia uuid;
ALTER TABLE pos.ingresos ADD COLUMN hash_pedido char(64);
ALTER TABLE pos.ingresos ADD CONSTRAINT ingresos_idempotencia_unica UNIQUE (idempotencia);
ALTER TABLE pos.ingresos ADD CONSTRAINT ingresos_idempotencia_con_hash CHECK ((idempotencia IS NULL) = (hash_pedido IS NULL));

ALTER TABLE pos.devoluciones ADD COLUMN idempotencia uuid;
ALTER TABLE pos.devoluciones ADD COLUMN hash_pedido char(64);
ALTER TABLE pos.devoluciones ADD CONSTRAINT devoluciones_idempotencia_con_hash CHECK ((idempotencia IS NULL) = (hash_pedido IS NULL));
-- Una devolución fallida libera sus unidades y también su clave: se puede volver a intentar desde el mismo formulario.
CREATE UNIQUE INDEX devoluciones_idempotencia_unica ON pos.devoluciones (idempotencia) WHERE estado <> 'fallida';
