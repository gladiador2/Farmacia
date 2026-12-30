/** Contenido de un archivo elegido en la pantalla, en base64 y sin el prefijo `data:`. */
export function leerArchivoBase64(archivo: File): Promise<string> {
  return new Promise((ok, mal) => {
    const lector = new FileReader()
    lector.onload = () => ok(String(lector.result).split(',')[1] ?? '')
    lector.onerror = () => mal(new Error('No se pudo leer el archivo'))
    lector.readAsDataURL(archivo)
  })
}
