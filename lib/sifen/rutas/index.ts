// REESCRITO para farmacia (original: BackendApp src/rutas/index.ts, el router de /api/v1).
// Monta las mismas rutas de facturación electrónica bajo /api/sifen. No incluye las de BackendApp que dependen de
// usuarios (auth, usuarios, integraciones, auditoría) ni el asistente de consultas.
import { ErrorApi } from '../domain/errores.ts';
import { Router, despachar } from '../http/express.ts';
import type { SesionSifen } from '../http/express.ts';
import { verificarPeticion } from '../seguridad/autenticar.ts';
import { limitarEstablecimientos } from '../seguridad/establecimientos.ts';
import { rutasCatalogos } from './catalogos.ts';
import { rutasConfiguracion } from './configuracion.ts';
import { rutasDocumentos } from './documentos.ts';
import { rutasNumeracion } from './numeracion.ts';
import { rutasPlantillas } from './plantillas.ts';
import { manejarErrorV1 } from './respuesta.ts';
import { rutasResumen } from './resumen.ts';
import { rutasSalud } from './salud.ts';
import { rutasSifen } from './sifen.ts';
import { rutasSistema } from './sistema.ts';

export const PREFIJO_API_SIFEN = '/api/sifen';

function crearRouter(): Router {
  const router = Router();
  router.use(limitarEstablecimientos); // primero: todo lo que sigue pasa por esta puerta
  router.use(rutasSalud);
  router.use(rutasCatalogos);
  router.use(rutasResumen);
  router.use(rutasDocumentos);
  router.use(rutasNumeracion);
  router.use(rutasSifen);
  router.use(rutasConfiguracion);
  router.use(rutasPlantillas);
  router.use(rutasSistema);
  return router;
}

const router = crearRouter();

/** Todas las rutas del motor ('GET /documentos/:id'). */
export const RUTAS_SIFEN: readonly string[] = router.rutas();

/** Atiende un pedido a /api/sifen/* (lo llama app/api/sifen/[...ruta]/route.ts). */
// ADAPTADO para farmacia: recibe la sesión del POS (SPEC 7.3).
export function atenderPedidoSifen(peticion: Request, sesion: SesionSifen | null = null): Promise<Response> {
  return despachar(peticion, {
    sesion,
    router,
    prefijo: PREFIJO_API_SIFEN,
    verificar: verificarPeticion,
    manejarError: manejarErrorV1,
    noEncontrado: () => new ErrorApi('NO_ENCONTRADO', 'Ruta inexistente'),
  });
}
