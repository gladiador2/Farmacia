-- 0003 · Catálogo de permisos y roles de fábrica. El catálogo en código (lib/auth/catalogo-permisos.ts) debe ser
-- idéntico: lo controla la prueba I-MIG-02. Permisos nuevos → migración nueva + constante.
INSERT INTO pos.permisos (codigo, modulo, descripcion) VALUES
    ('ventas.crear', 'ventas', 'Cobrar ventas (emite el comprobante)'),
    ('ventas.ver', 'ventas', 'Ver ventas y reimprimir ticket y KuDE'),
    ('ventas.anular', 'ventas', 'Anular ventas (cancela la factura electrónica)'),
    ('ventas.descuento', 'ventas', 'Aplicar descuentos hasta el máximo de los ajustes'),
    ('ventas.cambiar_lote', 'ventas', 'Vender un lote distinto del sugerido por FEFO'),
    ('devoluciones.crear', 'ventas', 'Registrar devoluciones con nota de crédito'),
    ('articulos.ver', 'catalogo', 'Ver catálogo, stock, lotes y alertas'),
    ('articulos.editar', 'catalogo', 'Crear y editar artículos, presentaciones, precios y códigos de barra'),
    ('stock.recibir', 'inventario', 'Ingresar mercadería (lotes)'),
    ('stock.ajustar', 'inventario', 'Ajustes de inventario y bajas'),
    ('lotes.cambiar_estado', 'inventario', 'Poner o quitar cuarentena, bloquear o retirar lotes'),
    ('farmacia.controlados.dispensar', 'farmacia', 'Dispensar medicamentos controlados o autorizar su dispensa'),
    ('farmacia.controlados.auditar', 'farmacia', 'Ver y exportar el libro de controlados y las recetas; verificar su integridad'),
    ('farmacia.controlados.ajustar', 'farmacia', 'Ajustes y bajas de stock de medicamentos controlados'),
    ('comprobantes.configurar', 'comprobantes', 'Personalizar el ticket, el logo y el formato del KuDE'),
    ('facturacion_electronica.ver', 'facturacion_electronica', 'Ver documentos electrónicos y la configuración (sin secretos)'),
    ('facturacion_electronica.emitir', 'facturacion_electronica', 'Emitir documentos a mano por la API SIFEN (fuera de la venta)'),
    ('facturacion_electronica.anular', 'facturacion_electronica', 'Cancelar, inutilizar, corregir y reenviar documentos'),
    ('facturacion_electronica.configurar', 'facturacion_electronica', 'Emisor, establecimientos, timbrados, numeración, certificado, CSC y ambiente'),
    ('facturacion_electronica.sistema', 'facturacion_electronica', 'Ver salud, registros y llamadas a SIFEN'),
    ('usuarios.administrar', 'seguridad', 'Usuarios, roles y permisos'),
    ('auditoria.ver', 'seguridad', 'Ver la bitácora'),
    ('ajustes.editar', 'sistema', 'Ajustes del POS: alertas, recetas, sesión y facturación en la venta');

INSERT INTO pos.roles (codigo, nombre, descripcion, es_sistema) VALUES
    ('administrador', 'Administrador', 'Todos los permisos, también los que se agreguen', true),
    ('regente', 'Farmacéutico regente', 'Dispensa y audita controlados; maneja lotes y stock', true),
    ('cajero', 'Cajero', 'Cobra ventas', true),
    ('auxiliar', 'Auxiliar de farmacia', 'Recibe mercadería y consulta', true),
    ('auditor', 'Auditor', 'Solo lectura: ventas, libro de controlados y bitácora', true);

-- El administrador no lleva filas: lib/auth le da siempre todo el catálogo.
INSERT INTO pos.rol_permisos (rol_id, permiso)
SELECT r.id, x.permiso
FROM pos.roles r
JOIN (VALUES
    ('regente', 'ventas.crear'), ('regente', 'ventas.ver'), ('regente', 'ventas.anular'),
    ('regente', 'ventas.descuento'), ('regente', 'ventas.cambiar_lote'), ('regente', 'devoluciones.crear'),
    ('regente', 'articulos.ver'), ('regente', 'articulos.editar'), ('regente', 'stock.recibir'),
    ('regente', 'stock.ajustar'), ('regente', 'lotes.cambiar_estado'),
    ('regente', 'farmacia.controlados.dispensar'), ('regente', 'farmacia.controlados.auditar'),
    ('regente', 'farmacia.controlados.ajustar'), ('regente', 'facturacion_electronica.ver'),
    ('cajero', 'ventas.crear'), ('cajero', 'ventas.ver'), ('cajero', 'articulos.ver'),
    ('cajero', 'facturacion_electronica.ver'),
    ('auxiliar', 'articulos.ver'), ('auxiliar', 'stock.recibir'), ('auxiliar', 'ventas.ver'),
    ('auditor', 'ventas.ver'), ('auditor', 'articulos.ver'), ('auditor', 'farmacia.controlados.auditar'),
    ('auditor', 'facturacion_electronica.ver'), ('auditor', 'auditoria.ver')
) AS x (rol, permiso) ON x.rol = r.codigo;
