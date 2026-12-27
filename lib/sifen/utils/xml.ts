export function normalizeXML(xml: string): string {
    return xml
        .replace(/\r\n/g, '')
        .replace(/\n/g, '')
        .replace(/\t/g, '')
        .replace(/\s{2,}/g, ' ')
        .replace(/>\s+</g, '><')
        .trim();
}

export function extraerCdc(xml: string): string {
  const m = /<DE\s[^>]*\bId="(\d{44})"/.exec(xml);
  if (!m?.[1]) throw new Error('No se encontró el CDC (atributo Id de <DE>) en el XML');
  return m[1];
}
