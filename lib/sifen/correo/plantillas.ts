// Plantillas del correo (§14.2). Todo valor interpolado en el HTML se escapa.

export interface CorreoArmado {
  asunto: string;
  html: string;
  texto: string;
}

export function escaparHtml(valor: string): string {
  return valor
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function guaranies(total: number): string {
  return `Gs. ${Math.round(total).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

function marco(titulo: string, cuerpoHtml: string, emisor: string): string {
  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><title>${escaparHtml(titulo)}</title></head>
<body style="font-family: Arial, Helvetica, sans-serif; background-color: #f0f2f5; margin: 0; padding: 24px; color: #333333;">
  <div style="max-width: 560px; margin: 0 auto; background-color: #ffffff; border: 1px solid #e1e4e8; border-radius: 8px;">
    <div style="background-color: #003366; color: #ffffff; padding: 24px; text-align: center;">
      <h1 style="margin: 0; font-size: 20px;">${escaparHtml(emisor)}</h1>
    </div>
    <div style="padding: 24px; font-size: 15px; line-height: 1.6;">
${cuerpoHtml}
    </div>
    <div style="padding: 16px 24px; font-size: 12px; color: #888888; border-top: 1px solid #eeeeee; text-align: center;">
      Enviado de forma automática por ${escaparHtml(emisor)}. Este correo no recibe respuestas.
    </div>
  </div>
</body>
</html>`;
}

export function armarCorreoDocumento(d: {
  emisor: string;
  tipoDocumentoNombre: string;
  numero: string;
  receptor: string;
  total: number;
  fechaEmision: string;
}): CorreoArmado {
  const asunto = `${d.tipoDocumentoNombre} ${d.numero} - ${d.emisor}`;
  const total = guaranies(d.total);
  const cuerpo = `      <p>Estimado/a ${escaparHtml(d.receptor)}:</p>
      <p>Le enviamos su ${escaparHtml(d.tipoDocumentoNombre.toLowerCase())} <strong>${escaparHtml(d.numero)}</strong>, emitida el ${escaparHtml(d.fechaEmision)} por un total de <strong>${escaparHtml(total)}</strong>.</p>
      <p>Adjuntamos la representación gráfica (KUDE, en PDF) y el archivo XML con validez jurídica. Conserve ambos para sus registros contables.</p>`;
  const texto = [
    `Estimado/a ${d.receptor}:`,
    '',
    `Le enviamos su ${d.tipoDocumentoNombre.toLowerCase()} ${d.numero}, emitida el ${d.fechaEmision} por un total de ${total}.`,
    'Adjuntamos la representación gráfica (KUDE, en PDF) y el archivo XML con validez jurídica.',
    '',
    d.emisor,
  ].join('\n');
  return { asunto, html: marco(asunto, cuerpo, d.emisor), texto };
}

export function armarCorreoPrueba(emisor: string): CorreoArmado {
  const asunto = 'Correo de prueba';
  const cuerpo = '      <p>Este es un correo de prueba. Si lo recibió, el envío de correos está bien configurado.</p>';
  return {
    asunto,
    html: marco(asunto, cuerpo, emisor),
    texto: `Este es un correo de prueba. Si lo recibió, el envío de correos está bien configurado.\n\n${emisor}`,
  };
}
