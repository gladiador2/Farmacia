-- Datos de demostración del POS (T27). Los aplica scripts/pos-semilla-demo.mjs, solo si pos.articulos está vacío.
-- Aditivo: solo inserta. El usuario responsable de las aperturas llega en el ajuste local pos.semilla_usuario. El stock queda en la
-- sucursal 1, la que existe siempre (0012).
DO $$
DECLARE
    v_usuario  integer := current_setting('pos.semilla_usuario')::integer;
    v_art      integer;
    v_base     integer;
    v_lote     integer;
    v_hoy      date := pos.hoy();

    -- Crea un artículo con sus presentaciones ('nombre|factor|precio|codigo|barras;...') y principios ('nombre|conc;...').
    -- Devuelve el id (función auxiliar inline vía bloques repetidos para mantener el archivo autocontenido).
BEGIN
    IF EXISTS (SELECT 1 FROM pos.articulos) THEN
        RAISE EXCEPTION 'pos.articulos no está vacío: la semilla de demostración no se aplica';
    END IF;

    INSERT INTO pos.principios_activos (nombre) VALUES ('Paracetamol'), ('Ibuprofeno'), ('Amoxicilina'), ('Clonazepam'), ('Insulina humana')
    ON CONFLICT (nombre_normalizado) DO NOTHING;

    -- ---------- Paracetamol 500 mg: caja x20, blíster x10, unidad; lotes vencido, ≤30, ≤60, ≤90 y lejano ----------
    INSERT INTO pos.articulos (sku, nombre_comercial, categoria, rubro, laboratorio, unidad_base, controla_lote, stock_minimo, color, icono)
    VALUES ('PARA-500', 'Paracetamol 500 mg', 'Analgésicos', 'farmacia', 'Laboratorio Demo', 'comprimido', true, 40, 'mint', '◈')
    RETURNING id INTO v_art;
    INSERT INTO pos.articulo_principios (articulo_id, principio_id, concentracion)
    SELECT v_art, id, '500 mg' FROM pos.principios_activos WHERE nombre_normalizado = 'paracetamol';
    INSERT INTO pos.presentaciones (articulo_id, nombre, factor, precio, codigo_item, es_base, orden) VALUES
        (v_art, 'Caja x 20', 20, 18000, 'PARA-500-CJ20', false, 1),
        (v_art, 'Blíster x 10', 10, 9500, 'PARA-500-BL10', false, 2),
        (v_art, 'Comprimido', 1, 1000, 'PARA-500-UN', true, 3);
    INSERT INTO pos.codigos_barra (codigo, presentacion_id)
    SELECT '7840001000017', id FROM pos.presentaciones WHERE codigo_item = 'PARA-500-CJ20';
    INSERT INTO pos.codigos_barra (codigo, presentacion_id)
    SELECT '7840001000024', id FROM pos.presentaciones WHERE codigo_item = 'PARA-500-BL10';
    INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, costo_unitario, recibido_en) VALUES (1, v_art, 'PA-VENC', v_hoy - 10, 450, now() - interval '400 days') RETURNING id INTO v_lote;
    PERFORM pos.registrar_movimiento('apertura', v_lote, 20, v_usuario);
    INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, costo_unitario, recibido_en) VALUES (1, v_art, 'PA-30', v_hoy + 20, 450, now() - interval '300 days') RETURNING id INTO v_lote;
    PERFORM pos.registrar_movimiento('apertura', v_lote, 15, v_usuario);
    INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, costo_unitario, recibido_en) VALUES (1, v_art, 'PA-60', v_hoy + 50, 450, now() - interval '200 days') RETURNING id INTO v_lote;
    PERFORM pos.registrar_movimiento('apertura', v_lote, 40, v_usuario);
    INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, costo_unitario, recibido_en) VALUES (1, v_art, 'PA-90', v_hoy + 80, 450, now() - interval '100 days') RETURNING id INTO v_lote;
    PERFORM pos.registrar_movimiento('apertura', v_lote, 60, v_usuario);
    INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, costo_unitario, recibido_en) VALUES (1, v_art, 'PA-2029', make_date(extract(year FROM v_hoy)::int + 3, 12, 31), 450, now() - interval '10 days') RETURNING id INTO v_lote;
    PERFORM pos.registrar_movimiento('apertura', v_lote, 200, v_usuario);

    -- ---------- Ibuprofeno 400 mg (IVA 10 %); un lote en cuarentena; precio de lista (caja) con descuento predeterminado ----------
    INSERT INTO pos.articulos (sku, nombre_comercial, categoria, rubro, laboratorio, unidad_base, controla_lote, stock_minimo, color, icono)
    VALUES ('IBU-400', 'Ibuprofeno 400 mg', 'Antiinflamatorios', 'farmacia', 'Laboratorio Demo', 'comprimido', true, 20, 'blue', '◆')
    RETURNING id INTO v_art;
    INSERT INTO pos.articulo_principios (articulo_id, principio_id, concentracion)
    SELECT v_art, id, '400 mg' FROM pos.principios_activos WHERE nombre_normalizado = 'ibuprofeno';
    INSERT INTO pos.presentaciones (articulo_id, nombre, factor, precio, precio_lista, codigo_item, es_base, orden) VALUES
        (v_art, 'Caja x 10', 10, 12000, 14000, 'IBU-400-CJ10', false, 1),
        (v_art, 'Comprimido', 1, 1300, 1500, 'IBU-400-UN', true, 2);
    INSERT INTO pos.codigos_barra (codigo, presentacion_id)
    SELECT '7840001000031', id FROM pos.presentaciones WHERE codigo_item = 'IBU-400-CJ10';
    INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, costo_unitario) VALUES (1, v_art, 'IB-2028', make_date(extract(year FROM v_hoy)::int + 2, 6, 30), 600) RETURNING id INTO v_lote;
    PERFORM pos.registrar_movimiento('apertura', v_lote, 120, v_usuario);
    INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, costo_unitario) VALUES (1, v_art, 'IB-CUAR', make_date(extract(year FROM v_hoy)::int + 1, 12, 31), 600) RETURNING id INTO v_lote;
    PERFORM pos.registrar_movimiento('apertura', v_lote, 30, v_usuario);
    UPDATE pos.lotes SET estado = 'cuarentena', motivo_estado = 'Envases con humedad: en revisión del regente' WHERE id = v_lote;

    -- ---------- Amoxicilina 500 mg (receta archivada) ----------
    INSERT INTO pos.articulos (sku, nombre_comercial, categoria, rubro, laboratorio, unidad_base, controla_lote, condicion_venta, max_unidades_por_receta, stock_minimo, color, icono)
    VALUES ('AMOX-500', 'Amoxicilina 500 mg', 'Antibióticos', 'farmacia', 'Laboratorio Demo', 'cápsula', true, 'receta_archivada', 42, 10, 'amber', '●')
    RETURNING id INTO v_art;
    INSERT INTO pos.articulo_principios (articulo_id, principio_id, concentracion)
    SELECT v_art, id, '500 mg' FROM pos.principios_activos WHERE nombre_normalizado = 'amoxicilina';
    INSERT INTO pos.presentaciones (articulo_id, nombre, factor, precio, codigo_item, es_base, orden) VALUES
        (v_art, 'Caja x 21', 21, 35000, 'AMOX-500-CJ21', false, 1),
        (v_art, 'Cápsula', 1, 1800, 'AMOX-500-UN', true, 2);
    INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, costo_unitario) VALUES (1, v_art, 'AM-2027', make_date(extract(year FROM v_hoy)::int + 1, 9, 30), 900) RETURNING id INTO v_lote;
    PERFORM pos.registrar_movimiento('apertura', v_lote, 84, v_usuario);

    -- ---------- Clonazepam 2 mg (controlado psicotrópico: escribe el libro) ----------
    INSERT INTO pos.articulos (sku, nombre_comercial, categoria, rubro, laboratorio, unidad_base, controla_lote, condicion_venta, es_controlado, lista_control, max_unidades_por_receta, stock_minimo, color, icono)
    VALUES ('CLON-2', 'Clonazepam 2 mg', 'Psicotrópicos', 'farmacia', 'Laboratorio Demo', 'comprimido', true, 'controlado_psicotropico', true, 'Lista IV', 60, 10, 'violet', '◉')
    RETURNING id INTO v_art;
    INSERT INTO pos.articulo_principios (articulo_id, principio_id, concentracion)
    SELECT v_art, id, '2 mg' FROM pos.principios_activos WHERE nombre_normalizado = 'clonazepam';
    INSERT INTO pos.presentaciones (articulo_id, nombre, factor, precio, codigo_item, es_base, orden) VALUES
        (v_art, 'Caja x 30', 30, 45000, 'CLON-2-CJ30', false, 1),
        (v_art, 'Comprimido', 1, 1600, 'CLON-2-UN', true, 2);
    INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, costo_unitario) VALUES (1, v_art, 'CZ-2028', make_date(extract(year FROM v_hoy)::int + 2, 3, 31), 1100) RETURNING id INTO v_lote;
    PERFORM pos.registrar_movimiento('apertura', v_lote, 90, v_usuario);

    -- ---------- Insulina (cadena de frío, IVA 5 %) ----------
    INSERT INTO pos.articulos (sku, nombre_comercial, categoria, rubro, laboratorio, unidad_base, controla_lote, condicion_venta, requiere_cadena_frio, temperatura_min, temperatura_max, iva_tasa, stock_minimo, color, icono)
    VALUES ('INSU-100', 'Insulina humana NPH 100 UI/ml', 'Antidiabéticos', 'farmacia', 'Laboratorio Demo', 'frasco', true, 'bajo_receta', true, 2, 8, 5, 5, 'cyan', '❄')
    RETURNING id INTO v_art;
    INSERT INTO pos.articulo_principios (articulo_id, principio_id, concentracion)
    SELECT v_art, id, '100 UI/ml' FROM pos.principios_activos WHERE nombre_normalizado = 'insulina humana';
    INSERT INTO pos.presentaciones (articulo_id, nombre, factor, precio, codigo_item, es_base, orden) VALUES
        (v_art, 'Frasco 10 ml', 1, 95000, 'INSU-100-FR', true, 1);
    INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, costo_unitario) VALUES (1, v_art, 'IN-2027', make_date(extract(year FROM v_hoy)::int + 1, 4, 30), 70000) RETURNING id INTO v_lote;
    PERFORM pos.registrar_movimiento('apertura', v_lote, 12, v_usuario);

    -- ---------- Un artículo general sin control de lote (lote genérico) ----------
    INSERT INTO pos.articulos (sku, nombre_comercial, categoria, rubro, unidad_base, controla_lote, stock_minimo, color, icono)
    VALUES ('ALCO-250', 'Alcohol 70 % 250 ml', 'Higiene', 'general', 'unidad', false, 5, 'pink', '▲')
    RETURNING id INTO v_art;
    INSERT INTO pos.presentaciones (articulo_id, nombre, factor, precio, codigo_item, es_base, orden) VALUES
        (v_art, 'Frasco 250 ml', 1, 8500, 'ALCO-250-UN', true, 1);
    INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, es_generico) VALUES (1, v_art, 'S/L', NULL, true) RETURNING id INTO v_lote;
    PERFORM pos.registrar_movimiento('apertura', v_lote, 3, v_usuario);
END;
$$;
