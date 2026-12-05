// File checks run before a contract document is used (spec M09-R01, M26-R01).
//
// These are structural checks, not an antivirus engine: the declared type must
// match the file's signature, password-protected PDFs are rejected, Office
// files carrying macros are rejected, and the EICAR test signature is caught
// so the quarantine path can be exercised. A commercial scanner can be added
// behind scanFile() without changing callers.

export type ScanResult =
  | { status: 'clean'; detail: string }
  | { status: 'rejected'; detail: string }
  | { status: 'infected'; detail: string }

export const MAX_BYTES = 50 * 1024 * 1024

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'

function startsWith(bytes: Uint8Array, sig: number[]): boolean {
  return sig.every((b, i) => bytes[i] === b)
}

function contains(bytes: Uint8Array, needle: string): boolean {
  // latin1 keeps a 1:1 byte mapping, so byte patterns survive decoding.
  return new TextDecoder('latin1').decode(bytes).includes(needle)
}

export function scanFile(bytes: Uint8Array, mime: string): ScanResult {
  if (bytes.byteLength === 0) return { status: 'rejected', detail: 'The file is empty.' }
  if (bytes.byteLength > MAX_BYTES) {
    return { status: 'rejected', detail: 'The file is larger than the 50 MB limit.' }
  }
  if (contains(bytes, EICAR)) {
    return { status: 'infected', detail: 'Malware test signature found. The file is quarantined.' }
  }

  const zip = [0x50, 0x4b, 0x03, 0x04]
  switch (mime) {
    case 'application/pdf':
      if (!startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
        return { status: 'rejected', detail: 'This is not a valid PDF.' }
      }
      if (contains(bytes, '/Encrypt')) {
        return { status: 'rejected', detail: 'The PDF is password-protected. Remove the password and re-upload.' }
      }
      if (contains(bytes, '/JavaScript') || contains(bytes, '/Launch')) {
        return { status: 'rejected', detail: 'The PDF contains active content (scripts or launch actions).' }
      }
      break
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
      if (!startsWith(bytes, zip)) return { status: 'rejected', detail: 'This is not a valid Office file.' }
      if (contains(bytes, 'vbaProject.bin')) {
        return { status: 'rejected', detail: 'The file contains macros. Save it without macros and re-upload.' }
      }
      if (contains(bytes, 'EncryptedPackage')) {
        return { status: 'rejected', detail: 'The file is password-protected. Remove the password and re-upload.' }
      }
      break
    case 'image/png':
      if (!startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return { status: 'rejected', detail: 'This is not a valid PNG.' }
      break
    case 'image/jpeg':
      if (!startsWith(bytes, [0xff, 0xd8, 0xff])) return { status: 'rejected', detail: 'This is not a valid JPEG.' }
      break
    case 'text/csv':
      if (bytes.subarray(0, 8192).includes(0)) return { status: 'rejected', detail: 'This is not a text CSV file.' }
      break
    default:
      return { status: 'rejected', detail: 'This file type is not accepted.' }
  }
  return { status: 'clean', detail: 'Passed file checks (type, encryption, macros, test signature).' }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}
