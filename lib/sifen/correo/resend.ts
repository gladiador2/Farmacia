// Envío de correo con Resend (§14.2). Las pruebas fijan un transporte y nunca llaman a Resend.
import { Resend } from 'resend';
import { leerConfig } from '../config/configuracion.ts';
import { env } from '../config/env.ts';
import { ErrorApi } from '../domain/errores.ts';

export interface Adjunto {
  nombre: string;
  contenido: Buffer;
  tipo: string;
}

interface CorreoSaliente {
  de: string;
  para: string;
  asunto: string;
  html: string;
  texto: string;
  adjuntos: Adjunto[];
}

type Transporte = (c: CorreoSaliente) => Promise<{ id: string }>;

let transporte: Transporte | null = null;
let cliente: Resend | null = null;

/** Solo para pruebas. Con un transporte fijado, el correo cuenta como configurado. `null` vuelve a Resend. */
export function fijarTransporteCorreo(t: Transporte | null): void {
  transporte = t;
}

// M-3: el SDK de Resend no tiene límite de tiempo y el correo automático se espera dentro del envío a SIFEN.
const LIMITE_ENVIO_MS = 30_000;
let limiteEnvioMs = LIMITE_ENVIO_MS;

/** Solo para pruebas: el límite de tiempo del envío. `null` vuelve a 30 s. */
export function fijarLimiteCorreoMs(ms: number | null): void {
  limiteEnvioMs = ms ?? LIMITE_ENVIO_MS;
}

/** Rechaza con CORREO_NO_DISPONIBLE si el envío no termina a tiempo: cuenta como cualquier falla de envío. */
async function conLimite<T>(envio: Promise<T>): Promise<T> {
  const ms = limiteEnvioMs;
  let temporizador: NodeJS.Timeout | undefined;
  const limite = new Promise<never>((_resolver, rechazar) => {
    temporizador = setTimeout(() => {
      rechazar(new ErrorApi('CORREO_NO_DISPONIBLE', `El servicio de correo no respondió en ${ms} ms`));
    }, ms);
  });
  try {
    return await Promise.race([envio, limite]);
  } finally {
    clearTimeout(temporizador);
  }
}

export function correoConfigurado(): boolean {
  return transporte !== null || env.resendApiKey !== null;
}

export async function enviarCorreo(c: {
  para: string;
  asunto: string;
  html: string;
  texto: string;
  adjuntos?: Adjunto[];
}): Promise<{ id: string }> {
  if (!correoConfigurado()) throw new ErrorApi('ESTADO_NO_PERMITE', 'El correo no está configurado');
  const configurado = (await leerConfig('correo.remitente')).trim();
  const de = configurado !== '' ? configurado : (env.resendFrom ?? '');
  if (de === '') {
    throw new ErrorApi('ESTADO_NO_PERMITE', 'Falta el remitente del correo (correo.remitente o RESEND_FROM)');
  }
  const saliente: CorreoSaliente = {
    de,
    para: c.para,
    asunto: c.asunto,
    html: c.html,
    texto: c.texto,
    adjuntos: c.adjuntos ?? [],
  };
  if (transporte !== null) return conLimite(transporte(saliente));

  if (env.resendApiKey === null) throw new ErrorApi('ESTADO_NO_PERMITE', 'El correo no está configurado');
  cliente ??= new Resend(env.resendApiKey);
  const { data, error } = await conLimite(cliente.emails.send({
    from: saliente.de,
    to: saliente.para,
    subject: saliente.asunto,
    html: saliente.html,
    text: saliente.texto,
    attachments: saliente.adjuntos.map((a) => ({ filename: a.nombre, content: a.contenido })),
  }));
  if (error !== null) throw new ErrorApi('CORREO_NO_DISPONIBLE', `Resend rechazó el envío: ${error.message}`);
  return { id: data?.id ?? '' };
}
