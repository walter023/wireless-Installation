import path from 'node:path';
import { extractZipEntries, InvalidAppPackageError } from './zip.js';

export interface ParsedApkMetadata {
  platform: 'android';
  appName: string;
  bundleId: string;
  version: string;
  buildNumber: string | null;
  minOsVersion: string | null;
  targetSdk: string | null;
}

const RES_STRING_POOL_TYPE = 0x0001;
const RES_TABLE_TYPE = 0x0002;
const RES_XML_TYPE = 0x0003;
const RES_XML_START_ELEMENT_TYPE = 0x0102;
const RES_XML_RESOURCE_MAP_TYPE = 0x0180;
const RES_TABLE_PACKAGE_TYPE = 0x0200;
const RES_TABLE_TYPE_TYPE = 0x0201;

const UTF8_FLAG = 1 << 8;

const TYPE_REFERENCE = 0x01;
const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;

const ATTR_LABEL = 0x01010001;
const ATTR_MIN_SDK = 0x0101020c;
const ATTR_VERSION_CODE = 0x0101021b;
const ATTR_VERSION_NAME = 0x0101021c;
const ATTR_TARGET_SDK = 0x01010270;

const TYPE_FLAG_SPARSE = 0x01;
const TYPE_FLAG_OFFSET16 = 0x02;
const ENTRY_FLAG_COMPLEX = 0x0001;
const ENTRY_FLAG_COMPACT = 0x0008;

function readUtf8Length(buf: Buffer, offset: number): [number, number] {
  const first = buf.readUInt8(offset);
  if ((first & 0x80) === 0) {
    return [first, offset + 1];
  }
  const second = buf.readUInt8(offset + 1);
  return [((first & 0x7f) << 8) | second, offset + 2];
}

function readUtf16Length(buf: Buffer, offset: number): [number, number] {
  const first = buf.readUInt16LE(offset);
  if ((first & 0x8000) === 0) {
    return [first, offset + 2];
  }
  const second = buf.readUInt16LE(offset + 2);
  return [((first & 0x7fff) << 16) | second, offset + 4];
}

export function parseStringPool(buf: Buffer, chunkStart: number, chunkSize: number): string[] {
  if (chunkStart + 28 > buf.length) return [];
  const headerSize = buf.readUInt16LE(chunkStart + 2);
  const stringCount = buf.readUInt32LE(chunkStart + 8);
  const flags = buf.readUInt32LE(chunkStart + 16);
  const stringsStart = buf.readUInt32LE(chunkStart + 20);
  const isUtf8 = (flags & UTF8_FLAG) !== 0;

  const offsetsBase = chunkStart + headerSize;
  const dataBase = chunkStart + stringsStart;
  const chunkEnd = Math.min(buf.length, chunkStart + chunkSize);
  const strings: string[] = new Array(stringCount);

  for (let i = 0; i < stringCount; i++) {
    const offsetPos = offsetsBase + i * 4;
    if (offsetPos + 4 > chunkEnd) break;
    const relOffset = buf.readUInt32LE(offsetPos);
    let pos = dataBase + relOffset;
    if (pos >= chunkEnd) {
      strings[i] = '';
      continue;
    }

    if (isUtf8) {
      // UTF-16 char count, followed by UTF-8 byte count
      [, pos] = readUtf8Length(buf, pos);
      const [byteLen, strStart] = readUtf8Length(buf, pos);
      const strEnd = Math.min(chunkEnd, strStart + byteLen);
      strings[i] = buf.subarray(strStart, strEnd).toString('utf8');
    } else {
      const [charLen, strStart] = readUtf16Length(buf, pos);
      const strEnd = Math.min(chunkEnd, strStart + charLen * 2);
      strings[i] = buf.subarray(strStart, strEnd).toString('utf16le');
    }
  }

  return strings;
}

interface ManifestExtracted {
  packageName: string | null;
  versionName: string | null;
  versionNameRef: number | null;
  versionCode: string | null;
  label: string | null;
  labelRef: number | null;
  minSdkVersion: string | null;
  targetSdkVersion: string | null;
}

export function parseBinaryAndroidManifest(buf: Buffer): ManifestExtracted {
  if (buf.length < 8 || buf.readUInt16LE(0) !== RES_XML_TYPE) {
    throw new InvalidAppPackageError('AndroidManifest.xml is not a valid binary AXML file.');
  }

  const rootHeaderSize = buf.readUInt16LE(2);
  let offset = rootHeaderSize;
  let strings: string[] = [];
  let resourceIds: number[] = [];

  const result: ManifestExtracted = {
    packageName: null,
    versionName: null,
    versionNameRef: null,
    versionCode: null,
    label: null,
    labelRef: null,
    minSdkVersion: null,
    targetSdkVersion: null,
  };

  while (offset + 8 <= buf.length) {
    const chunkType = buf.readUInt16LE(offset);
    const headerSize = buf.readUInt16LE(offset + 2);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkSize < 8 || offset + chunkSize > buf.length) break;

    if (chunkType === RES_STRING_POOL_TYPE) {
      strings = parseStringPool(buf, offset, chunkSize);
    } else if (chunkType === RES_XML_RESOURCE_MAP_TYPE) {
      const count = Math.floor((chunkSize - headerSize) / 4);
      resourceIds = new Array(count);
      for (let i = 0; i < count; i++) {
        resourceIds[i] = buf.readUInt32LE(offset + headerSize + i * 4);
      }
    } else if (chunkType === RES_XML_START_ELEMENT_TYPE) {
      const extStart = offset + headerSize;
      if (extStart + 20 <= offset + chunkSize) {
        const nameIdx = buf.readInt32LE(extStart + 4);
        const attrStart = buf.readUInt16LE(extStart + 8);
        const attrSize = buf.readUInt16LE(extStart + 10);
        const attrCount = buf.readUInt16LE(extStart + 12);
        const tagName = nameIdx >= 0 ? (strings[nameIdx] ?? '') : '';

        if (tagName === 'manifest' || tagName === 'uses-sdk' || tagName === 'application') {
          for (let i = 0; i < attrCount; i++) {
            const aOff = extStart + attrStart + i * attrSize;
            if (aOff + 20 > offset + chunkSize) break;

            const attrNameIdx = buf.readInt32LE(aOff + 4);
            const rawValueIdx = buf.readInt32LE(aOff + 8);
            const dataType = buf.readUInt8(aOff + 15);
            const data = buf.readUInt32LE(aOff + 16);

            const attrName = attrNameIdx >= 0 ? (strings[attrNameIdx] ?? '') : '';
            const resId = attrNameIdx >= 0 ? (resourceIds[attrNameIdx] ?? 0) : 0;

            const readStringVal = (): string | null => {
              if (dataType === TYPE_STRING && data < strings.length) {
                return strings[data] ?? null;
              }
              if (rawValueIdx >= 0 && rawValueIdx < strings.length) {
                return strings[rawValueIdx] ?? null;
              }
              return null;
            };

            const readIntOrStrVal = (): string | null => {
              if (dataType === TYPE_INT_DEC) return String(buf.readInt32LE(aOff + 16));
              if (dataType === TYPE_INT_HEX) return String(data);
              return readStringVal();
            };

            if (tagName === 'manifest') {
              if (attrName === 'package') {
                result.packageName = readStringVal();
              } else if (resId === ATTR_VERSION_CODE || attrName === 'versionCode') {
                result.versionCode = readIntOrStrVal();
              } else if (resId === ATTR_VERSION_NAME || attrName === 'versionName') {
                if (dataType === TYPE_REFERENCE) {
                  result.versionNameRef = data;
                } else {
                  result.versionName = readStringVal();
                }
              }
            } else if (tagName === 'uses-sdk') {
              if (resId === ATTR_MIN_SDK || attrName === 'minSdkVersion') {
                result.minSdkVersion = readIntOrStrVal();
              } else if (resId === ATTR_TARGET_SDK || attrName === 'targetSdkVersion') {
                result.targetSdkVersion = readIntOrStrVal();
              }
            } else if (tagName === 'application') {
              if (resId === ATTR_LABEL || attrName === 'label') {
                if (dataType === TYPE_REFERENCE) {
                  result.labelRef = data;
                } else {
                  result.label = readStringVal();
                }
              }
            }
          }
        }
      }
    }

    offset += chunkSize;
  }

  return result;
}

export function resolveArscStrings(buf: Buffer, targetResIds: number[]): Map<number, string> {
  const resolved = new Map<number, string>();
  if (targetResIds.length === 0 || buf.length < 12 || buf.readUInt16LE(0) !== RES_TABLE_TYPE) {
    return resolved;
  }

  const wanted = new Set(targetResIds);
  const tableHeaderSize = buf.readUInt16LE(2);
  let offset = tableHeaderSize;
  let globalStrings: string[] = [];

  // Prefer default locale values over localized fallbacks
  const resolvedIsDefault = new Map<number, boolean>();

  while (offset + 8 <= buf.length) {
    const chunkType = buf.readUInt16LE(offset);
    const headerSize = buf.readUInt16LE(offset + 2);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkSize < 8 || offset + chunkSize > buf.length) break;

    if (chunkType === RES_STRING_POOL_TYPE) {
      globalStrings = parseStringPool(buf, offset, chunkSize);
    } else if (chunkType === RES_TABLE_PACKAGE_TYPE) {
      const pkgId = buf.readUInt32LE(offset + 8) & 0xff;
      const pkgEnd = offset + chunkSize;
      let subOffset = offset + headerSize;

      while (subOffset + 8 <= pkgEnd) {
        const subType = buf.readUInt16LE(subOffset);
        const subHeaderSize = buf.readUInt16LE(subOffset + 2);
        const subSize = buf.readUInt32LE(subOffset + 4);
        if (subSize < 8 || subOffset + subSize > pkgEnd) break;

        if (subType === RES_TABLE_TYPE_TYPE && subHeaderSize >= 20) {
          const typeId = buf.readUInt8(subOffset + 8);
          const typeFlags = buf.readUInt8(subOffset + 9);
          const entryCount = buf.readUInt32LE(subOffset + 12);
          const entriesStart = buf.readUInt32LE(subOffset + 16);

          // Check if config has default (empty) language & country (offset 28..31 inside ResTable_type)
          const isDefaultLocale =
            subHeaderSize >= 32
              ? buf.readUInt32LE(subOffset + 28) === 0
              : true;

          for (const resId of wanted) {
            if (((resId >>> 24) & 0xff) !== pkgId || ((resId >>> 16) & 0xff) !== typeId) {
              continue;
            }
            if (resolvedIsDefault.get(resId)) continue;

            const entryIndex = resId & 0xffff;
            const entryOffset = findTypeEntryOffset(
              buf,
              subOffset,
              subHeaderSize,
              typeFlags,
              entryCount,
              entryIndex,
            );
            if (entryOffset === null) continue;

            const entryPos = subOffset + entriesStart + entryOffset;
            const strVal = readSimpleStringEntry(buf, entryPos, subOffset + subSize, globalStrings);
            if (strVal !== null) {
              if (!resolved.has(resId) || isDefaultLocale) {
                resolved.set(resId, strVal);
                if (isDefaultLocale) resolvedIsDefault.set(resId, true);
              }
            }
          }
        }

        subOffset += subSize;
      }
    }

    offset += chunkSize;
  }

  return resolved;
}

function findTypeEntryOffset(
  buf: Buffer,
  typeStart: number,
  typeHeaderSize: number,
  typeFlags: number,
  entryCount: number,
  targetIndex: number,
): number | null {
  const tableStart = typeStart + typeHeaderSize;

  if ((typeFlags & TYPE_FLAG_SPARSE) !== 0) {
    for (let i = 0; i < entryCount; i++) {
      const pos = tableStart + i * 4;
      if (pos + 4 > buf.length) return null;
      const idx = buf.readUInt16LE(pos);
      const offDiv4 = buf.readUInt16LE(pos + 2);
      if (idx === targetIndex) {
        return offDiv4 === 0xffff ? null : offDiv4 * 4;
      }
    }
    return null;
  }

  if (targetIndex >= entryCount) return null;

  if ((typeFlags & TYPE_FLAG_OFFSET16) !== 0) {
    const pos = tableStart + targetIndex * 2;
    if (pos + 2 > buf.length) return null;
    const raw = buf.readUInt16LE(pos);
    return raw === 0xffff ? null : raw * 4;
  }

  const pos = tableStart + targetIndex * 4;
  if (pos + 4 > buf.length) return null;
  const raw = buf.readUInt32LE(pos);
  return raw === 0xffffffff ? null : raw;
}

function readSimpleStringEntry(
  buf: Buffer,
  entryPos: number,
  chunkEnd: number,
  globalStrings: string[],
): string | null {
  if (entryPos + 8 > chunkEnd) return null;
  const flags = buf.readUInt16LE(entryPos + 2);

  if ((flags & ENTRY_FLAG_COMPACT) !== 0) {
    const dataType = (flags >>> 8) & 0xff;
    const data = buf.readUInt32LE(entryPos + 4);
    if (dataType === TYPE_STRING && data < globalStrings.length) {
      return globalStrings[data] ?? null;
    }
    return null;
  }

  if ((flags & ENTRY_FLAG_COMPLEX) !== 0) {
    return null;
  }

  const entrySize = buf.readUInt16LE(entryPos);
  const valuePos = entryPos + entrySize;
  if (valuePos + 8 > chunkEnd) return null;

  const dataType = buf.readUInt8(valuePos + 3);
  const data = buf.readUInt32LE(valuePos + 4);
  if (dataType === TYPE_STRING && data < globalStrings.length) {
    return globalStrings[data] ?? null;
  }
  return null;
}

export async function parseApkFile(
  filePath: string,
  originalFileName: string,
): Promise<ParsedApkMetadata> {
  const entries = await extractZipEntries(filePath, [
    {
      key: 'manifest',
      test: (name) => name === 'AndroidManifest.xml',
      maxBytes: 16 * 1024 * 1024,
    },
    {
      key: 'arsc',
      test: (name) => name === 'resources.arsc',
      maxBytes: 64 * 1024 * 1024,
    },
  ]);

  const manifestBuf = entries.get('manifest');
  if (!manifestBuf) {
    throw new InvalidAppPackageError('Invalid .apk file: AndroidManifest.xml not found.');
  }

  const extracted = parseBinaryAndroidManifest(manifestBuf);
  if (!extracted.packageName) {
    throw new InvalidAppPackageError(
      'Invalid .apk file: package name not found in AndroidManifest.xml.',
    );
  }

  const refsToResolve: number[] = [];
  if (!extracted.label && extracted.labelRef !== null) refsToResolve.push(extracted.labelRef);
  if (!extracted.versionName && extracted.versionNameRef !== null) {
    refsToResolve.push(extracted.versionNameRef);
  }

  const arscBuf = entries.get('arsc');
  const resolvedRefs =
    arscBuf && refsToResolve.length > 0 ? resolveArscStrings(arscBuf, refsToResolve) : new Map();

  const fallbackName =
    path.basename(originalFileName, path.extname(originalFileName)) || extracted.packageName;

  const appName =
    extracted.label?.trim() ||
    (extracted.labelRef !== null ? resolvedRefs.get(extracted.labelRef)?.trim() : undefined) ||
    fallbackName;

  const version =
    extracted.versionName?.trim() ||
    (extracted.versionNameRef !== null
      ? resolvedRefs.get(extracted.versionNameRef)?.trim()
      : undefined) ||
    extracted.versionCode ||
    '1.0';

  return {
    platform: 'android',
    appName,
    bundleId: extracted.packageName,
    version,
    buildNumber: extracted.versionCode,
    minOsVersion: extracted.minSdkVersion,
    targetSdk: extracted.targetSdkVersion,
  };
}
