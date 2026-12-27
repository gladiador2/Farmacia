-- Precio de lista (el sugerido por el laboratorio, impreso en la caja) y descuento predeterminado.
-- La presentación guarda los dos precios: `precio` es lo que se cobra y `precio_lista`, si existe, el de la caja.
-- En la venta la línea lleva precio_unitario = precio_lista y la diferencia como descuento: así la factura, el ticket y
-- la nota de crédito muestran el descuento aplicado. `descuento_lista` separa esa parte del descuento manual (permiso
-- ventas.descuento, con tope), que se suma aparte en `descuento`.
-- Solo agrega columnas y restricciones: no cambia filas existentes.

ALTER TABLE pos.presentaciones ADD COLUMN precio_lista integer;   -- Gs., IVA incluido · NULL = sin descuento predeterminado
ALTER TABLE pos.presentaciones ADD CONSTRAINT presentaciones_precio_lista CHECK (precio_lista IS NULL OR precio_lista > precio);

ALTER TABLE pos.venta_items ADD COLUMN descuento_lista integer NOT NULL DEFAULT 0;   -- por unidad, incluido en `descuento`
ALTER TABLE pos.venta_items ADD CONSTRAINT venta_items_descuento_lista CHECK (descuento_lista BETWEEN 0 AND descuento);
