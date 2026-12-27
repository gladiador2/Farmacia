// NUEVO en farmacia: pruebas del semáforo de SIFEN (sección «Estado de SIFEN»). Puras, sin red: inyectan `pedir`,
// `ahora` y `cacheMs`, que `crearConsultaSemaforo` expone justamente para esto. No tocan la base ni a la DNIT.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ErrorApi } from '../domain/errores.ts';
import { URL_SEMAFORO_PAGINA, crearConsultaSemaforo, normalizarSemaforo, separarAmbiente } from './semaforo.ts';

const esNoDisponible = (e: unknown): boolean => e instanceof ErrorApi && e.codigo === 'SIFEN_NO_DISPONIBLE';

/** Una respuesta como la que publica la DNIT (claves de más permitidas; se exige solo lo que se usa). */
function respuestaDnit(): unknown {
  return {
    mensaje: '24/12/2026 18:03:53',
    claveDeMas: 'se ignora',
    data: [
      { nombreServicio: 'Sincrónico - Producción', estado: 'VERDE', esLote: 'N', tiempoPromedio: 4629 },
      { nombreServicio: 'Asicrónico - Producción', estado: 'verde', esLote: 'S', tiempoPromedio: 2 },
      { nombreServicio: 'Sincrónico - Test', estado: 'ROJO', esLote: 'N', tiempoPromedio: 0 },
      { nombreServicio: 'Consulta RUC', estado: 'AMARILLO', esLote: null, tiempoPromedio: null },
      { nombreServicio: 'Raro', estado: 'LILA', esLote: 'N', tiempoPromedio: -5 },
    ],
  };
}

function respuestaOk(cuerpo: unknown): typeof fetch {
  return (async () => new Response(JSON.stringify(cuerpo), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
}

test('separarAmbiente parte «Servicio - Ambiente» y deja null si no dice ambiente', () => {
  assert.deepEqual(separarAmbiente('Sincrónico - Producción'), { servicio: 'Sincrónico', ambiente: 'prod' });
  assert.deepEqual(separarAmbiente('Consulta CDC - Test'), { servicio: 'Consulta CDC', ambiente: 'test' });
  assert.deepEqual(separarAmbiente('  Eventos  -  Produccion '), { servicio: 'Eventos', ambiente: 'prod' }); // sin tilde
  assert.deepEqual(separarAmbiente('Sincrónico - TEST'), { servicio: 'Sincrónico', ambiente: 'test' }); // sin distinguir mayúsculas
  assert.deepEqual(separarAmbiente('Servicio suelto'), { servicio: 'Servicio suelto', ambiente: null });
});

test('normalizarSemaforo mapea la respuesta de la DNIT al contrato', () => {
  const cuando = new Date('2026-12-24T21:03:55.163Z');
  const r = normalizarSemaforo(respuestaDnit(), cuando);

  assert.equal(r.fuente, URL_SEMAFORO_PAGINA);
  assert.equal(r.actualizadoSifen, '24/12/2026 18:03:53');
  assert.equal(r.consultadoEn, cuando.toISOString());
  assert.equal(r.servicios.length, 5);

  assert.deepEqual(r.servicios[0], { nombre: 'Sincrónico - Producción', servicio: 'Sincrónico', ambiente: 'prod', estado: 'verde', esLote: false, tiempoPromedioMs: 4629 });
  assert.equal(r.servicios[1]?.estado, 'verde'); // «verde» en minúscula también mapea
  assert.equal(r.servicios[1]?.esLote, true); // «S» → lote
  assert.deepEqual(r.servicios[2], { nombre: 'Sincrónico - Test', servicio: 'Sincrónico', ambiente: 'test', estado: 'rojo', esLote: false, tiempoPromedioMs: 0 }); // 0 ms se conserva (>= 0)
  assert.deepEqual(r.servicios[3], { nombre: 'Consulta RUC', servicio: 'Consulta RUC', ambiente: null, estado: 'amarillo', esLote: false, tiempoPromedioMs: null });
  assert.equal(r.servicios[4]?.estado, 'desconocido'); // estado no reconocido
  assert.equal(r.servicios[4]?.tiempoPromedioMs, null); // tiempo negativo → null
});

test('normalizarSemaforo: lista vacía y mensaje en blanco → actualizadoSifen null', () => {
  const r = normalizarSemaforo({ data: [], mensaje: '   ' }, new Date('2026-12-24T00:00:00.000Z'));
  assert.deepEqual(r.servicios, []);
  assert.equal(r.actualizadoSifen, null);
});

test('normalizarSemaforo lanza SIFEN_NO_DISPONIBLE si la forma no es la esperada', () => {
  const cuando = new Date();
  assert.throws(() => normalizarSemaforo({}, cuando), esNoDisponible); // sin «data»
  assert.throws(() => normalizarSemaforo({ data: 'nope' }, cuando), esNoDisponible); // «data» no es arreglo
  assert.throws(() => normalizarSemaforo({ data: [{ estado: 'VERDE' }] }, cuando), esNoDisponible); // ítem sin nombreServicio
  assert.throws(() => normalizarSemaforo(null, cuando), esNoDisponible);
});

test('crearConsultaSemaforo cachea dentro de la ventana y revalida al vencer', async () => {
  let llamadas = 0;
  let t = 1_000;
  const pedirBase = respuestaOk(respuestaDnit());
  const pedir: typeof fetch = (url, init) => { llamadas += 1; return pedirBase(url, init); };
  const consultar = crearConsultaSemaforo({ pedir, ahora: () => new Date(t), cacheMs: 30_000 });

  const a = await consultar();
  const b = await consultar(); // dentro de los 30 s → de caché
  assert.equal(llamadas, 1);
  assert.equal(a, b); // misma referencia cacheada

  t += 29_999; // sigue dentro de la ventana
  await consultar();
  assert.equal(llamadas, 1);

  t += 2; // ahora sí pasó la ventana (30 001 ms desde el guardado)
  await consultar();
  assert.equal(llamadas, 2);
});

test('crearConsultaSemaforo comparte un pedido en curso (no hace dos a la vez)', async () => {
  let llamadas = 0;
  let soltar = () => {};
  const barrera = new Promise<void>((r) => { soltar = r; });
  const pedir: typeof fetch = (async () => {
    llamadas += 1;
    await barrera;
    return new Response(JSON.stringify(respuestaDnit()), { status: 200 });
  }) as typeof fetch;
  const consultar = crearConsultaSemaforo({ pedir, ahora: () => new Date(1_000), cacheMs: 30_000 });

  const p1 = consultar();
  const p2 = consultar(); // antes de que resuelva el primero → comparte el pedido
  assert.equal(llamadas, 1);

  soltar();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(llamadas, 1);
  assert.equal(r1, r2);
});

test('crearConsultaSemaforo: error de red → SIFEN_NO_DISPONIBLE y no cachea la falla', async () => {
  let llamadas = 0;
  let falla = true;
  const pedir: typeof fetch = (async () => {
    llamadas += 1;
    if (falla) throw new Error('ECONNRESET');
    return new Response(JSON.stringify(respuestaDnit()), { status: 200 });
  }) as typeof fetch;
  const consultar = crearConsultaSemaforo({ pedir, ahora: () => new Date(1_000), cacheMs: 30_000 });

  await assert.rejects(consultar(), esNoDisponible);
  assert.equal(llamadas, 1);

  // La falla no se cacheó: el siguiente pedido se reintenta (mismo instante, dentro de la ventana de caché).
  falla = false;
  const r = await consultar();
  assert.equal(llamadas, 2);
  assert.equal(r.servicios.length, 5);
});

test('crearConsultaSemaforo: HTTP distinto de 200 → SIFEN_NO_DISPONIBLE', async () => {
  const pedir: typeof fetch = (async () => new Response('', { status: 503 })) as typeof fetch;
  const consultar = crearConsultaSemaforo({ pedir, ahora: () => new Date(1_000) });
  await assert.rejects(consultar(), esNoDisponible);
});
