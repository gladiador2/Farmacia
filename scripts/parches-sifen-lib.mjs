// Cambios propios sobre las librerias facturacionelectronicapy-* (§16.3). Sin consola y sin terminar el proceso:
// la usan la linea de comandos (scripts/aplicar-parches-sifen.mjs) y el backend (src/sifen/parches.ts).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Versiones contra las que se probo cada cambio. Otra version no es un error: solo se avisa.
// facturacionelectronicapy-xmlsign NO esta en la lista a proposito: el cambio que se le habia
// hecho a mano (dist/XMLDsig.js) no tiene efecto, porque la libreria no carga ese archivo
// (dist/index.js usa XMLDsigJava.js y XMLDsigNode.js). Ver parches-librerias/LEEME.md.
export const VERSIONES_PROBADAS = {
    'facturacionelectronicapy-setapi': ['1.0.34', '1.0.38'],
    'facturacionelectronicapy-qrgen': ['1.0.9'],
};

const QUITAR_DECLARACION = ".replace(/^\\uFEFF/, '').replace(/^\\s*<\\?xml[^>]*\\?>\\s*/i, '');";

/**
 * Cada cambio:
 *  - buscar / reemplazo: texto exacto (una sola linea).
 *  - o bien patron / reemplazoPatron / yaAplicado: expresiones regulares, para cambios que agregan una linea.
 *  - veces: cuantas veces debe aparecer.
 *  - obligatorio: si es false, que no se encuentre solo genera un aviso.
 */
export const CAMBIOS = [
    // --- setapi: IMPRESCINDIBLE. El original quita la primera LINEA del XML para sacar la
    // declaracion <?xml ...?>. Este backend manda el XML en una sola linea, asi que el
    // original borra el documento entero y SIFEN recibe <xDE></xDE>.
    {
        paquete: 'facturacionelectronicapy-setapi', archivo: 'dist/SET.js', id: 'setapi-recibe',
        obligatorio: true, veces: 1,
        buscar: 'xml = xml.split("\\n").slice(1).join("\\n"); //Retirar <xml>',
        reemplazo: 'xml = xml' + QUITAR_DECLARACION,
    },
    {
        paquete: 'facturacionelectronicapy-setapi', archivo: 'dist/SET.js', id: 'setapi-recibeLote',
        obligatorio: true, veces: 1,
        buscar: 'const xml = xmls[i].split("\\n").slice(1).join("\\n"); //Retirar xml',
        reemplazo: 'const xml = xmls[i]' + QUITAR_DECLARACION,
    },
    {
        // Solo diagnostico: imprime la pagina HTML que devuelve SIFEN cuando responde "BIG-IP logout page".
        paquete: 'facturacionelectronicapy-setapi', archivo: 'dist/SET.js', id: 'setapi-log-bigip',
        obligatorio: false, veces: 1,
        buscar: '//console.log("setApi - recibe " + respuestaSuccess.data);\n                                //imprimir log solo si hay posible error\n                                if (defaultConfig.debug === true) {\n                                    console.log("recibe. response", respuestaSuccess.data);',
        reemplazo: 'console.log("setApi - recibe " + respuestaSuccess.data);\n                                //imprimir log solo si hay posible error\n                                if (defaultConfig.debug === true) {\n                                    console.log("recibe. response", respuestaSuccess.data);',
    },

    // --- qrgen: defensivo. Evita "undefined" en el hash si el CSC llega vacio.
    {
        paquete: 'facturacionelectronicapy-qrgen', archivo: 'dist/QRGen.js', id: 'qrgen-hash',
        obligatorio: false, veces: 1,
        buscar: 'let valueHashed = sha256_1.default(valueForHash + CSC);',
        reemplazo: 'const valueHashed = sha256_1.default(valueForHash + (CSC || "")).toString();',
    },
];

function contar(texto, fragmento) {
    return texto.split(fragmento).length - 1;
}

/**
 * Cuenta cuantas veces falta aplicar el cambio y cuantas ya esta aplicado. Si un texto esta
 * contenido en el otro (por ejemplo, el cambio solo quita "//" de un comentario), cada aparicion
 * del texto largo tambien contiene al corto: se descuenta para no contar dos veces.
 */
function contarEstado(contenido, buscar, reemplazo) {
    const nBuscar = contar(contenido, buscar);
    const nReemplazo = contar(contenido, reemplazo);
    if (buscar.includes(reemplazo)) {
        return { pendientes: nBuscar, aplicados: nReemplazo - nBuscar * contar(buscar, reemplazo) };
    }
    if (reemplazo.includes(buscar)) {
        return { pendientes: nBuscar - nReemplazo * contar(reemplazo, buscar), aplicados: nReemplazo };
    }
    return { pendientes: nBuscar, aplicados: nReemplazo };
}

/** Devuelve el texto con el fin de linea que usa el archivo (LF o CRLF). */
function conFinDeLinea(fragmento, contenido) {
    return contenido.includes('\r\n') ? fragmento.replace(/\r?\n/g, '\r\n') : fragmento;
}

/**
 * Aplica (o solo verifica) los cambios sobre <raiz>/node_modules.
 * @param {string} raiz
 * @param {{ soloVerificar: boolean }} opciones
 * @returns {{ resultados: Array<{paquete: string, archivo: string, cambio: string, obligatorio: boolean, estado: string}>, faltanObligatorios: number }}
 */
export function aplicarParches(raiz, { soloVerificar }) {
    const resultados = [];
    let faltanObligatorios = 0;
    const contenidos = new Map();
    const modificados = new Set();

    for (const cambio of CAMBIOS) {
        const dirPaquete = path.join(raiz, 'node_modules', cambio.paquete);
        const rutaArchivo = path.join(dirPaquete, cambio.archivo);
        const fila = { paquete: cambio.paquete.replace('facturacionelectronicapy-', ''), archivo: cambio.archivo, cambio: cambio.id, obligatorio: cambio.obligatorio, estado: '' };
        resultados.push(fila);

        if (!existsSync(dirPaquete)) {
            fila.estado = 'paquete no instalado (se omite)';
            continue;
        }
        if (!existsSync(rutaArchivo)) {
            fila.estado = 'ARCHIVO NO ENCONTRADO';
            if (cambio.obligatorio) faltanObligatorios += 1;
            continue;
        }

        if (!contenidos.has(rutaArchivo)) contenidos.set(rutaArchivo, readFileSync(rutaArchivo, 'utf8'));
        let contenido = contenidos.get(rutaArchivo);

        let pendientes;
        let aplicados;
        if (cambio.patron) {
            pendientes = cambio.patron.test(contenido) ? 1 : 0;
            aplicados = cambio.yaAplicado.test(contenido) ? 1 : 0;
        } else {
            ({ pendientes, aplicados } = contarEstado(
                contenido,
                conFinDeLinea(cambio.buscar, contenido),
                conFinDeLinea(cambio.reemplazo, contenido),
            ));
        }

        if (pendientes === 0 && aplicados >= cambio.veces) {
            fila.estado = 'ya aplicado';
            continue;
        }
        if (pendientes === 0) {
            fila.estado = cambio.obligatorio
                ? 'NO ENCONTRADO: la libreria cambio, revisar a mano'
                : 'no encontrado (opcional, se omite)';
            if (cambio.obligatorio) faltanObligatorios += 1;
            continue;
        }
        if (pendientes + aplicados !== cambio.veces) {
            fila.estado = `CANTIDAD INESPERADA: ${pendientes} pendiente(s) + ${aplicados} aplicado(s), se esperaban ${cambio.veces}`;
            if (cambio.obligatorio) faltanObligatorios += 1;
            continue;
        }
        if (soloVerificar) {
            fila.estado = 'FALTA APLICAR';
            if (cambio.obligatorio) faltanObligatorios += 1;
            continue;
        }

        contenido = cambio.patron
            ? contenido.replace(cambio.patron, cambio.reemplazoPatron)
            : contenido.split(conFinDeLinea(cambio.buscar, contenido)).join(conFinDeLinea(cambio.reemplazo, contenido));
        contenidos.set(rutaArchivo, contenido);
        modificados.add(rutaArchivo);
        fila.estado = 'aplicado ahora';
    }

    if (!soloVerificar) {
        for (const rutaArchivo of modificados) writeFileSync(rutaArchivo, contenidos.get(rutaArchivo), 'utf8');
    }

    return { resultados, faltanObligatorios };
}

/** Un aviso por paquete instalado cuya version no esta en VERSIONES_PROBADAS. */
export function avisosDeVersion(raiz) {
    const avisos = [];
    for (const [paquete, probadas] of Object.entries(VERSIONES_PROBADAS)) {
        const rutaPackage = path.join(raiz, 'node_modules', paquete, 'package.json');
        if (!existsSync(rutaPackage)) continue;
        const version = JSON.parse(readFileSync(rutaPackage, 'utf8')).version;
        if (!probadas.includes(version)) {
            avisos.push(`${paquete}@${version} no esta en la lista de versiones probadas (${probadas.join(', ')}). Revisar parches-librerias/LEEME.md.`);
        }
    }
    return avisos;
}
