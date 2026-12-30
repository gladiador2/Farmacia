// U-IP: de qué dirección viene cada pedido (la guarda la bitácora y con ella se limitan los intentos de ingreso).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { anotarConexiones, ipDePeticion } from './ip.ts';

const VARIABLE = 'SIFEN_PROXIES_CONFIABLES';
const original = process.env[VARIABLE];
after(() => {
  if (original === undefined) delete process.env[VARIABLE];
  else process.env[VARIABLE] = original;
});

/** `cadena`: X-Forwarded-For tal como queda después de anotarConexiones (la última es la del que se conectó). */
function ip(cadena: string | null, proxies?: string): string | undefined {
  if (proxies === undefined) delete process.env[VARIABLE];
  else process.env[VARIABLE] = proxies;
  return ipDePeticion(new Request('http://localhost/', cadena === null ? {} : { headers: { 'x-forwarded-for': cadena } }));
}

test('U-IP-01: sin proxy vale quien se conectó, no lo que escribió el navegador', () => {
  assert.equal(ip('192.168.1.23'), '192.168.1.23');
  assert.equal(ip('1.2.3.4, 192.168.1.23'), '192.168.1.23');
  assert.equal(ip('1.2.3.4, 5.6.7.8, 127.0.0.1, ::ffff:192.168.1.23'), '192.168.1.23');
  // La misma PC del servidor.
  assert.equal(ip('127.0.0.1'), '127.0.0.1');
  assert.equal(ip('::1'), '::1');
  assert.equal(ip(null), undefined);
});

test('U-IP-02: con un proxy en la misma PC vale la que agregó el proxy', () => {
  assert.equal(ip('192.168.1.23, 127.0.0.1'), '192.168.1.23');
  assert.equal(ip('1.2.3.4, 192.168.1.23, ::1'), '192.168.1.23');
  assert.equal(ip('1.2.3.4, 192.168.1.23, ::ffff:127.0.0.1'), '192.168.1.23');
});

test('U-IP-03: con proxies en otra máquina, SIFEN_PROXIES_CONFIABLES dice cuántos saltear desde el final', () => {
  assert.equal(ip('1.2.3.4, 192.168.1.23, 192.168.1.5', '1'), '192.168.1.23');
  // Amplify: el proxy es CloudFront. Adentro, el pedido le llega al servidor desde un proceso de su misma máquina, que no
  // se cuenta: da lo mismo que figure o no.
  assert.equal(ip('1.2.3.4, 200.1.2.3, 64.252.0.1, 127.0.0.1', '1'), '200.1.2.3');
  assert.equal(ip('1.2.3.4, 200.1.2.3, 64.252.0.1', '1'), '200.1.2.3');
  // Menos direcciones que proxies: la más lejana que se conoce.
  assert.equal(ip('192.168.1.23', '3'), '192.168.1.23');
  assert.equal(ip('127.0.0.1', '1'), '127.0.0.1');
  for (const invalido of ['', '0', '-1', 'x', '1.5']) assert.equal(ip('1.2.3.4, 192.168.1.23', invalido), '192.168.1.23', `con «${invalido}»`);
});

test('U-IP-04: el servidor anota quién se conectó, una sola vez, y no más de 64 letras', async () => {
  anotarConexiones();
  anotarConexiones();
  const servidor = createServer((req, res) => res.end(String(req.headers['x-forwarded-for'])));
  await new Promise<void>((listo) => servidor.listen(0, '127.0.0.1', listo));
  const { port } = servidor.address() as AddressInfo;
  const pedir = (headers: Record<string, string>): Promise<string> =>
    new Promise((ok, mal) => {
      request({ host: '127.0.0.1', port, headers, agent: false }, (r) => {
        let texto = '';
        r.setEncoding('utf8').on('data', (t: string) => (texto += t)).on('end', () => ok(texto));
      }).on('error', mal).end();
    });
  try {
    assert.equal(await pedir({}), '127.0.0.1');
    assert.equal(await pedir({ 'x-forwarded-for': '1.2.3.4' }), '1.2.3.4, 127.0.0.1');
  } finally {
    servidor.close();
  }
  assert.equal(ip('x'.repeat(200))?.length, 64);
});
