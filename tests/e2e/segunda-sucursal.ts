// Abre la segunda sucursal en la base del E2E: Centro (001) y Norte (002), con su numeración y una caja abierta en cada una. La llama
// sucursales.spec.ts con el id del administrador, cuando las demás pruebas ya terminaron con una sola. Escribe cómo quedaron las dos;
// se puede correr de nuevo.
import { cerrarPool, consultar } from '../../lib/pos/db.ts'
import { dosSucursales } from '../../lib/pos/pruebas/fixtures.ts'

async function abrir(): Promise<void> {
    const [{ base }] = await consultar<{ base: string }>('SELECT current_database() AS base')
    if (!base.endsWith('_test')) throw new Error(`La base ${base} no es de prueba: no se le abre otra sucursal`)
    console.log(JSON.stringify(await dosSucursales(Number(process.argv[2]))))
    await cerrarPool()
}

void abrir()
