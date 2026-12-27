// Reglas fijas del ambiente de pruebas de SIFEN: CSC genérico y número de timbrado derivado del RUC del emisor.

/** CSC genérico que SIFEN publica para pruebas: no se carga, es el valor por defecto del ambiente test. */
export const CSC_GENERICO_PRUEBAS = { idCsc: '0001', csc: 'ABCD0000000000000000000000000000' } as const;

/** Número del timbrado de pruebas: el RUC del emisor (sin DV) completado con ceros a la izquierda hasta 8 dígitos. */
export function numeroTimbradoDePruebas(rucSinDv: string): string {
  return rucSinDv.padStart(8, '0');
}
