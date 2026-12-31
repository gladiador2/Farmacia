// NUEVO en farmacia: prueba de punta a punta de la API /api/sifen con el simulador de SIFEN.
// No se corre sola: la lanza `pnpm sifen:prueba` (scripts/sifen-prueba.mjs), que crea una base temporal *_test con las
// migraciones de db/sifen, pone SIFEN_SIMULADO=true y una clave de cifrado de prueba, y borra la base al terminar.
// Sin SIFEN_PRUEBA_URL, los pedidos pasan por atenderPedidoSifen (lo mismo que usa app/api/sifen/[...ruta]/route.ts) en
// este proceso. Con SIFEN_PRUEBA_URL (`pnpm sifen:prueba:next`), van por HTTP a un servidor Next.js real.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { paginasDePdf, textoDePagina } from '../../pos/pruebas/textos-pdf.ts';
import { arrancarSifen } from '../arranque.ts';
import { cerrarPool, consultar } from '../db/pool.ts';
import { fechaParaguayAUtc } from '../domain/fechas.ts';
import { detenerCola } from '../nucleo/cola.ts';
import { detenerRecuperacionEventos } from '../nucleo/eventos.ts';
import { detenerConsultaLotes } from '../nucleo/lotes.ts';
import type { SesionSifen } from '../http/express.ts';
import { atenderPedidoSifen } from '../rutas/index.ts';
import { CLAVE_CERTIFICADO, RUC, crearCertificadoPrueba } from './configurar.ts';

/** Servidor Next.js a probar por HTTP (p. ej. http://127.0.0.1:3100); sin valor, la prueba corre en este proceso. */
const URL_SERVIDOR = process.env['SIFEN_PRUEBA_URL'];
const HOST = URL_SERVIDOR === undefined ? 'localhost:3000' : new URL(URL_SERVIDOR).host;

// ADAPTADO para farmacia (T13): la API exige sesión. scripts/sifen-prueba.mjs crea un administrador y un cajero de
// prueba. En este proceso se usa una sesión sintética; con SIFEN_PRUEBA_URL, un login real por /api/auth/login.
const TODOS_LOS_PERMISOS = new Set([
  'facturacion_electronica.ver', 'facturacion_electronica.emitir', 'facturacion_electronica.anular',
  'facturacion_electronica.configurar', 'facturacion_electronica.sistema', 'usuarios.administrar',
]);
type Quien = 'admin' | 'cajero' | 'nadie';
const cookies: Partial<Record<Quien, string>> = {};

function sesionSintetica(quien: Quien): SesionSifen | null {
  if (quien === 'nadie') return null;
  const usuarioId = Number(process.env[quien === 'admin' ? 'SIFEN_PRUEBA_ADMIN_ID' : 'SIFEN_PRUEBA_CAJERO_ID']);
  const permisos = quien === 'admin' ? TODOS_LOS_PERMISOS : new Set(['facturacion_electronica.ver']);
  return { usuarioId, permisos, debeCambiarClave: false, alcance: null };
}

async function entrarPorHttp(servidor: string, quien: 'admin' | 'cajero'): Promise<string> {
  const prefijo = quien === 'admin' ? 'SIFEN_PRUEBA_ADMIN' : 'SIFEN_PRUEBA_CAJERO';
  const r = await fetch(`${servidor}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ usuario: process.env[`${prefijo}_USUARIO`], clave: process.env[`${prefijo}_CLAVE`] }),
  });
  assert.equal(r.status, 200, `login de ${quien}: ${await r.clone().text()}`);
  const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  assert.match(cookie, /^farmacia_sesion=/);
  return cookie;
}

interface Respuesta {
  estado: number;
  tipo: string;
  cuerpo: Buffer;
  json: { ok: boolean; data?: unknown; error?: { codigo: string; mensaje: string } };
}

function base(): string {
  const url = process.env['DATABASE_URL'] ?? '';
  return new URL(url).pathname.slice(1);
}

async function pedir(
  metodo: 'GET' | 'POST' | 'PUT' | 'DELETE',
  ruta: string,
  cuerpo?: unknown,
  cabeceras: Record<string, string> = {},
  quien: Quien = 'admin',
): Promise<Respuesta> {
  const headers: Record<string, string> = { host: HOST, ...cabeceras };
  if (URL_SERVIDOR !== undefined && quien !== 'nadie') {
    cookies[quien] ??= await entrarPorHttp(URL_SERVIDOR, quien);
    headers['cookie'] = cookies[quien];
  }
  const texto = cuerpo === undefined ? undefined : typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo);
  if (texto !== undefined) headers['content-type'] = 'application/json';
  const r = URL_SERVIDOR === undefined
    ? await enEsteProceso(metodo, ruta, headers, texto, sesionSintetica(quien))
    : await porHttp(URL_SERVIDOR, metodo, ruta, headers, texto);
  const json = (r.tipo.includes('json') ? JSON.parse(r.cuerpo.toString('utf8')) : { ok: r.estado < 400 }) as Respuesta['json'];
  return { ...r, json };
}

type RespuestaCruda = Omit<Respuesta, 'json'>;

async function enEsteProceso(
  metodo: string, ruta: string, headers: Record<string, string>, texto: string | undefined, sesion: SesionSifen | null,
): Promise<RespuestaCruda> {
  const init: RequestInit = { method: metodo, headers };
  if (texto !== undefined) init.body = texto;
  const r = await atenderPedidoSifen(new Request(`http://${HOST}/api/sifen${ruta}`, init), sesion);
  return { estado: r.status, tipo: r.headers.get('content-type') ?? '', cuerpo: Buffer.from(await r.arrayBuffer()) };
}

/** Con node:http y no fetch: así se puede mandar cualquier cabecera Host (la prueba de hosts no locales). */
function porHttp(
  servidor: string, metodo: string, ruta: string, headers: Record<string, string>, texto: string | undefined,
): Promise<RespuestaCruda> {
  return new Promise((resolver, rechazar) => {
    const pedido = http.request(`${servidor}/api/sifen${ruta}`, { method: metodo, headers }, (res) => {
      const partes: Buffer[] = [];
      res.on('data', (p: Buffer) => partes.push(p));
      res.on('end', () => {
        resolver({ estado: res.statusCode ?? 0, tipo: String(res.headers['content-type'] ?? ''), cuerpo: Buffer.concat(partes) });
      });
      res.on('error', rechazar);
    });
    pedido.on('error', rechazar);
    pedido.end(texto);
  });
}

function datos<T>(r: Respuesta): T {
  assert.equal(r.json.ok, true, `se esperaba ok y vino ${r.estado}: ${JSON.stringify(r.json.error)}`);
  return r.json.data as T;
}

interface Documento {
  id: number;
  numero: string;
  cdc: string;
  estado: string;
  total: number;
  referencia: string | null;
}

describe('facturación electrónica (simulador)', { concurrency: false }, () => {
  before(() => {
    assert.match(base(), /_test$/, 'Solo corre sobre una base *_test: usá pnpm sifen:prueba');
    assert.equal(process.env['SIFEN_SIMULADO'], 'true', 'Solo corre con SIFEN_SIMULADO=true');
  });

  after(async () => {
    if (URL_SERVIDOR === undefined) { // con servidor, la cola corre en él y no acá
      detenerConsultaLotes();
      await detenerRecuperacionEventos();
      await detenerCola(5000);
    }
    await cerrarPool();
  });

  it('responde la salud con las migraciones al día', async () => {
    const salud = datos<{ estado: string; migracionesAlDia: boolean }>(await pedir('GET', '/salud'));
    assert.equal(salud.migracionesAlDia, true);
    assert.equal(salud.estado, 'ok');
  });

  it('rechaza pedidos de otros sitios y hosts no locales', async () => {
    const otroHost = await pedir('GET', '/salud', undefined, { host: 'farmacia.ejemplo.com' });
    assert.equal(otroHost.estado, 403);
    assert.equal(otroHost.json.error?.codigo, 'SIN_PERMISO');
    const otroOrigen = await pedir('GET', '/salud', undefined, { origin: 'http://malicioso.ejemplo.com' });
    assert.equal(otroOrigen.estado, 403);
    const otroSitio = await pedir('GET', '/salud', undefined, { 'sec-fetch-site': 'cross-site' });
    assert.equal(otroSitio.estado, 403);
    const mismoOrigen = await pedir('GET', '/salud', undefined, { origin: `http://${HOST}`, 'sec-fetch-site': 'same-origin' });
    assert.equal(mismoOrigen.estado, 200);
  });

  it('exige sesión y el permiso de cada capacidad', async () => {
    const sinSesion = await pedir('GET', '/documentos', undefined, {}, 'nadie');
    assert.equal(sinSesion.estado, 401);
    assert.equal(sinSesion.json.error?.codigo, 'NO_AUTENTICADO');
    const salud = await pedir('GET', '/salud', undefined, {}, 'nadie');
    assert.equal(salud.estado, 200);
    const cajero = await pedir('PUT', '/configuracion/emisor', { ruc: RUC }, {}, 'cajero');
    assert.equal(cajero.estado, 403);
    assert.equal(cajero.json.error?.codigo, 'SIN_PERMISO');
    const lectura = await pedir('GET', '/documentos', undefined, {}, 'cajero');
    assert.equal(lectura.estado, 200);
  });

  it('responde 404 a una ruta inexistente y 400 a un JSON roto', async () => {
    const r = await pedir('GET', '/no-existe');
    assert.equal(r.estado, 404);
    assert.equal(r.json.error?.codigo, 'NO_ENCONTRADO');
    const roto = await pedir('POST', '/documentos', '{"referencia":');
    assert.equal(roto.estado, 400);
    assert.equal(roto.json.error?.codigo, 'VALIDACION');
  });

  it('lista catálogos de SIFEN', async () => {
    const ciudades = datos<Array<{ codigo: number | string; descripcion: string }>>(
      await pedir('GET', '/catalogos/ciudades?q=asuncion'),
    );
    assert.ok(ciudades.some((c) => Number(c.codigo) === 1));
  });

  it('configura emisor, establecimiento, punto, timbrado, numeraciones y certificado', async () => {
    datos(await pedir('PUT', '/configuracion/emisor', {
      ruc: RUC,
      razonSocial: 'EMPRESA DE PRUEBA S.A.',
      nombreFantasia: 'FARMACIA DE PRUEBA',
      tipoContribuyente: 2,
      tipoRegimen: null,
      actividades: [{ codigo: '47721', descripcion: 'Comercio al por menor de productos farmacéuticos' }],
    }));
    datos(await pedir('POST', '/configuracion/establecimientos', {
      codigo: '001',
      denominacion: 'Casa central',
      direccion: 'Avda. de Prueba',
      numeroCasa: 123,
      ciudad: 1,
      telefono: '0981000000',
      email: 'ventas@prueba.com.py',
    }));
    datos(await pedir('POST', '/configuracion/establecimientos/001/puntos', { codigo: '001', descripcion: 'Caja 1' }));
    // Cada cambio de configuración responde con la configuración completa (ConfiguracionCompleta).
    const conTimbrado = datos<{ timbrados: Array<{ id: number; numero: string }> }>(await pedir('POST', '/configuracion/timbrados', {
      numero: '80069563',
      fechaInicio: '2026-01-01',
      fechaFin: null,
      ambiente: 'test',
      observacion: null,
    }));
    const timbrado = conTimbrado.timbrados.find((t) => t.numero === '80069563');
    assert.ok(timbrado !== undefined, 'no aparece el timbrado creado');
    for (const tipoDocumento of [1, 5]) {
      datos(await pedir('POST', '/configuracion/numeraciones', {
        timbradoId: timbrado.id, tipoDocumento, establecimiento: '001', punto: '001',
      }));
    }
    datos(await pedir('POST', '/configuracion/certificados', {
      nombreArchivo: 'prueba.p12',
      archivoBase64: crearCertificadoPrueba().toString('base64'),
      clave: CLAVE_CERTIFICADO,
      activar: true,
    }));
    const config = datos<Record<string, unknown>>(await pedir('GET', '/configuracion'));
    assert.ok(config !== null && typeof config === 'object');
  });

  it('arranca la cola de envío', async () => {
    if (URL_SERVIDOR === undefined) {
      assert.equal(await arrancarSifen(), true);
      return;
    }
    // En el servidor la arranca instrumentation.ts al iniciar.
    const limite = Date.now() + 30_000;
    let trabajadores = 0;
    while (trabajadores === 0 && Date.now() < limite) {
      const salud = datos<{ cola: { trabajadores: number } }>(await pedir('GET', '/sistema/salud'));
      trabajadores = salud.cola.trabajadores;
      if (trabajadores === 0) await new Promise((r) => setTimeout(r, 500));
    }
    assert.ok(trabajadores > 0, 'instrumentation.ts no arrancó la cola');
  });

  let factura: Documento;

  it('emite una factura y SIFEN (simulado) la aprueba', async (t) => {
    const inicio = Date.now();
    const r = await pedir('POST', '/documentos?esperarSegundos=30', {
      referencia: 'VENTA-1',
      items: [{ codigo: 'PARA-500', descripcion: 'Paracetamol 500 mg x 10', cantidad: 2, precioUnitario: 15000, iva: 10 }],
    });
    assert.equal(r.estado, 201, JSON.stringify(r.json));
    factura = datos<{ documento: Documento; yaExistia: boolean }>(r).documento;
    assert.equal(factura.estado, 'aprobado');
    assert.equal(factura.numero, '001-001-0000001');
    assert.equal(factura.total, 30000);
    assert.match(factura.cdc, /^\d{44}$/);
    // La cola espera trabajo 5 s; si la ruta no la despertara (otra copia del módulo), tardaría eso.
    t.diagnostic(`aprobada en ${Date.now() - inicio} ms`);
  });

  it('no duplica una venta reenviada con la misma referencia', async () => {
    const r = await pedir('POST', '/documentos', {
      referencia: 'VENTA-1',
      items: [{ codigo: 'PARA-500', descripcion: 'Paracetamol 500 mg x 10', cantidad: 2, precioUnitario: 15000, iva: 10 }],
    });
    assert.equal(r.estado, 200);
    const d = datos<{ documento: Documento; yaExistia: boolean }>(r);
    assert.equal(d.yaExistia, true);
    assert.equal(d.documento.id, factura.id);
  });

  it('genera el KuDE en A4 y ticket, y entrega el XML firmado', async () => {
    for (const formato of ['A4', 'Ticket']) {
      const kude = await pedir('GET', `/documentos/${factura.id}/kude?formato=${formato}`);
      assert.equal(kude.estado, 200, kude.cuerpo.toString('utf8').slice(0, 300));
      assert.match(kude.tipo, /application\/pdf/);
      assert.equal(kude.cuerpo.subarray(0, 5).toString('latin1'), '%PDF-');
      assert.doesNotMatch(paginasDePdf(kude.cuerpo).map(textoDePagina).join(' '), /ANULA/);
    }
    const xml = await pedir('GET', `/documentos/${factura.id}/xml`);
    assert.equal(xml.estado, 200);
    const texto = xml.cuerpo.toString('utf8');
    assert.ok(texto.includes('<rDE'), 'falta rDE');
    assert.ok(texto.includes('<Signature'), 'falta la firma');
    assert.ok(texto.includes(factura.cdc), 'falta el CDC');
  });

  it('nomina la factura innominada (evento de nominación)', async () => {
    // SIFEN no admite notas de crédito a un receptor innominado: una devolución de una venta "sin nombre" necesita
    // nominar antes la factura con los datos del cliente.
    const r = await pedir('POST', `/documentos/${factura.id}/nominar`, {
      cliente: { ruc: '80069563', nombre: 'CLIENTE DE PRUEBA S.A.' },
      motivo: 'El cliente pidió la factura a su nombre',
    });
    assert.equal(r.estado, 200, JSON.stringify(r.json));
  });

  it('emite una nota de crédito sobre la factura', async () => {
    const r = await pedir('POST', `/documentos/${factura.id}/notas-credito?esperarSegundos=30`, {
      referencia: 'DEVOLUCION-1',
      motivo: 2,
      items: [{ codigo: 'PARA-500', cantidad: 1 }],
    });
    assert.equal(r.estado, 201, JSON.stringify(r.json));
    const nota = datos<{ documento: Documento }>(r).documento;
    assert.equal(nota.estado, 'aprobado');
    assert.equal(nota.numero, '001-001-0000001');
    assert.equal(nota.total, 15000);
  });

  it('cancela una factura aprobada', async () => {
    const r = await pedir('POST', '/documentos?esperarSegundos=30', {
      referencia: 'VENTA-2',
      cliente: { ruc: '80069563', nombre: 'CLIENTE DE PRUEBA S.A.' },
      pagos: [{ tipo: 'efectivo', monto: 8500 }],
      items: [{ codigo: 'IBU-400', descripcion: 'Ibuprofeno 400 mg x 10', cantidad: 1, precioUnitario: 8500, iva: 10 }],
    });
    const venta = datos<{ documento: Documento }>(r).documento;
    assert.equal(venta.estado, 'aprobado');
    assert.equal(venta.numero, '001-001-0000002');
    const cancelada = await pedir('POST', `/documentos/${venta.id}/cancelar`, { motivo: 'Venta anulada en la prueba automática' });
    assert.equal(cancelada.estado, 200, JSON.stringify(cancelada.json));
    const despues = datos<Documento>(await pedir('GET', `/documentos/${venta.id}`));
    assert.equal(despues.estado, 'cancelado');
    // El KUDE de un documento cancelado lo dice, en los dos formatos: si no, se reimprime como si valiera.
    for (const formato of ['A4', 'Ticket']) {
      const kude = await pedir('GET', `/documentos/${venta.id}/kude?formato=${formato}`);
      assert.match(paginasDePdf(kude.cuerpo).map(textoDePagina).join(' '), /ANULADA/, formato);
    }
  });

  it('I-SIF-01: ítem con lote y vencimiento (gRasMerc), exento y gravado parcial', async () => {
    const r = await pedir('POST', '/documentos?esperarSegundos=30', {
      referencia: 'VENTA-FARMACIA-1',
      items: [
        { codigo: 'CLON-2-UN', descripcion: 'Clonazepam 2 mg', cantidad: 10, precioUnitario: 1600, iva: 10, ivaTipo: 1, lote: 'CZ-2028', vencimiento: '2028-03-31' },
        { codigo: 'EXENTO-1', descripcion: 'Producto exento', cantidad: 1, precioUnitario: 5000, iva: 0, ivaTipo: 3 },
        { codigo: 'PARCIAL-1', descripcion: 'Gravado parcial', cantidad: 1, precioUnitario: 10000, iva: 10, ivaTipo: 4, ivaBase: 30 },
      ],
    });
    assert.equal(r.estado, 201, JSON.stringify(r.json));
    const doc = datos<{ documento: Documento }>(r).documento;
    assert.equal(doc.estado, 'aprobado');
    const xml = (await pedir('GET', `/documentos/${doc.id}/xml`)).cuerpo.toString('utf8');
    // Con un gravado parcial, xmlgen redondea sobre una suma con decimales perdidos (30999,999…) y descontaba 50 de más.
    for (const total of ['<dTotOpe>31000</dTotOpe>', '<dRedon>0</dRedon>', '<dTotGralOpe>31000</dTotGralOpe>']) assert.ok(xml.includes(total), total);
    assert.ok(xml.includes('<dNumLote>CZ-2028</dNumLote>'), 'falta dNumLote');
    assert.ok(xml.includes('<dVencMerc>2028-03-31</dVencMerc>'), 'falta dVencMerc');
    assert.ok(xml.includes('<dPropIVA>30</dPropIVA>'), 'falta la proporción gravada');
    const malo = await pedir('POST', '/documentos', {
      referencia: 'VENTA-FARMACIA-MALA',
      items: [{ codigo: 'X', descripcion: 'X', cantidad: 1, precioUnitario: 1, iva: 10, ivaTipo: 4 }],
    });
    assert.equal(malo.estado, 400);
  });

  it('inutiliza los números de nota de crédito que quedaron sin usar', async () => {
    const config = datos<{ numeraciones: Array<{ id: number; tipoDocumento: number }> }>(await pedir('GET', '/configuracion'));
    const notas = config.numeraciones.find((n) => n.tipoDocumento === 5);
    assert.ok(notas !== undefined, 'no está la numeración de notas de crédito');
    datos(await pedir('PUT', `/configuracion/numeraciones/${notas.id}`, { ultimoNumero: 3 }));
    const r = await pedir('POST', '/inutilizaciones', { numeracionId: notas.id, desde: 2, hasta: 3, motivo: 'Números salteados en la prueba' });
    assert.equal(r.estado, 200, JSON.stringify(r.json));
  });

  it('I-SIF-02: todo se firma con la hora de Paraguay, aunque el servidor esté en otra zona horaria', async () => {
    // Con la zona del servidor en UTC la firma salía tres horas adelantada, y SIFEN rechaza una posterior a la recepción.
    assert.equal(new Date().getTimezoneOffset(), 0, 'Esta prueba corre en UTC: usá pnpm sifen:prueba');
    const firmados = await consultar<{ que: string; xml: string | null; en: Date }>(
      `SELECT 'documento de tipo ' || tipo_documento AS que, xml_firmado AS xml, creado_en AS en FROM documentos
       UNION ALL
       SELECT tipo, xml_firmado, creado_en FROM eventos`,
    );
    assert.deepEqual(
      [...new Set(firmados.map((f) => f.que))].sort(),
      ['cancelacion', 'documento de tipo 1', 'documento de tipo 5', 'inutilizacion', 'nominacion'],
    );
    for (const f of firmados) {
      const hora = /<dFecFirma>([^<]+)<\/dFecFirma>/.exec(f.xml ?? '')?.[1];
      assert.ok(hora !== undefined, `${f.que}: falta dFecFirma`);
      const segundos = (fechaParaguayAUtc(hora).getTime() - f.en.getTime()) / 1000;
      assert.ok(Math.abs(segundos) < 60, `${f.que}: firmado ${hora}, a ${Math.round(segundos)} segundos de la hora real`);
    }
  });

  it('muestra la numeración usada y la salud del sistema', async () => {
    const numeracion = await pedir('GET', '/numeracion?ambiente=test');
    assert.equal(numeracion.estado, 200, JSON.stringify(numeracion.json));
    const salud = datos<{ estado: string; advertencias: string[]; simulado: boolean; parches: { ok: boolean }; cola: { trabajadores: number } }>(
      await pedir('GET', '/sistema/salud'),
    );
    // Con todo en orden no hay advertencias: una que está siempre hace que nadie mire las de verdad.
    assert.deepEqual(salud.advertencias, []);
    assert.equal(salud.estado, 'ok');
    assert.equal(salud.simulado, true);
    assert.equal(salud.parches.ok, true);
    assert.ok(salud.cola.trabajadores > 0);
    const listado = datos<{ total: number }>(await pedir('GET', '/documentos'));
    assert.equal(listado.total, 4);
  });
});
