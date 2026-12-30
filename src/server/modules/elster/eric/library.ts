import { existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Kept free of bun:ffi, so that the server itself never loads it. */
export const libraryName = process.platform === 'win32' ? 'ericapi.dll' : process.platform === 'darwin' ? 'libericapi.dylib' : 'libericapi.so'

/** Accepts the library file, its folder, or the unpacked package above it. */
export function findLibrary(path: string): string | null {
  if (!path || !existsSync(path)) return null
  if (statSync(path).isFile()) return path.endsWith(libraryName) ? dirname(path) : null
  return [path, join(path, 'lib'), join(path, 'dll')].find((dir) => existsSync(join(dir, libraryName))) ?? null
}

/** Before this version the central function had one more argument; calling it would crash. */
export const oldestMajor = 44
/** "44.1.6.0" out of the version XML. */
export const parseVersion = (xml: string): string | null => {
  const text = xml.match(/ericapi[\s\S]*?<Produktversion>\s*([\d.,\s]+?)\s*</)?.[1] ?? xml.match(/(\d+(?:[.,]\s*\d+){2,3})/)?.[1]
  return text ? text.split(/[.,]\s*/).join('.') : null
}

export interface EricJob {
  /** Folder of the library. */
  dir: string
  /** Folder for ERiC's own log. */
  log: string
  action: 'version' | 'certificate' | 'check' | 'preview' | 'send'
  xml?: string
  /** Data type version, e.g. UStVA_2026. */
  plugin?: string
  certificate?: string
  pin?: string
  /** Where the protocol goes. */
  pdf?: string
}
export interface EricReply {
  code: number
  message: string
  /** XML with the versions of all libraries. */
  version: string
  result?: string
  server?: string
  certificate?: string
}
export const replyMark = '@@ERIC-REPLY@@'
