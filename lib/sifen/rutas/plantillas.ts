// Plantillas de JSON (§10.9).
import { Router } from '../http/express.ts';
import type { z } from 'zod';
import { actorDe } from '../seguridad/autenticar.ts';
import { requerirCapacidad } from '../seguridad/requerirCapacidad.ts';
import { actualizarPlantilla, borrarPlantilla, crearPlantilla, esquemaPlantilla, listarPlantillas } from '../servicios/plantillas.ts';
import { idDeRuta, responderOk, validarCuerpo } from './respuesta.ts';

const ver = requerirCapacidad('documentos:ver');
const emitir = requerirCapacidad('documentos:emitir');

export const rutasPlantillas = Router();

rutasPlantillas.get('/plantillas', ver, async (_req, res) => {
  responderOk(res, await listarPlantillas());
});

rutasPlantillas.post('/plantillas', emitir, validarCuerpo(esquemaPlantilla), async (req, res) => {
  responderOk(res, await crearPlantilla(req.body as z.infer<typeof esquemaPlantilla>, actorDe(req)), 201);
});

rutasPlantillas.put('/plantillas/:id', emitir, validarCuerpo(esquemaPlantilla), async (req, res) => {
  const id = idDeRuta(req);
  responderOk(res, await actualizarPlantilla(id, req.body as z.infer<typeof esquemaPlantilla>, actorDe(req)));
});

rutasPlantillas.delete('/plantillas/:id', emitir, async (req, res) => {
  await borrarPlantilla(idDeRuta(req));
  responderOk(res, null);
});
