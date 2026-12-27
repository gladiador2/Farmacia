import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scryptAsync = promisify(scrypt) as (
    password: string | Buffer,
    salt: string | Buffer,
    keylen: number
) => Promise<Buffer>

const SALT_BYTES = 16
const CLAVE_BYTES = 64
const CODIFICACION = 'scrypt$16384$8$1'

export function generarClave(): string {
    return randomBytes(32).toString('base64url')
}

export function validarClave(clave: string, usuario: string): boolean {
    return clave.length >= 10 && clave.length <= 128 && clave !== usuario
}

export async function hashearClave(clave: string): Promise<string> {
    const salt = randomBytes(SALT_BYTES)
    const hash = await scryptAsync(clave, salt, CLAVE_BYTES)
    return `${CODIFICACION}$${salt.toString('base64url')}$${hash.toString('base64url')}`
}

export async function verificarClave(clave: string, hashAlmacenado: string): Promise<boolean> {
    const partes = hashAlmacenado.split('$')
    if (partes.length !== 6) return false
    if (partes[0] !== 'scrypt' || partes[1] !== '16384' || partes[2] !== '8' || partes[3] !== '1') return false
    const salt = Buffer.from(partes[4], 'base64url')
    const hash = Buffer.from(partes[5], 'base64url')
    if (hash.length !== CLAVE_BYTES) return false
    const resultado = await scryptAsync(clave, salt, CLAVE_BYTES)
    return timingSafeEqual(resultado, hash)
}
