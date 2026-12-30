// @ts-nocheck
// Generador de KUDE del backend viejo (services/KudeGenerador.js), movido sin cambios de lógica.
// ADAPTADO para farmacia: en A4 cada bloque mide sus textos antes de dibujarse (los largos se encimaban), las facturas
// largas siguen en otra hoja con encabezado, y `marca` avisa que el documento está anulado (A4 y Ticket).
/**
 * KuDE Generator - Generador de Representación Gráfica de Documentos Electrónicos
 * Para Facturas Electrónicas de Paraguay (Sistema SIFEN - SET)
 *
 * Cambios v2:
 *  - Diseño en blanco y negro, optimizado para impresión
 *  - Líneas divisorias visibles en columnas de la tabla de ítems
 *  - Corrección de parseo con namespaces XML
 *  - Corrección campos: gActEco, dEmailE, dFeIniT, dTotOpeItem
 *  - Soporte múltiples actividades económicas
 */

import PDFDocument from 'pdfkit';
import xml2js from 'xml2js';
import QRCode from 'qrcode';
import fs from 'fs';
import path from 'path';
import { PassThrough } from 'stream';

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Formatea un número del XML para mostrarlo en el KuDE, en formato paraguayo
 * (1.234,56: punto para miles, coma para decimales).
 *
 * El valor que entra SIEMPRE viene del XML del DE (o de una suma de valores del XML),
 * así que es un número "de máquina": punto como separador decimal y sin separador de
 * miles. NO hay que desarmarlo como si ya viniera formateado a la paraguaya — esa era
 * la causa de un bug real: la versión anterior hacía
 * `.replace(/\./g, '').replace(',', '.')` (un parser de "1.234,56"), así que una
 * cantidad de 130.58 litros perdía el punto decimal, se leía como el entero 13058 y se
 * imprimía "13.058" en la factura. Los importes en guaraníes no lo evidenciaban porque
 * el XML los trae enteros (sin punto), por eso tardó en aparecer: lo destapó el primer
 * ítem vendido con decimales.
 */
function formatNumber(value) {
  if (value === undefined || value === null || value === '') return '0';
  const num = parseFloat(String(value));
  if (isNaN(num)) return '0';
  return num.toLocaleString('es-PY');
}

function val(v) {
  if (Array.isArray(v)) return v[0];
  return v ?? '';
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = String(dateStr).split('T')[0];
  const [y, m, day] = d.split('-');
  if (!y || !m || !day) return dateStr;
  return `${day}/${m}/${y}`;
}

function formatDateTime(dateStr, timeStr) {
  const date = formatDate(dateStr).replace(/\//g, '-');
  const time = timeStr ? String(timeStr).substring(0, 8) : '00:00:00';
  return `${date} ${time}`;
}

function resolveExistingPath(inputPath) {
  if (!inputPath || typeof inputPath !== 'string') return null;
  const trimmed = inputPath.trim();
  if (!trimmed) return null;
  if (fs.existsSync(trimmed)) return trimmed;

  // ADAPTADO para farmacia: turbopackIgnore evita que `next build` incluya todo el proyecto en la salida.
  const resolved = path.resolve(/*turbopackIgnore: true*/ process.cwd(), trimmed);
  if (fs.existsSync(resolved)) return resolved;

  return null;
}

// ─── Formato Ticket (Epson TM-U220) ─────────────────────────────────────────
// Rollo de 76mm, fuente monoespaciada (Courier) para simular las columnas
// de una impresora de matriz de punto/tique. La pagina se dimensiona en dos
// pasadas: primero se mide la altura real del contenido con un documento
// descartable, y luego se genera el PDF final con exactamente esa altura
// (evita desperdiciar papel de rollo continuo).
const MM_TO_PT = 72 / 25.4;
const TICKET_WIDTH_MM = 76;
const TICKET_PAGE_WIDTH = Math.round(TICKET_WIDTH_MM * MM_TO_PT);
const TICKET_MARGIN = 8;
const TICKET_CONTENT_WIDTH = TICKET_PAGE_WIDTH - TICKET_MARGIN * 2;
const TICKET_FONT = 'Courier';
const TICKET_FONT_BOLD = 'Courier-Bold';
const TICKET_SIZE = 8;
const TICKET_SIZE_SMALL = 7;
const TICKET_LOGO_MAX_H = 40;

const KUDE_TEMPLATE_BY_TIDE = {
  '1': {
    key: 'factura',
    docTitle: 'FACTURA ELECTRÓNICA',
    docDisplayName: 'Factura Electrónica',
    highlightBg: '#f2f2f2',
  },
  '4': {
    key: 'autofactura',
    docTitle: 'AUTOFACTURA ELECTRÓNICA',
    docDisplayName: 'Autofactura Electrónica',
    highlightBg: '#eef3f8',
  },
  '5': {
    key: 'nota-credito',
    docTitle: 'NOTA DE CRÉDITO ELECTRÓNICA',
    docDisplayName: 'Nota de Crédito Electrónica',
    highlightBg: '#fdf2f2',
  },
  '6': {
    key: 'nota-debito',
    docTitle: 'NOTA DE DÉBITO ELECTRÓNICA',
    docDisplayName: 'Nota de Débito Electrónica',
    highlightBg: '#f8f4ea',
  },
  '7': {
    key: 'nota-remision',
    docTitle: 'NOTA DE REMISIÓN ELECTRÓNICA',
    docDisplayName: 'Nota de Remisión Electrónica',
    highlightBg: '#eef8f2',
  },
};

function resolveKudeTemplate(tipoDocumentoCodigo, fallbackTipoDocumento) {
  const key = String(tipoDocumentoCodigo || '1');
  const template = KUDE_TEMPLATE_BY_TIDE[key] || KUDE_TEMPLATE_BY_TIDE['1'];
  return {
    ...template,
    docTitle: template.docTitle || fallbackTipoDocumento || 'DOCUMENTO ELECTRÓNICO',
    docDisplayName: template.docDisplayName || 'Documento Electrónico',
  };
}

// Catálogo real de motivos de Nota de Crédito/Débito (SIFEN), transcrito de
// node_modules/facturacionelectronicapy-xmlgen/dist/services/constants.service.js
// (`notasCreditosMotivos`) — son 8 códigos (1 a 8). Se usa solo como fallback: el XML
// firmado ya trae la descripción legible en gCamNCDE.dDesMotEmi (la arma la propia
// librería al generar el documento), así que se prioriza leerla directo del XML y este
// mapa solo cubre el caso de un XML viejo/atípico sin esa descripción.
const NC_ND_MOTIVOS = {
  '1': 'Devolución y Ajuste de precios',
  '2': 'Devolución',
  '3': 'Descuento',
  '4': 'Bonificación',
  '5': 'Crédito incobrable',
  '6': 'Recupero de costo',
  '7': 'Recupero de gasto',
  '8': 'Ajuste de precio',
};

// ─── Parser XML ──────────────────────────────────────────────────────────────

async function parseXML(xmlContent) {
  // tagNameProcessors: elimina el namespace del nombre del tag
  const parser = new xml2js.Parser({
    explicitArray: true,
    ignoreAttrs: false,
    tagNameProcessors: [xml2js.processors.stripPrefix],
  });

  const result = await parser.parseStringPromise(xmlContent);

  // Navegar la estructura
  const root = result['rDE'] || result[Object.keys(result)[0]];
  const DE = root['DE'] ? root['DE'][0] : root;
  const CDC = DE['$'] ? DE['$']['Id'] : '';

  const gTimb        = val(DE['gTimb']);
  const gDatGralOpe  = val(DE['gDatGralOpe']);
  const gEmis        = val(gDatGralOpe['gEmis']);
  const gDatRec      = val(gDatGralOpe['gDatRec']);
  const gOpeCom      = val(gDatGralOpe['gOpeCom']);
  const gTotSub      = val(DE['gTotSub']);
  const gCamCond     = val(DE['gDtipDE']?.length ? val(DE['gDtipDE'])['gCamCond'] : [{}]);
  const gDtipDE      = val(DE['gDtipDE']);

  // ── URL del QR (gCamFuFD es hijo directo de rDE, no de DE) ──────────────
  const gCamFuFD  = root['gCamFuFD'] ? val(root['gCamFuFD']) : {};
  const dCarQR    = val(gCamFuFD['dCarQR'] || ['']);
  // URL de consulta: misma base que dCarQR pero sin los parámetros extra,
  // sólo hasta el dominio+path de consultas (para mostrar al usuario)
  const urlConsultaBase = dCarQR
    ? dCarQR.replace(/\/qr\?.*$/, '')   // ej: https://ekuatia.set.gov.py/consultas-test
    : 'https://ekuatia.set.gov.py/consultas';

  // ── Actividades económicas (puede ser array) ─────────────────────────────
  const actEcoArray = gEmis['gActEco'] || [];
  // Array de strings completo: "código - descripción"
  const actividadesEconomicas = actEcoArray
    .map(a => `${val(a['cActEco'] || [''])} - ${val(a['dDesActEco'] || [''])}`);
  // Solo las descripciones (todo después del primer " - ")
  const codigosActEco = actEcoArray
    .map(a => String(val(a['dDesActEco'] || [''])).trim())
    .filter(c => c !== '');
  // También versión string para compatibilidad
  const actividadesEconomicasStr = actividadesEconomicas.join(' | ');

  // ── Items ─────────────────────────────────────────────────────────────────
  const rawItems = gDtipDE['gCamItem'] || [];
  const items = rawItems.map(item => {
    const gValorItem   = val(item['gValorItem'] || [{}]);
    const gValorResta  = val(gValorItem['gValorRestaItem'] || [{}]);
    const gCamIVA      = val(item['gCamIVA'] || [{}]);
    const tasaIVA      = String(val(gCamIVA['dTasaIVA'] || ['10']));
    const totOpe       = parseFloat(val(gValorResta['dTotOpeItem'] || ['0'])) || 0;
    // ADAPTADO para farmacia: un ítem gravado en parte (iAfecIVA 4) tiene una parte exenta (dBasExe), que ya está en el
    // subtotal de las exentas; el importe salía entero en la columna de la tasa.
    const exento       = tasaIVA === '0' ? totOpe : Math.round(parseFloat(val(gCamIVA['dBasExe'] || ['0'])) || 0);
    const gravado      = totOpe - exento;

    return {
      codigo:          val(item['dCodInt']       || ['']),
      descripcion:     val(item['dDesProSer']    || ['']),
      unidadMedida:    val(item['dDesUniMed']    || ['UNI']),
      cantidad:        val(item['dCantProSer']   || ['1']),
      precioUnitario:  val(gValorItem['dPUniProSer'] || ['0']),
      descuento:       val(gValorResta['dDescItem']  || ['0']),
      exentas: exento,
      iva5:    tasaIVA === '5' ? gravado : 0,
      iva10:   tasaIVA === '10' ? gravado : 0,
    };
  });

  const tiDE = val(gTimb['iTiDE'] || ['1']);
  const tipoDocMap = {
    '1': 'FACTURA ELECTRÓNICA',
    '4': 'AUTOFACTURA ELECTRÓNICA',
    '5': 'NOTA DE CRÉDITO ELECTRÓNICA',
    '6': 'NOTA DE DÉBITO ELECTRÓNICA',
    '7': 'NOTA DE REMISIÓN ELECTRÓNICA',
  };

  // Número de serie: EST-PTO-NUM
  const est    = val(gTimb['dEst']     || ['000']);
  const pto    = val(gTimb['dPunExp']  || ['000']);
  const num    = val(gTimb['dNumDoc']  || ['0000000']);
  const serie  = `${est}-${pto}-${num}`;

  const condOpe = val(gCamCond?.['iCondOpe'] || ['1']);

  // ADAPTADO para farmacia: fecha y hora de emisión, las dos de dFeEmiDE (la hora se tomaba de la firma, dFecFirma).
  const emision = String(val(gDatGralOpe['dFeEmiDE'] || ['']));

  // ── Documento asociado (grupo H, hijo directo de DE — no de gDtipDE) ────────
  // Solo presente en tipoDocumento 4/5/6/7 (Autofactura, Nota de Crédito/Débito,
  // Nota de Remisión). dCdCDERef/dDesTipDocAso son los campos que arma la librería
  // (jsonDteIdentificacionDocumento.service.js) cuando el documento asociado es
  // formato=1 (Electrónico) — que es el único caso que arma notaCreditoService.ts.
  const gCamDEAsoc = DE['gCamDEAsoc'] ? val(DE['gCamDEAsoc']) : null;
  const documentoAsociadoCdc = gCamDEAsoc ? val(gCamDEAsoc['dCdCDERef'] || ['']) : '';
  const documentoAsociadoTipo = gCamDEAsoc ? val(gCamDEAsoc['dDesTipDocAso'] || ['']) : '';

  // ── Motivo de emisión de Nota de Crédito/Débito (grupo gCamNCDE, hijo de gDtipDE) ──
  const gCamNCDE = gDtipDE['gCamNCDE'] ? val(gDtipDE['gCamNCDE']) : null;
  const motivoEmisionCodigo = gCamNCDE ? val(gCamNCDE['iMotEmi'] || ['']) : '';
  const motivoEmisionXml = gCamNCDE ? val(gCamNCDE['dDesMotEmi'] || ['']) : '';
  const motivoEmisionDescripcion = motivoEmisionXml || NC_ND_MOTIVOS[String(motivoEmisionCodigo)] || '';

  // Identificación del receptor: RUC + DV si es contribuyente, documento suelto si no.
  const rucRec = val(gDatRec['dRucRec'] || ['']);
  const dvRec  = val(gDatRec['dDVRec']  || ['']);
  const rucReceptorConDv = rucRec
    ? (dvRec ? `${rucRec}-${dvRec}` : rucRec)
    : val(gDatRec['dNumIDRec'] || ['']);

  return {
    cdc:                CDC,
    tipoDocumentoCodigo: tiDE,
    tipoDocumento:      tipoDocMap[tiDE] || 'DOCUMENTO ELECTRÓNICO',
    serie,
    timbrado:           val(gTimb['dNumTim']),
    fechaInicioVigencia: formatDate(val(gTimb['dFeIniT'] || gTimb['dFeIniVig'] || [''])),
    fechaEmision:       formatDateTime(emision, emision.split('T')[1]),
    // Emisor
    rucEmisor:          `${val(gEmis['dRucEm'])}-${val(gEmis['dDVEmi'] || [''])}`,
    nombreEmisor:       val(gEmis['dNomEmi']   || ['']),
    direccionEmisor:    val(gEmis['dDirEmi']   || ['']),
    ciudadEmisor:       val(gEmis['dDesCiuEmi'] || gEmis['dDesDisEmi'] || ['']),
    telefonoEmisor:     val(gEmis['dTelEmi']   || ['']),
    emailEmisor:        val(gEmis['dEmailE']   || gEmis['dEmailEmi'] || ['']),
    actividadesEconomicas,           // array de strings "código - descripción"
    codigosActEco,                   // array con solo los códigos
    actividadEconomica: actividadesEconomicasStr, // string plano (legacy)
    // Receptor
    // SIFEN separa el RUC del dígito verificador en dos campos (dRucRec/dDVRec), igual
    // que para el emisor de arriba — hay que volver a unirlos o el KuDE muestra un RUC
    // incompleto. Un NO contribuyente se identifica con dNumIDRec (cédula, pasaporte,
    // innominado): ese documento no lleva DV, así que no se le agrega nada.
    rucReceptor:        rucReceptorConDv,
    nombreReceptor:     val(gDatRec['dNomRec']   || ['']),
    direccionReceptor:  val(gDatRec['dDirRec']   || ['']),
    telefonoReceptor:   val(gDatRec['dTelRec']   || ['']),
    emailReceptor:      val(gDatRec['dEmailRec'] || ['']),
    // Operación
    condicionVenta:     condOpe,
    condicionVentaDesc: val(gCamCond?.['dDCondOpe'] || ['']),
    moneda:             val(gOpeCom?.['dDesMoneOpe'] || ['Guarani']),
    tipoCambio:         val(gOpeCom?.['dTiCam']     || ['']),
    tipoOperacion:      val(gOpeCom?.['dDesTipTra'] || ['']),
    // Documento asociado (Autofactura/Nota de Crédito/Nota de Débito/Nota de Remisión)
    documentoAsociadoCdc,
    documentoAsociadoTipo,
    // Motivo de emisión (Nota de Crédito/Débito)
    motivoEmisionCodigo,
    motivoEmisionDescripcion,
    // Items
    items,
    // Totales
    subExenta:      val(gTotSub['dSubExe']      || ['0']),
    sub5:           val(gTotSub['dSub5']        || ['0']),
    sub10:          val(gTotSub['dSub10']       || ['0']),
    redondeo:       parseFloat(val(gTotSub['dRedon'] || ['0'])) || 0, // ADAPTADO para farmacia
    totalOperacion: val(gTotSub['dTotGralOpe']  || ['0']),
    iva5:           val(gTotSub['dIVA5']        || ['0']),
    iva10:          val(gTotSub['dIVA10']       || ['0']),
    totalIVA:       val(gTotSub['dTotIVA']      || ['0']),
    // URLs extraídas del XML
    urlQR:          dCarQR,
    urlConsultaBase,
  };
}

// ─── Helpers PDF ─────────────────────────────────────────────────────────────

/**
 * Dibuja una celda con fondo, borde y texto centrado verticalmente.
 */
function drawCell(doc, x, y, w, h, text, opts = {}) {
  const {
    align       = 'left',
    fontSize    = 7.5,
    bold        = false,
    bgColor     = null,
    textColor   = '#000000',
    paddingX    = 4,
    paddingY    = null,
    borderColor = '#aaaaaa',
    lineWidth   = 0.4,
    lineBreak   = false,
  } = opts;

  if (bgColor) {
    doc.save();
    doc.rect(x, y, w, h).fillColor(bgColor).fill();
    doc.restore();
  }

  doc.save();
  doc.rect(x, y, w, h).strokeColor(borderColor).lineWidth(lineWidth).stroke();
  doc.restore();

  const font   = bold ? 'Helvetica-Bold' : 'Helvetica';
  const textH  = fontSize * 1.15;
  const topPad = paddingY !== null ? paddingY : Math.max(2, (h - textH) / 2);

  doc.font(font).fontSize(fontSize).fillColor(textColor)
    .text(String(text ?? ''), x + paddingX, y + topPad, {
      width: w - paddingX * 2,
      align,
      lineBreak,
    });
}

// ADAPTADO para farmacia: los cuatro ayudantes que siguen. Ojo con pdfkit: si se le pasa `width`, corta el texto en
// renglones aunque lleve `lineBreak: false`; por eso los textos que no entraban caían sobre la fila de abajo.

/** Alto que ocupa un texto en ese ancho, contando los renglones en que se corta. */
function altoTexto(doc, texto, ancho, tamano, negrita = false) {
  doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamano);
  return doc.heightOfString(String(texto ?? ''), { width: ancho });
}

/** Escribe un texto y devuelve dónde arranca el que sigue, ocupe los renglones que ocupe. */
function escribir(doc, texto, x, y, ancho, { tamano = 8, negrita = false, align = 'left', separacion = 0 } = {}) {
  const t = String(texto ?? '');
  const alto = altoTexto(doc, t, ancho, tamano, negrita);
  if (t) doc.fillColor('#000000').text(t, x, y, { width: ancho, align });
  return y + alto + separacion;
}

/** Un importe no se parte en dos renglones: si no entra en la celda, se achica la letra. */
function escribirNumero(doc, texto, x, y, ancho, negrita = false) {
  doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5).fillColor('#000000');
  const w = doc.widthOfString(texto);
  const tamano = w <= ancho ? 7.5 : Math.floor((75 * ancho) / w) / 10;
  doc.fontSize(tamano).text(texto, x, y + (7.5 - tamano) / 2, { width: ancho, align: 'right' });
}

/** «ANULADA» cruzado en la hoja, claro para que se siga leyendo lo de abajo. */
function marcaDeAgua(doc, marca) {
  const { width, height } = doc.page;
  doc.font('Helvetica-Bold').fontSize(110);
  const tamano = Math.min(110, (110 * 700) / doc.widthOfString(marca));
  doc.save();
  doc.rotate(-45, { origin: [width / 2, height / 2] }).fillColor('#c00000').opacity(0.2).fontSize(tamano)
    .text(marca, (width - doc.widthOfString(marca)) / 2, height / 2 - tamano / 2, { lineBreak: false });
  doc.restore();
}

/**
 * Línea horizontal fina
 */
function hLine(doc, x, y, w, color = '#cccccc', lw = 0.4) {
  doc.save();
  doc.moveTo(x, y).lineTo(x + w, y).strokeColor(color).lineWidth(lw).stroke();
  doc.restore();
}

// ─── Generador PDF ───────────────────────────────────────────────────────────

async function generatePDF(data, outputPath, logoPath, marca = null) {
  return new Promise(async (resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margins: { top: 20, bottom: 20, left: 20, right: 20 },
        bufferPages: true, // ADAPTADO para farmacia: «Página 1 de N» se escribe al final, cuando se sabe N
      });

      const stream = fs.createWriteStream(outputPath);
      doc.pipe(stream);

      const pageW = doc.page.width;
      const W     = pageW - 40;   // ancho útil
      const L     = 20;           // margen izquierdo

      // ── Paleta monocromática ─────────────────────────────────────────────
      const BK       = '#000000';
      const WH       = '#ffffff';
      const GR_LIGHT = '#f2f2f2';   // fondo filas alternas y encabezados secundarios
      const GR_MED   = '#cccccc';   // bordes normales
      const GR_DARK  = '#888888';   // bordes externos / separadores
      const template = resolveKudeTemplate(data.tipoDocumentoCodigo, data.tipoDocumento);
      const HIGHLIGHT_BG = template.highlightBg || GR_LIGHT;

      let y = 20;
      // ADAPTADO para farmacia: hasta dónde se puede escribir; lo que queda abajo es para el número de hoja.
      const LIMITE = doc.page.height - 34;

      // ════════════════════════════════════════════════════════════════════
      // SECCIÓN 1 — ENCABEZADO
      // Layout: izquierda (60%) emisor | derecha (40%) tipo doc + número
      // Borde externo fino alrededor de todo el bloque
      // ════════════════════════════════════════════════════════════════════
      // ── Título superior: "KuDE de [Tipo de Documento]" ─────────────────
      const titulo = () => {
        y = escribir(doc, `KuDE de ${template.docDisplayName}`, L, 20, W, { tamano: 12, negrita: true, align: 'center' });
        if (marca) y = escribir(doc, `*** ${marca} ***`, L, y, W, { tamano: 12, negrita: true, align: 'center' });
      };
      titulo();

      const leftPct  = 0.58;
      const leftW    = Math.floor(W * leftPct);
      const rightW   = W - leftW;
      const rightX   = L + leftW;

      // ── Calcular altura dinámica según actividades económicas ──────────
      // Mostrar solo los códigos (ej: 47300, 10103, 46301)
      const actLines    = data.codigosActEco?.length ? data.codigosActEco : (data.actividadesEconomicas || []);
      // ── Izquierda: datos del emisor ────────────────────────────────────
      let ey = y + 10;
      const logoFilePath = resolveExistingPath(logoPath);
      const logoW = 42;
      const logoH = 42;
      const logoX = L + 8;
      const logoY = y + 8;
      let emisorTextX = L + 8;
      let emisorTextW = leftW - 16;
      let emisorInfoX = L + 8;
      let emisorInfoW = leftW - 16;

      if (logoFilePath) {
        try {
          doc.image(logoFilePath, logoX, logoY, {
            fit: [logoW, logoH],
            align: 'left',
            valign: 'top',
          });
          const logoRightX = logoX + logoW;
          emisorTextX = logoRightX + 10;
          emisorTextW = leftW - (emisorTextX - L) - 8;
          emisorInfoX = logoRightX + 14;
          emisorInfoW = leftW - (emisorInfoX - L) - 8;
        } catch {
          // Si el logo no se puede renderizar, continúa sin bloquear la generación.
        }
      }

      ey = escribir(doc, data.nombreEmisor, emisorTextX, ey, emisorTextW, { tamano: 10, negrita: true, separacion: 4.4 });

      const emisorData = [
        data.direccionEmisor,
        `Ciudad: ${data.ciudadEmisor}`,
        `Teléfono: ${data.telefonoEmisor}`,
        `Email: ${data.emailEmisor}`,
      ];
      emisorData.forEach(line => {
        ey = escribir(doc, line, emisorInfoX, ey, emisorInfoW, { separacion: 0.75 });
      });

      // Actividades económicas — una por línea, con wrap automático
      if (actLines.length > 0) {
        ey = escribir(doc, 'Actividad económica:', L + 8, ey + 3, leftW - 16, { tamano: 7.5, negrita: true, separacion: 2 });
        actLines.forEach(act => {
          ey = escribir(doc, act, L + 8, ey, leftW - 16, { tamano: 7.5, separacion: 1.8 });
        });
      }

      // ── Derecha: tipo de documento y número ──────────────────────────
      // Sub-bloque superior gris claro: RUC, Timbrado, Fecha vigencia
      const topInfoH = 46;
      // El título puede ocupar dos renglones («NOTA DE CRÉDITO ELECTRÓNICA»): el número va debajo de lo que ocupe.
      const titleH = altoTexto(doc, template.docTitle, rightW - 12, 14, true) + 6;
      const numberH = titleH + altoTexto(doc, data.serie, rightW - 12, 16);
      const hdrH = Math.max(ey - y + 6, topInfoH + numberH + 14);
      doc.rect(rightX, y, rightW, topInfoH).fillColor(HIGHLIGHT_BG).fill();
      doc.rect(rightX, y, rightW, topInfoH).strokeColor(GR_MED).lineWidth(0.4).stroke();

      doc.font('Helvetica').fontSize(7.5).fillColor(BK)
        .text(`RUC: ${data.rucEmisor}`, rightX + 10, y + 8, { width: rightW - 20 })
        .text(`Timbrado Nro.: ${data.timbrado}`, rightX + 10, y + 19, { width: rightW - 20 })
        .text(`Fecha de Inicio de Vigencia: ${data.fechaInicioVigencia}`, rightX + 10, y + 30, { width: rightW - 20 });

      // Sub-bloque inferior blanco: tipo doc + número
      const botY = y + topInfoH;
      const botH = hdrH - topInfoH;
      doc.rect(rightX, botY, rightW, botH).fillColor(WH).fill();
      doc.rect(rightX, botY, rightW, botH).strokeColor(GR_MED).lineWidth(0.4).stroke();

      const titleY = botY + (botH - numberH) / 2;
      escribir(doc, template.docTitle, rightX + 6, titleY, rightW - 12, { tamano: 14, negrita: true, align: 'center' });
      escribir(doc, data.serie, rightX + 6, titleY + titleH, rightW - 12, { tamano: 16, align: 'center' });

      // Borde externo del encabezado completo
      doc.rect(L, y, W, hdrH).strokeColor(GR_DARK).lineWidth(0.6).stroke();

      y += hdrH + 2;

      // ════════════════════════════════════════════════════════════════════
      // SECCIÓN 2 — DATOS DE LA OPERACIÓN Y DEL RECEPTOR
      // Dos columnas iguales con borde externo y divisor central
      // ════════════════════════════════════════════════════════════════════
      const col2W   = Math.floor(W / 2);

      // Líneas izquierda (operación)
      const opRows = [
        [`Fecha y hora de emisión:`, data.fechaEmision],
        [`Condición de venta`, `Contado: ${data.condicionVenta === '1' ? 'X' : ' '}    Crédito: ${data.condicionVenta === '2' ? 'X' : ' '}`],
        [`Cuota:`, '-'],
        [`Moneda:`, data.moneda],
        [`Tipo de cambio:`, data.tipoCambio || ''],
        [`Documento asociado:`, data.documentoAsociadoCdc || ''],
        [`Tipo de Documento asociado:`, data.documentoAsociadoTipo || ''],
      ];
      // Motivo de emisión: solo aplica a Nota de Crédito/Débito (tipoDocumento 5/6) —
      // se agrega como fila extra en vez de un placeholder fijo para no dejar una fila
      // vacía en el resto de los tipos de documento.
      if (data.motivoEmisionDescripcion) {
        opRows.push([`Motivo de emisión:`, data.motivoEmisionDescripcion]);
      }

      // Líneas derecha (receptor)
      const recRows = [
        [`RUC/Documento de Identidad:`, data.rucReceptor],
        [`Nombre o Razón Social:`, data.nombreReceptor],
        [`Dirección:`, data.direccionReceptor],
        [`Teléfono:`, data.telefonoReceptor],
        [`Correo Electrónico:`, data.emailReceptor],
        [`Tipo de Operación:`, data.tipoOperacion || ''],
      ];

      // El dato largo sigue abajo, alineado con su comienzo, y corre las filas que siguen.
      const filaDeDatos = ([label, value]) => {
        const labelW = doc.font('Helvetica').fontSize(7.5).widthOfString(`${label}  `);
        const valueW = col2W - 12 - labelW;
        return { label, value, labelW, valueW, h: Math.max(11, altoTexto(doc, value, valueW, 7.5, true) + 2.3) };
      };
      const columnas = [opRows, recRows].map(filas => filas.map(filaDeDatos));
      const secH = 16 + Math.max(...columnas.map(filas => filas.reduce((s, f) => s + f.h, 0)));

      // Borde externo
      doc.rect(L, y, W, secH).strokeColor(GR_DARK).lineWidth(0.6).stroke();
      // Divisor central
      doc.moveTo(L + col2W, y).lineTo(L + col2W, y + secH)
        .strokeColor(GR_MED).lineWidth(0.4).stroke();

      columnas.forEach((filas, i) => {
        const x = L + 6 + i * col2W;
        let fy = y + 8;
        filas.forEach(f => {
          escribir(doc, f.label, x, fy, col2W - 12, { tamano: 7.5 });
          escribir(doc, f.value, x + f.labelW, fy, f.valueW, { tamano: 7.5, negrita: true });
          fy += f.h;
        });
      });

      y += secH + 2;

      // ════════════════════════════════════════════════════════════════════
      // SECCIÓN 3 — TABLA DE ÍTEMS
      // ════════════════════════════════════════════════════════════════════

      const cols = [
        { key: 'cod',    label: 'Cod',               pct: 0.11, align: 'center' },
        { key: 'desc',   label: 'Descripción',        pct: 0.28, align: 'left'   },
        { key: 'um',     label: 'Unidad de\nmedida',  pct: 0.08, align: 'center' },
        { key: 'cant',   label: 'Cantidad',           pct: 0.08, align: 'right'  },
        { key: 'precio', label: 'Precio Unitario',    pct: 0.12, align: 'right'  },
        { key: 'desc2',  label: 'Descuento',          pct: 0.08, align: 'right'  },
        { key: 'exenta', label: 'Exentas',            pct: 0.09, align: 'right'  },
        { key: 'pct5',   label: '5%',                 pct: 0.08, align: 'right'  },
        { key: 'pct10',  label: '10%',                pct: 0.08, align: 'right'  },
      ];

      // Calcular anchos y posiciones X
      cols.forEach(c => { c.w = Math.floor(W * c.pct); });
      const sumW = cols.reduce((s, c) => s + c.w, 0);
      cols[cols.length - 1].w += (W - sumW);
      cols[0].x = L;
      for (let i = 1; i < cols.length; i++) cols[i].x = cols[i - 1].x + cols[i - 1].w;

      const vvCols   = ['exenta', 'pct5', 'pct10'];
      const vvStartX = cols.find(c => c.key === 'exenta').x;
      const vvEndX   = cols[cols.length - 1].x + cols[cols.length - 1].w;
      const vvW      = vvEndX - vvStartX;
      const otherW   = vvStartX - L;

      // Encabezado de la tabla: se repite en cada hoja
      const encabezadoDeTabla = () => {
        // Fila superior: "Valor de Venta" sobre las 3 últimas columnas
        const vvH = 12;
        // Celda vacía sobre las primeras columnas
        doc.rect(L, y, otherW, vvH).strokeColor(GR_MED).lineWidth(0.4).stroke();
        // Celda "Valor de Venta"
        doc.rect(vvStartX, y, vvW, vvH).fillColor(HIGHLIGHT_BG).fill();
        doc.rect(vvStartX, y, vvW, vvH).strokeColor(GR_MED).lineWidth(0.4).stroke();
        escribir(doc, 'Valor de Venta', vvStartX, y + 2, vvW, { tamano: 7, negrita: true, align: 'center' });
        y += vvH;

        // Fila de encabezados de columna
        const alturas = cols.map(c => altoTexto(doc, c.label, c.w - 6, 7, true));
        const thH = Math.max(20, ...alturas.map(h => h + 3.8));
        cols.forEach((c, i) => {
          doc.rect(c.x, y, c.w, thH).fillColor(HIGHLIGHT_BG).fill();
          doc.rect(c.x, y, c.w, thH).strokeColor(GR_MED).lineWidth(0.4).stroke();
          escribir(doc, c.label, c.x + 3, y + (thH - alturas[i]) / 2, c.w - 6, { tamano: 7, negrita: true, align: 'center' });
        });
        y += thH;
      };
      encabezadoDeTabla();

      // Filas de datos: cada una tan alta como su texto más largo
      const rowH = 16;
      const dibujarFila = (rowData, h) => {
        cols.forEach(c => {
          // Sólo borde inferior y líneas verticales (estilo limpio como la referencia)
          doc.rect(c.x, y, c.w, h).strokeColor(GR_MED).lineWidth(0.4).stroke();
          if (rowData[c.key] === undefined || rowData[c.key] === '') return;
          if (c.align === 'right') escribirNumero(doc, rowData[c.key], c.x + 3, y + 4, c.w - 6);
          else escribir(doc, rowData[c.key], c.x + 3, y + 4, c.w - 6, { tamano: 7.5, align: c.align });
        });
        y += h;
      };
      // Lo que va después de la última fila: totales (39, o 52 con el redondeo), QR (91) y nota al pie (42).
      const cierreH = data.redondeo > 0 ? 185 : 172;
      const otraHoja = () => {
        doc.addPage();
        titulo();
        y = escribir(doc, `${data.nombreEmisor} · RUC ${data.rucEmisor} · Timbrado ${data.timbrado} · N° ${data.serie} (continuación)`, L, y + 2, W, { align: 'center', separacion: 4 });
        encabezadoDeTabla();
      };

      data.items.forEach((item, i) => {
        const rowData = {
          cod:    item.codigo,
          desc:   item.descripcion,
          um:     item.unidadMedida,
          cant:   formatNumber(item.cantidad),
          precio: formatNumber(item.precioUnitario),
          desc2:  formatNumber(item.descuento),
          exenta: formatNumber(item.exentas),
          pct5:   formatNumber(item.iva5),
          pct10:  formatNumber(item.iva10),
        };
        const h = Math.max(rowH, ...cols.filter(c => c.align !== 'right').map(c => altoTexto(doc, rowData[c.key], c.w - 6, 7.5) + 7.3));
        // La última va siempre con los totales y el QR: ninguna hoja sale sin productos.
        if (y + h + (i === data.items.length - 1 ? cierreH : 0) > LIMITE) otraHoja();
        dibujarFila(rowData, h);
      });
      // Renglones vacíos hasta 19, como el formulario de siempre, mientras quede lugar para el cierre
      if (doc.bufferedPageRange().count === 1) {
        for (let i = data.items.length; i < 19 && y + rowH + cierreH <= LIMITE; i++) dibujarFila({}, rowH);
      }

      // ── Subtotales ───────────────────────────────────────────────────────
      const subH    = 13;
      const subLblW = cols.find(c => c.key === 'exenta').x - L;

      // SUBTOTAL
      doc.rect(L, y, subLblW, subH).fillColor(HIGHLIGHT_BG).fill();
      doc.rect(L, y, subLblW, subH).strokeColor(GR_MED).lineWidth(0.4).stroke();
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(BK)
        .text('SUBTOTAL:', L + 4, y + 3, { width: subLblW - 8, align: 'right', lineBreak: false });

      vvCols.forEach(k => {
        const c   = cols.find(x => x.key === k);
        const amt = k === 'exenta' ? data.subExenta : k === 'pct5' ? data.sub5 : data.sub10;
        doc.rect(c.x, y, c.w, subH).fillColor(HIGHLIGHT_BG).fill();
        doc.rect(c.x, y, c.w, subH).strokeColor(GR_MED).lineWidth(0.4).stroke();
        escribirNumero(doc, formatNumber(amt), c.x + 3, y + 3, c.w - 6, true);
      });
      y += subH;

      // TOTAL DE LA OPERACIÓN
      const totLblW = cols.find(c => c.key === 'pct10').x - L;
      const totCol  = cols.find(c => c.key === 'pct10');
      const renglonTotal = (etiqueta, monto) => {
        doc.rect(L, y, totLblW, subH).fillColor(HIGHLIGHT_BG).fill();
        doc.rect(L, y, totLblW, subH).strokeColor(GR_MED).lineWidth(0.4).stroke();
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor(BK)
          .text(etiqueta, L + 4, y + 3, { width: totLblW - 8, align: 'right', lineBreak: false });

        doc.rect(totCol.x, y, totCol.w, subH).fillColor(HIGHLIGHT_BG).fill();
        doc.rect(totCol.x, y, totCol.w, subH).strokeColor(GR_MED).lineWidth(0.4).stroke();
        escribirNumero(doc, formatNumber(monto), totCol.x + 3, y + 3, totCol.w - 6, true);
        y += subH;
      };
      // ADAPTADO para farmacia: sin este renglón, el total no era la suma de los subtotales y nada lo explicaba.
      if (data.redondeo > 0) renglonTotal('REDONDEO:', -data.redondeo);
      renglonTotal('TOTAL DE LA OPERACIÓN:', data.totalOperacion);

      // LIQUIDACIÓN IVA
      const ivaH  = 13;
      const ivaW1 = Math.floor(W * 0.20);
      const ivaW2 = Math.floor(W * 0.12);
      const ivaW3 = Math.floor(W * 0.12);
      const ivaW4 = Math.floor(W * 0.20);
      const ivaW5 = W - ivaW1 - ivaW2 - ivaW3 - ivaW4;

      const ivaSegments = [
        { label: 'LIQUIDACIÓN IVA:', w: ivaW1, bold: true },
        { label: `(5%)`, w: ivaW2, bold: false },
        { label: formatNumber(data.iva5), w: ivaW3, bold: true, align: 'right' },
        { label: `(10%)  ${formatNumber(data.iva10)}`, w: ivaW4, bold: false },
        { label: `TOTAL IVA: ${formatNumber(data.totalIVA)}`, w: ivaW5, bold: true, align: 'right' },
      ];

      let ix = L;
      ivaSegments.forEach(seg => {
        doc.rect(ix, y, seg.w, ivaH).fillColor(HIGHLIGHT_BG).fill();
        doc.rect(ix, y, seg.w, ivaH).strokeColor(GR_MED).lineWidth(0.4).stroke();
        doc.font(seg.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5).fillColor(BK)
          .text(seg.label, ix + 4, y + 3, { width: seg.w - 8, align: seg.align || 'left', lineBreak: false });
        ix += seg.w;
      });
      y += ivaH + 8;

      // ════════════════════════════════════════════════════════════════════
      // SECCIÓN 4 — QR + CDC + LEYENDA
      // ════════════════════════════════════════════════════════════════════
      const qrSize = 75;
      // Usar la URL del QR extraída del XML; fallback por si no existe
      const urlQR = data.urlQR || `https://ekuatia.set.gov.py/consultas/qr?nVersion=150&Id=${data.cdc}`;
      const urlConsulta = data.urlConsultaBase || 'https://ekuatia.set.gov.py/consultas';

      try {
        const qrDataURL = await QRCode.toDataURL(urlQR, { width: 200, margin: 1 });
        const qrBuffer  = Buffer.from(qrDataURL.split(',')[1], 'base64');
        doc.image(qrBuffer, L, y, { width: qrSize, height: qrSize });
      } catch {
        doc.rect(L, y, qrSize, qrSize).strokeColor(GR_MED).lineWidth(0.4).stroke();
        doc.font('Helvetica').fontSize(6).fillColor(BK)
          .text('QR Code', L, y + qrSize / 2 - 3, { width: qrSize, align: 'center' });
      }

      const txX = L + qrSize + 10;
      const txW = W - qrSize - 10;

      doc.font('Helvetica').fontSize(8).fillColor(BK)
        .text(`Consulte la validez de esta ${template.docDisplayName} con el número de CDC impreso abajo en`, txX, y + 2, { width: txW });

      doc.font('Helvetica').fontSize(8).fillColor('#0066cc')
        .text(urlConsulta, txX, y + 14, { width: txW });

      // CDC formateado: espacio cada 4 caracteres, leyenda y valor en la misma línea
      const cdcFormatted = (data.cdc || '').match(/.{1,4}/g)?.join(' ') ?? data.cdc;
      doc.font('Helvetica').fontSize(8).fillColor(BK)
        .text('CDC: ', txX, y + 26, { width: txW, continued: true });
      doc.font('Helvetica-Bold').fontSize(9).fillColor(BK)
        .text(cdcFormatted, { width: txW, lineBreak: true });

      doc.font('Helvetica-Bold').fontSize(8).fillColor(BK)
        .text(
          'ESTE DOCUMENTO ES UNA REPRESENTACIÓN GRÁFICA DE UN DOCUMENTO ELECTRÓNICO (XML)',
          txX, y + 46, { width: txW }
        );

      y += qrSize + 8;

      // ── Nota de pie ──────────────────────────────────────────────────────
      hLine(doc, L, y, W, GR_MED, 0.5);
      y += 4;

      doc.font('Helvetica-Bold').fontSize(8).fillColor(BK)
        .text('Información de interés del facturador electrónico emisor', L, y, { width: W });
      y += 12;

      doc.font('Helvetica').fontSize(7.5).fillColor(BK)
        .text(
          'Si su documento electrónico presenta algún error, podrá solicitar la modificación dentro de las 72 horas siguientes de la emisión de este comprobante.',
          L, y, { width: W }
        );
      y += 20;

      hLine(doc, L, y, W, GR_MED, 0.5);

      const { start, count } = doc.bufferedPageRange();
      for (let i = 0; i < count; i++) {
        doc.switchToPage(start + i);
        if (marca) marcaDeAgua(doc, marca);
        doc.font('Helvetica').fontSize(7).fillColor(GR_DARK)
          .text(`Página ${i + 1} de ${count}`, L, LIMITE + 4, { width: W, align: 'center' });
      }

      doc.end();
      stream.on('finish', () => resolve(outputPath));
      stream.on('error', reject);

    } catch (err) {
      reject(err);
    }
  });
}

// ─── Generador PDF — formato Ticket ──────────────────────────────────────────

/**
 * Arma la lista de bloques a imprimir en el ticket (texto, filas de dos
 * columnas, separadores, logo y QR). Se recorre dos veces: una para medir
 * la altura total del documento y otra para dibujarlo.
 */
function buildTicketPlan(data, marca = null) {
  const plan = [];
  const push = (block) => plan.push(block);
  // ADAPTADO para farmacia: aviso de documento anulado, arriba y al pie.
  const aviso = { type: 'text', text: `*** ${marca} ***`, size: 12, font: TICKET_FONT_BOLD, align: 'center', gapBefore: 2, gapAfter: 4 };
  if (marca) push(aviso);

  push({ type: 'logo' });

  push({ type: 'text', text: data.nombreEmisor, size: 9, font: TICKET_FONT_BOLD, align: 'center' });
  if (data.direccionEmisor) {
    push({ type: 'text', text: data.direccionEmisor, size: TICKET_SIZE_SMALL, align: 'center' });
  }
  const contacto = [data.ciudadEmisor, data.telefonoEmisor ? `Tel: ${data.telefonoEmisor}` : '']
    .filter(Boolean).join(' - ');
  if (contacto) {
    push({ type: 'text', text: contacto, size: TICKET_SIZE_SMALL, align: 'center' });
  }
  push({ type: 'text', text: `RUC: ${data.rucEmisor}`, size: TICKET_SIZE_SMALL, align: 'center' });
  if (data.codigosActEco?.length) {
    push({ type: 'text', text: data.codigosActEco.join(', '), size: TICKET_SIZE_SMALL, align: 'center', gapAfter: 2 });
  }

  push({ type: 'hr' });
  push({ type: 'text', text: `KuDE de ${data.tipoDocumento}`, size: TICKET_SIZE, font: TICKET_FONT_BOLD, align: 'center' });
  push({ type: 'text', text: `Nro: ${data.serie}`, size: TICKET_SIZE, font: TICKET_FONT_BOLD, align: 'center' });
  push({ type: 'hr' });

  push({ type: 'text', text: `Timbrado: ${data.timbrado}   Vig: ${data.fechaInicioVigencia}`, size: TICKET_SIZE_SMALL });
  push({ type: 'text', text: `Fecha Emision: ${data.fechaEmision}`, size: TICKET_SIZE_SMALL });
  push({ type: 'text', text: `Cond. Venta: ${data.condicionVenta === '2' ? 'Credito' : 'Contado'}`, size: TICKET_SIZE_SMALL, gapAfter: 2 });

  push({ type: 'hr' });
  push({ type: 'text', text: 'CLIENTE', size: TICKET_SIZE_SMALL, font: TICKET_FONT_BOLD });
  push({ type: 'text', text: data.nombreReceptor || 'SIN NOMBRE', size: TICKET_SIZE_SMALL });
  if (data.rucReceptor) {
    push({ type: 'text', text: `RUC/CI: ${data.rucReceptor}`, size: TICKET_SIZE_SMALL });
  }
  if (data.direccionReceptor) {
    push({ type: 'text', text: data.direccionReceptor, size: TICKET_SIZE_SMALL, gapAfter: 2 });
  }

  push({ type: 'hr' });
  push({ type: 'text', text: 'DETALLE', size: TICKET_SIZE_SMALL, font: TICKET_FONT_BOLD, gapAfter: 1 });

  (data.items || []).forEach((item) => {
    const totalItem = (parseFloat(item.exentas) || 0) + (parseFloat(item.iva5) || 0) + (parseFloat(item.iva10) || 0);
    const desc = [item.codigo, item.descripcion].filter(Boolean).join(' ');
    push({ type: 'text', text: desc, size: TICKET_SIZE_SMALL });
    push({
      type: 'row',
      left: `  ${formatNumber(item.cantidad)} ${item.unidadMedida} x ${formatNumber(item.precioUnitario)}`,
      right: formatNumber(totalItem),
      size: TICKET_SIZE_SMALL,
      gapAfter: 1,
    });
  });

  push({ type: 'hr' });
  if (parseFloat(data.subExenta) > 0) {
    push({ type: 'row', left: 'Subtotal Exentas:', right: formatNumber(data.subExenta), size: TICKET_SIZE_SMALL });
  }
  if (parseFloat(data.sub5) > 0) {
    push({ type: 'row', left: 'Subtotal 5%:', right: formatNumber(data.sub5), size: TICKET_SIZE_SMALL });
  }
  if (parseFloat(data.sub10) > 0) {
    push({ type: 'row', left: 'Subtotal 10%:', right: formatNumber(data.sub10), size: TICKET_SIZE_SMALL });
  }
  if (data.redondeo > 0) {
    push({ type: 'row', left: 'REDONDEO:', right: formatNumber(-data.redondeo), size: TICKET_SIZE_SMALL });
  }
  const monedaLabel = !data.moneda || data.moneda === 'Guarani' ? 'Gs.' : data.moneda;
  push({ type: 'row', left: 'TOTAL A PAGAR:', right: `${monedaLabel} ${formatNumber(data.totalOperacion)}`, size: TICKET_SIZE, font: TICKET_FONT_BOLD, gapAfter: 2 });

  push({ type: 'hr' });
  if (parseFloat(data.iva5) > 0) {
    push({ type: 'row', left: 'Liq. IVA 5%:', right: formatNumber(data.iva5), size: TICKET_SIZE_SMALL });
  }
  if (parseFloat(data.iva10) > 0) {
    push({ type: 'row', left: 'Liq. IVA 10%:', right: formatNumber(data.iva10), size: TICKET_SIZE_SMALL });
  }
  push({ type: 'row', left: 'Total IVA:', right: formatNumber(data.totalIVA), size: TICKET_SIZE_SMALL, gapAfter: 3 });

  push({ type: 'hr' });
  push({ type: 'qr', size: Math.min(120, TICKET_CONTENT_WIDTH), gapAfter: 3 });

  const cdcFormatted = (data.cdc || '').match(/.{1,4}/g)?.join(' ') ?? data.cdc;
  push({ type: 'text', text: 'CDC:', size: TICKET_SIZE_SMALL, font: TICKET_FONT_BOLD, align: 'center' });
  push({ type: 'text', text: cdcFormatted, size: TICKET_SIZE_SMALL, align: 'center', gapAfter: 2 });
  push({ type: 'text', text: `Consulte en: ${data.urlConsultaBase || 'https://ekuatia.set.gov.py/consultas'}`, size: TICKET_SIZE_SMALL - 1, align: 'center', gapAfter: 2 });

  push({ type: 'hr' });
  push({ type: 'text', text: 'ESTE DOCUMENTO ES UNA REPRESENTACION GRAFICA DE UN DOCUMENTO ELECTRONICO (XML)', size: TICKET_SIZE_SMALL - 1, align: 'center' });
  if (marca) push(aviso);

  return plan;
}

/**
 * Suma la altura total que va a ocupar el plan del ticket, usando un
 * documento PDFKit descartable (nunca se escribe a disco) solo para medir
 * texto con las mismas fuentes/anchos que se usaran al dibujar de verdad.
 */
function measureTicketPlan(measurer, plan, hasLogo) {
  let total = 0;
  for (const block of plan) {
    total += block.gapBefore || 0;
    if (block.type === 'logo') {
      if (hasLogo) total += TICKET_LOGO_MAX_H + 4;
    } else if (block.type === 'text') {
      measurer.font(block.font || TICKET_FONT).fontSize(block.size || TICKET_SIZE);
      total += measurer.heightOfString(block.text || '', { width: TICKET_CONTENT_WIDTH, align: block.align || 'left' });
    } else if (block.type === 'row') {
      total += (block.size || TICKET_SIZE) * 1.35;
    } else if (block.type === 'hr') {
      total += 6;
    } else if (block.type === 'space') {
      total += block.h || 0;
    } else if (block.type === 'qr') {
      total += block.size || 100;
    }
    total += block.gapAfter || 0;
  }
  return total;
}

/**
 * Dibuja el plan del ticket en el documento PDFKit final, ya dimensionado
 * con la altura exacta calculada por measureTicketPlan.
 */
function renderTicketPlan(doc, plan, logoFilePath) {
  const x = TICKET_MARGIN;
  const w = TICKET_CONTENT_WIDTH;
  let y = TICKET_MARGIN;

  for (const block of plan) {
    y += block.gapBefore || 0;

    if (block.type === 'logo') {
      if (logoFilePath) {
        try {
          const imgW = Math.min(TICKET_LOGO_MAX_H * 2, w);
          doc.image(logoFilePath, x + (w - imgW) / 2, y, { fit: [imgW, TICKET_LOGO_MAX_H], align: 'center' });
          y += TICKET_LOGO_MAX_H + 4;
        } catch {
          // Si el logo no se puede renderizar, se omite sin interrumpir el ticket.
        }
      }
    } else if (block.type === 'text') {
      doc.font(block.font || TICKET_FONT).fontSize(block.size || TICKET_SIZE).fillColor('#000000');
      const h = doc.heightOfString(block.text || '', { width: w, align: block.align || 'left' });
      doc.text(block.text || '', x, y, { width: w, align: block.align || 'left' });
      y += h;
    } else if (block.type === 'row') {
      const size = block.size || TICKET_SIZE;
      doc.font(block.font || TICKET_FONT).fontSize(size).fillColor('#000000');
      doc.text(block.left || '', x, y, { width: w, align: 'left', lineBreak: false });
      doc.text(block.right || '', x, y, { width: w, align: 'right', lineBreak: false });
      y += size * 1.35;
    } else if (block.type === 'hr') {
      doc.moveTo(x, y + 2).lineTo(x + w, y + 2).strokeColor('#000000').lineWidth(0.5).stroke();
      y += 6;
    } else if (block.type === 'space') {
      y += block.h || 0;
    } else if (block.type === 'qr') {
      const size = block.size || 100;
      const qx = x + (w - size) / 2;
      if (block.qrBuffer) {
        doc.image(block.qrBuffer, qx, y, { width: size, height: size });
      } else {
        doc.rect(qx, y, size, size).strokeColor('#000000').lineWidth(0.5).stroke();
        doc.font(TICKET_FONT).fontSize(TICKET_SIZE_SMALL)
          .text('QR', qx, y + size / 2 - 4, { width: size, align: 'center' });
      }
      y += size;
    }

    y += block.gapAfter || 0;
  }
}

async function generateTicketPDF(data, outputPath, logoPath, marca = null) {
  const plan = buildTicketPlan(data, marca);

  const urlQR = data.urlQR || `https://ekuatia.set.gov.py/consultas/qr?nVersion=150&Id=${data.cdc}`;
  let qrBuffer = null;
  try {
    const qrDataURL = await QRCode.toDataURL(urlQR, { width: 240, margin: 1 });
    qrBuffer = Buffer.from(qrDataURL.split(',')[1], 'base64');
  } catch {
    qrBuffer = null;
  }
  plan.forEach((block) => {
    if (block.type === 'qr') block.qrBuffer = qrBuffer;
  });

  const logoFilePath = resolveExistingPath(logoPath);

  // Pase de medicion (documento descartable, no se escribe a ningun archivo).
  const measurer = new PDFDocument({
    size: [TICKET_PAGE_WIDTH, 200],
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
  });
  measurer.pipe(new PassThrough());
  const contentHeight = measureTicketPlan(measurer, plan, Boolean(logoFilePath));
  measurer.end();

  const pageHeight = Math.max(contentHeight + TICKET_MARGIN * 2, 150);

  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: [TICKET_PAGE_WIDTH, pageHeight],
        margins: { top: TICKET_MARGIN, bottom: TICKET_MARGIN, left: TICKET_MARGIN, right: TICKET_MARGIN },
      });

      const stream = fs.createWriteStream(outputPath);
      doc.pipe(stream);

      renderTicketPlan(doc, plan, logoFilePath);

      doc.end();
      stream.on('finish', () => resolve(outputPath));
      stream.on('error', reject);
    } catch (err) {
      reject(err);
    }
  });
}

// ─── Función principal exportada ─────────────────────────────────────────────

// ADAPTADO para farmacia: `marca` («ANULADA» o «ANULACIÓN EN TRÁMITE») para la reimpresión de lo que ya no vale.
async function generateKuDE(xmlInput, outputPath, logoPath = null, formato = 'A4', marca = null) {
  let xmlContent;
  if (fs.existsSync(xmlInput)) {
    xmlContent = fs.readFileSync(xmlInput, 'utf-8');
  } else {
    xmlContent = xmlInput;
  }
  const data = await parseXML(xmlContent);

  if (String(formato).trim() === 'Ticket') {
    await generateTicketPDF(data, outputPath, logoPath, marca);
  } else {
    await generatePDF(data, outputPath, logoPath, marca);
  }

  return outputPath;
}

export { generateKuDE, parseXML };