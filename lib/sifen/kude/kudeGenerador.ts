// @ts-nocheck
// Generador de KUDE del backend viejo (services/KudeGenerador.js), movido sin cambios de lógica.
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
  const gOpeDE       = val(DE['gOpeDE']);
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

    return {
      codigo:          val(item['dCodInt']       || ['']),
      descripcion:     val(item['dDesProSer']    || ['']),
      unidadMedida:    val(item['dDesUniMed']    || ['UNI']),
      cantidad:        val(item['dCantProSer']   || ['1']),
      precioUnitario:  val(gValorItem['dPUniProSer'] || ['0']),
      descuento:       val(gValorResta['dDescItem']  || ['0']),
      exentas: tasaIVA === '0' ? totOpe : 0,
      iva5:    tasaIVA === '5' ? totOpe : 0,
      iva10:   tasaIVA === '10' ? totOpe : 0,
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

  // Fecha firma (para hora de emisión)
  const dFecFirma = val(gOpeDE?.['dFecFirma'] || val(DE['dFecFirma'] || ['']));
  const horaFirma = dFecFirma ? dFecFirma.split('T')[1] : '';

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
    fechaEmision:       formatDateTime(val(gDatGralOpe['dFeEmiDE']), horaFirma),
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

/**
 * Línea horizontal fina
 */
function hLine(doc, x, y, w, color = '#cccccc', lw = 0.4) {
  doc.save();
  doc.moveTo(x, y).lineTo(x + w, y).strokeColor(color).lineWidth(lw).stroke();
  doc.restore();
}

// ─── Generador PDF ───────────────────────────────────────────────────────────

async function generatePDF(data, outputPath, logoPath) {
  return new Promise(async (resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margins: { top: 20, bottom: 20, left: 20, right: 20 },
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

      // ════════════════════════════════════════════════════════════════════
      // SECCIÓN 1 — ENCABEZADO
      // Layout: izquierda (60%) emisor | derecha (40%) tipo doc + número
      // Borde externo fino alrededor de todo el bloque
      // ════════════════════════════════════════════════════════════════════
      // ── Título superior: "KuDE de [Tipo de Documento]" ─────────────────
      const kudeTitle = `KuDE de ${template.docDisplayName}`;
      doc.font('Helvetica-Bold').fontSize(12).fillColor(BK)
        .text(kudeTitle, L, y, { width: W, align: 'center' });
      y += 10;

      const leftPct  = 0.58;
      const leftW    = Math.floor(W * leftPct);
      const rightW   = W - leftW;
      const rightX   = L + leftW;

      // ── Calcular altura dinámica según actividades económicas ──────────
      // Mostrar solo los códigos (ej: 47300, 10103, 46301)
      const actLines    = data.codigosActEco?.length ? data.codigosActEco : (data.actividadesEconomicas || []);
      const actFontSize = 7.5;
      const actColW     = leftW - 16;   // ancho disponible para texto de actividades

      // Estimación de líneas reales por actividad (Helvetica 7.5pt ≈ 0.52px/char)
      const charsPerLine = Math.floor(actColW / (actFontSize * 0.52));
      const actLinesRendered = actLines.reduce((sum, act) => {
        return sum + Math.ceil(act.length / charsPerLine);
      }, 0);
      const actLineH = actFontSize * 1.4;   // interlineado real

      // altura bloque izquierdo:
      //   padding(10) + nombre(16) + 6 datos(10ea) + label actividades(13) + líneas + padding(8)
      const leftH  = 10 + 16 + 6 * 10 + (actLines.length > 0 ? 13 + actLinesRendered * actLineH + 4 : 0) + 8;
      // altura bloque derecho fija
      const rightH = 100;
      const hdrH   = Math.max(leftH, rightH);

      // Borde externo del encabezado completo
      doc.rect(L, y, W, hdrH).strokeColor(GR_DARK).lineWidth(0.6).stroke();

      // Línea vertical divisoria
      doc.moveTo(rightX, y).lineTo(rightX, y + hdrH)
        .strokeColor(GR_MED).lineWidth(0.5).stroke();

      // ── Izquierda: datos del emisor (con clip para no invadir bloque derecho) ──
      doc.save();
      doc.rect(L, y, leftW, hdrH).clip();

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

      doc.font('Helvetica-Bold').fontSize(10).fillColor(BK)
        .text(data.nombreEmisor, emisorTextX, ey, { width: emisorTextW });
      ey += 16;

      doc.font('Helvetica').fontSize(8).fillColor(BK);
      const emisorData = [
        data.direccionEmisor,
        `Ciudad: ${data.ciudadEmisor}`,
        `Teléfono: ${data.telefonoEmisor}`,
        `Email: ${data.emailEmisor}`,
      ];
      emisorData.forEach(line => {
        doc.text(line, emisorInfoX, ey, { width: emisorInfoW, lineBreak: false });
        ey += 10;
      });

      // Actividades económicas — una por línea, con wrap automático
      if (actLines.length > 0) {
        ey += 3;
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor(BK)
          .text('Actividad económica:', L + 8, ey, { width: leftW - 16, lineBreak: false });
        ey += 12;
        doc.font('Helvetica').fontSize(actFontSize).fillColor(BK);
        actLines.forEach(act => {
          // Dibuja con wrap; avanzar ey según las líneas que ocupe
          const linesUsed = Math.max(1, Math.ceil(act.length / charsPerLine));
          doc.text(act, L + 8, ey, { width: leftW - 16, lineBreak: true });
          ey += linesUsed * actLineH;
        });
      }

      doc.restore(); // fin del clip del bloque izquierdo

      // ── Derecha: tipo de documento y número ──────────────────────────
      // Sub-bloque superior gris claro: RUC, Timbrado, Fecha vigencia
      const topInfoH = 46;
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

      doc.font('Helvetica-Bold').fontSize(14).fillColor(BK)
        .text(template.docTitle, rightX + 6, botY + 12, { width: rightW - 12, align: 'center' });

      doc.font('Helvetica').fontSize(16).fillColor(BK)
        .text(data.serie, rightX + 6, botY + 34, { width: rightW - 12, align: 'center' });

      y += hdrH + 2;

      // ════════════════════════════════════════════════════════════════════
      // SECCIÓN 2 — DATOS DE LA OPERACIÓN Y DEL RECEPTOR
      // Dos columnas iguales con borde externo y divisor central
      // ════════════════════════════════════════════════════════════════════
      const col2W   = Math.floor(W / 2);
      const lineGap = 11;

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

      const maxRows = Math.max(opRows.length, recRows.length);
      const secH    = 10 + maxRows * lineGap + 6;

      // Borde externo
      doc.rect(L, y, W, secH).strokeColor(GR_DARK).lineWidth(0.6).stroke();
      // Divisor central
      doc.moveTo(L + col2W, y).lineTo(L + col2W, y + secH)
        .strokeColor(GR_MED).lineWidth(0.4).stroke();

      let ly = y + 8;
      doc.font('Helvetica').fontSize(7.5).fillColor(BK);
      opRows.forEach(([label, value]) => {
        doc.font('Helvetica').text(`${label}  `, L + 6, ly, { continued: true, width: col2W - 12 });
        doc.font('Helvetica-Bold').text(value, { width: col2W - 12, lineBreak: false });
        ly += lineGap;
      });

      let ry = y + 8;
      recRows.forEach(([label, value]) => {
        doc.font('Helvetica').text(`${label}  `, L + col2W + 6, ry, { continued: true, width: col2W - 12 });
        doc.font('Helvetica-Bold').text(value, { width: col2W - 12, lineBreak: false });
        ry += lineGap;
      });

      y += secH + 2;

      // ════════════════════════════════════════════════════════════════════
      // SECCIÓN 3 — TABLA DE ÍTEMS
      // ════════════════════════════════════════════════════════════════════

      const cols = [
        { key: 'cod',    label: 'Cod',               pct: 0.11, align: 'center' },
        { key: 'desc',   label: 'Descripción',        pct: 0.29, align: 'left'   },
        { key: 'um',     label: 'Unidad de\nmedida',  pct: 0.07, align: 'center' },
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

      // Fila superior: "Valor de Venta" sobre las 3 últimas columnas
      const vvH = 12;
      // Celda vacía sobre las primeras columnas
      doc.rect(L, y, otherW, vvH).strokeColor(GR_MED).lineWidth(0.4).stroke();
      // Celda "Valor de Venta"
      doc.rect(vvStartX, y, vvW, vvH).fillColor(HIGHLIGHT_BG).fill();
      doc.rect(vvStartX, y, vvW, vvH).strokeColor(GR_MED).lineWidth(0.4).stroke();
      doc.font('Helvetica-Bold').fontSize(7).fillColor(BK)
        .text('Valor de Venta', vvStartX, y + 2, { width: vvW, align: 'center', lineBreak: false });
      y += vvH;

      // Fila de encabezados de columna
      const thH = 20;
      cols.forEach(c => {
        doc.rect(c.x, y, c.w, thH).fillColor(HIGHLIGHT_BG).fill();
        doc.rect(c.x, y, c.w, thH).strokeColor(GR_MED).lineWidth(0.4).stroke();
        doc.font('Helvetica-Bold').fontSize(7).fillColor(BK)
          .text(c.label, c.x + 3, y + 3, { width: c.w - 6, align: 'center', lineBreak: true });
      });
      y += thH;

      // Filas de datos
      const minRows = Math.max(19, data.items.length);
      const rowH    = 16;

      for (let i = 0; i < minRows; i++) {
        const item    = data.items[i];
        const rowBg   = WH;   // fondo blanco uniforme, igual que la referencia

        const rowData = item ? {
          cod:    item.codigo,
          desc:   item.descripcion,
          um:     item.unidadMedida,
          cant:   formatNumber(item.cantidad),
          precio: formatNumber(item.precioUnitario),
          desc2:  formatNumber(item.descuento),
          exenta: formatNumber(item.exentas),
          pct5:   formatNumber(item.iva5),
          pct10:  formatNumber(item.iva10),
        } : {};

        cols.forEach(c => {
          // Fondo
          doc.rect(c.x, y, c.w, rowH).fillColor(rowBg).fill();
          // Sólo borde inferior y líneas verticales (estilo limpio como la referencia)
          doc.rect(c.x, y, c.w, rowH).strokeColor(GR_MED).lineWidth(0.4).stroke();
          if (rowData[c.key] !== undefined && rowData[c.key] !== '') {
            doc.font('Helvetica').fontSize(7.5).fillColor(BK)
              .text(String(rowData[c.key]), c.x + 3, y + 4, {
                width: c.w - 6, align: c.align, lineBreak: false,
              });
          }
        });
        y += rowH;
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
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor(BK)
          .text(formatNumber(amt), c.x + 3, y + 3, { width: c.w - 6, align: 'right', lineBreak: false });
      });
      y += subH;

      // TOTAL DE LA OPERACIÓN
      const totLblW = cols.find(c => c.key === 'pct10').x - L;
      const totCol  = cols.find(c => c.key === 'pct10');
      doc.rect(L, y, totLblW, subH).fillColor(HIGHLIGHT_BG).fill();
      doc.rect(L, y, totLblW, subH).strokeColor(GR_MED).lineWidth(0.4).stroke();
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(BK)
        .text('TOTAL DE LA OPERACIÓN:', L + 4, y + 3, { width: totLblW - 8, align: 'right', lineBreak: false });

      doc.rect(totCol.x, y, totCol.w, subH).fillColor(HIGHLIGHT_BG).fill();
      doc.rect(totCol.x, y, totCol.w, subH).strokeColor(GR_MED).lineWidth(0.4).stroke();
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(BK)
        .text(formatNumber(data.totalOperacion), totCol.x + 3, y + 3, { width: totCol.w - 6, align: 'right', lineBreak: false });
      y += subH;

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
      y += 6;

      doc.font('Helvetica').fontSize(7).fillColor(GR_DARK)
        .text('Página 1 de 1', L, y, { width: W, align: 'center' });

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
function buildTicketPlan(data) {
  const plan = [];
  const push = (block) => plan.push(block);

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

async function generateTicketPDF(data, outputPath, logoPath) {
  const plan = buildTicketPlan(data);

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

async function generateKuDE(xmlInput, outputPath, logoPath = null, formato = 'A4') {
  let xmlContent;
  if (fs.existsSync(xmlInput)) {
    xmlContent = fs.readFileSync(xmlInput, 'utf-8');
  } else {
    xmlContent = xmlInput;
  }
  const data = await parseXML(xmlContent);

  if (String(formato).trim() === 'Ticket') {
    await generateTicketPDF(data, outputPath, logoPath);
  } else {
    await generatePDF(data, outputPath, logoPath);
  }

  return outputPath;
}

export { generateKuDE, parseXML };