import zlib from 'node:zlib';

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Minimal spec-compliant ZIP builder (store + deflate) for creating
 * synthetic .ipa and .apk fixtures in tests with zero external tools.
 */
export function buildZipBuffer(entries: Array<{ name: string; content: Buffer | string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const raw = typeof entry.content === 'string' ? Buffer.from(entry.content, 'utf8') : entry.content;
    const compressed = zlib.deflateRawSync(raw);
    const crc = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0, 6); // flags
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const localRecord = Buffer.concat([localHeader, nameBuf, compressed]);
    localParts.push(localRecord);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(Buffer.concat([centralHeader, nameBuf]));
    offset += localRecord.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

/**
 * Minimal Apple binary plist (`bplist00`) encoder for a flat dictionary
 * of string/number/number[] values so we can test binary Info.plist parsing.
 */
export function buildBinaryPlistDict(dict: Record<string, string | number | number[]>): Buffer {
  const objects: Buffer[] = [];
  const entries = Object.entries(dict);

  function addAsciiString(str: string): number {
    const raw = Buffer.from(str, 'ascii');
    const idx = objects.length;
    if (raw.length < 15) {
      objects.push(Buffer.concat([Buffer.from([0x50 | raw.length]), raw]));
    } else {
      objects.push(Buffer.concat([Buffer.from([0x5f, 0x10, raw.length]), raw]));
    }
    return idx;
  }

  function addInt(n: number): number {
    const idx = objects.length;
    objects.push(Buffer.from([0x10, n & 0xff]));
    return idx;
  }

  function addIntArray(nums: number[]): number {
    const elemRefs = nums.map((n) => addInt(n));
    const idx = objects.length;
    objects.push(Buffer.from([0xa0 | elemRefs.length, ...elemRefs]));
    return idx;
  }

  // Reserve slot 0 for root dict
  objects.push(Buffer.alloc(0));

  const keyRefs: number[] = [];
  const valRefs: number[] = [];

  for (const [k, v] of entries) {
    keyRefs.push(addAsciiString(k));
    if (typeof v === 'string') {
      valRefs.push(addAsciiString(v));
    } else if (typeof v === 'number') {
      valRefs.push(addInt(v));
    } else {
      valRefs.push(addIntArray(v));
    }
  }

  // Fill root dict at index 0
  const dictHeader =
    entries.length < 15
      ? Buffer.from([0xd0 | entries.length])
      : Buffer.from([0xdf, 0x10, entries.length]);
  objects[0] = Buffer.concat([dictHeader, Buffer.from(keyRefs), Buffer.from(valRefs)]);

  const header = Buffer.from('bplist00', 'ascii');
  const offsets: number[] = [];
  let cursor = header.length;
  for (const obj of objects) {
    offsets.push(cursor);
    cursor += obj.length;
  }

  const offsetTableOffset = cursor;
  const offsetTable = Buffer.alloc(offsets.length * 2);
  for (let i = 0; i < offsets.length; i++) {
    offsetTable.writeUInt16BE(offsets[i]!, i * 2);
  }

  const trailer = Buffer.alloc(32);
  trailer[6] = 2; // offsetIntSize = 2 bytes
  trailer[7] = 1; // objectRefSize = 1 byte
  trailer.writeBigUInt64BE(BigInt(objects.length), 8);
  trailer.writeBigUInt64BE(0n, 16); // topObject = 0
  trailer.writeBigUInt64BE(BigInt(offsetTableOffset), 24);

  return Buffer.concat([header, ...objects, offsetTable, trailer]);
}

function buildStringPoolChunk(strings: string[], utf8 = true): Buffer {
  const headerSize = 28;
  const offsets = Buffer.alloc(strings.length * 4);
  const dataParts: Buffer[] = [];
  let dataCursor = 0;

  for (let i = 0; i < strings.length; i++) {
    offsets.writeUInt32LE(dataCursor, i * 4);
    const s = strings[i]!;
    let encoded: Buffer;
    if (utf8) {
      const strBytes = Buffer.from(s, 'utf8');
      encoded = Buffer.concat([
        Buffer.from([s.length, strBytes.length]),
        strBytes,
        Buffer.from([0]),
      ]);
    } else {
      const strBytes = Buffer.from(s, 'utf16le');
      const lenBuf = Buffer.alloc(2);
      lenBuf.writeUInt16LE(s.length, 0);
      encoded = Buffer.concat([lenBuf, strBytes, Buffer.from([0, 0])]);
    }
    dataParts.push(encoded);
    dataCursor += encoded.length;
  }

  const stringsData = Buffer.concat(dataParts);
  const padLen = (4 - (stringsData.length % 4)) % 4;
  const paddedData = Buffer.concat([stringsData, Buffer.alloc(padLen)]);
  const stringsStart = headerSize + offsets.length;
  const totalSize = stringsStart + paddedData.length;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0x0001, 0); // RES_STRING_POOL_TYPE
  header.writeUInt16LE(headerSize, 2);
  header.writeUInt32LE(totalSize, 4);
  header.writeUInt32LE(strings.length, 8);
  header.writeUInt32LE(0, 12); // styleCount
  header.writeUInt32LE(utf8 ? 1 << 8 : 0, 16); // flags
  header.writeUInt32LE(stringsStart, 20);
  header.writeUInt32LE(0, 24); // stylesStart

  return Buffer.concat([header, offsets, paddedData]);
}

/**
 * Builds a genuine Android Binary XML (AXML) buffer for AndroidManifest.xml.
 */
export function buildBinaryAndroidManifest(opts: {
  packageName: string;
  versionName: string;
  versionCode: number;
  minSdk: number;
  targetSdk: number;
  label?: string;
  labelResId?: number;
}): Buffer {
  const strings = [
    'versionCode',     // 0 -> 0x0101021b
    'versionName',     // 1 -> 0x0101021c
    'label',           // 2 -> 0x01010001
    'minSdkVersion',   // 3 -> 0x0101020c
    'targetSdkVersion',// 4 -> 0x01010270
    'package',         // 5
    'manifest',        // 6
    'uses-sdk',        // 7
    'application',     // 8
    'http://schemas.android.com/apk/res/android', // 9
    opts.packageName,  // 10
    opts.versionName,  // 11
    opts.label ?? '',  // 12
  ];

  const stringPool = buildStringPoolChunk(strings, true);

  // Resource map chunk for first 5 strings
  const resIds = [0x0101021b, 0x0101021c, 0x01010001, 0x0101020c, 0x01010270];
  const resMap = Buffer.alloc(8 + resIds.length * 4);
  resMap.writeUInt16LE(0x0180, 0);
  resMap.writeUInt16LE(8, 2);
  resMap.writeUInt32LE(resMap.length, 4);
  resIds.forEach((id, idx) => resMap.writeUInt32LE(id, 8 + idx * 4));

  function makeStartElement(
    tagIdx: number,
    attrs: Array<{ ns: number; name: number; rawValue: number; dataType: number; data: number }>,
  ): Buffer {
    const header = Buffer.alloc(16);
    const ext = Buffer.alloc(20);
    const attrBufs = attrs.map((a) => {
      const b = Buffer.alloc(20);
      b.writeInt32LE(a.ns, 0);
      b.writeInt32LE(a.name, 4);
      b.writeInt32LE(a.rawValue, 8);
      b.writeUInt16LE(8, 12); // typedValue.size
      b.writeUInt8(0, 14);
      b.writeUInt8(a.dataType, 15);
      b.writeUInt32LE(a.data >>> 0, 16);
      return b;
    });

    const totalSize = 16 + 20 + attrBufs.length * 20;
    header.writeUInt16LE(0x0102, 0); // RES_XML_START_ELEMENT_TYPE
    header.writeUInt16LE(16, 2);
    header.writeUInt32LE(totalSize, 4);
    header.writeUInt32LE(1, 8);
    header.writeInt32LE(-1, 12);

    ext.writeInt32LE(-1, 0); // ns
    ext.writeInt32LE(tagIdx, 4);
    ext.writeUInt16LE(20, 8); // attributeStart
    ext.writeUInt16LE(20, 10); // attributeSize
    ext.writeUInt16LE(attrBufs.length, 12);

    return Buffer.concat([header, ext, ...attrBufs]);
  }

  const manifestEl = makeStartElement(6, [
    { ns: -1, name: 5, rawValue: 10, dataType: 0x03, data: 10 },
    { ns: 9, name: 0, rawValue: -1, dataType: 0x10, data: opts.versionCode },
    { ns: 9, name: 1, rawValue: 11, dataType: 0x03, data: 11 },
  ]);

  const sdkEl = makeStartElement(7, [
    { ns: 9, name: 3, rawValue: -1, dataType: 0x10, data: opts.minSdk },
    { ns: 9, name: 4, rawValue: -1, dataType: 0x10, data: opts.targetSdk },
  ]);

  const appEl = makeStartElement(
    8,
    opts.labelResId !== undefined
      ? [{ ns: 9, name: 2, rawValue: -1, dataType: 0x01, data: opts.labelResId }]
      : [{ ns: 9, name: 2, rawValue: 12, dataType: 0x03, data: 12 }],
  );

  const body = Buffer.concat([stringPool, resMap, manifestEl, sdkEl, appEl]);
  const rootHeader = Buffer.alloc(8);
  rootHeader.writeUInt16LE(0x0003, 0); // RES_XML_TYPE
  rootHeader.writeUInt16LE(8, 2);
  rootHeader.writeUInt32LE(8 + body.length, 4);

  return Buffer.concat([rootHeader, body]);
}

/**
 * Builds a minimal valid resources.arsc table resolving a single string resource ID.
 */
export function buildMinimalArsc(resId: number, value: string): Buffer {
  const pkgId = (resId >>> 24) & 0xff;
  const typeId = (resId >>> 16) & 0xff;
  const entryIdx = resId & 0xffff;

  const globalPool = buildStringPoolChunk([value], false); // test UTF-16LE pool too!

  // ResTable_type chunk
  const typeHeaderSize = 68; // 20 + 48 bytes ResTable_config (all zeroes = default locale)
  const entryCount = entryIdx + 1;
  const offsetsTable = Buffer.alloc(entryCount * 4, 0xff);
  offsetsTable.writeUInt32LE(0, entryIdx * 4);

  const entry = Buffer.alloc(16);
  entry.writeUInt16LE(8, 0); // entry size
  entry.writeUInt16LE(0, 2); // flags (non-complex)
  entry.writeUInt32LE(0, 4); // key index
  entry.writeUInt16LE(8, 8); // Res_value.size
  entry.writeUInt8(0, 10);
  entry.writeUInt8(0x03, 11); // TYPE_STRING
  entry.writeUInt32LE(0, 12); // globalStrings[0]

  const entriesStart = typeHeaderSize + offsetsTable.length;
  const typeTotalSize = entriesStart + entry.length;
  const typeHeader = Buffer.alloc(typeHeaderSize);
  typeHeader.writeUInt16LE(0x0201, 0); // RES_TABLE_TYPE_TYPE
  typeHeader.writeUInt16LE(typeHeaderSize, 2);
  typeHeader.writeUInt32LE(typeTotalSize, 4);
  typeHeader.writeUInt8(typeId, 8);
  typeHeader.writeUInt8(0, 9); // flags
  typeHeader.writeUInt32LE(entryCount, 12);
  typeHeader.writeUInt32LE(entriesStart, 16);
  typeHeader.writeUInt32LE(48, 20); // config size

  const typeChunk = Buffer.concat([typeHeader, offsetsTable, entry]);

  // ResTable_package chunk
  const pkgHeaderSize = 288;
  const pkgHeader = Buffer.alloc(pkgHeaderSize);
  pkgHeader.writeUInt16LE(0x0200, 0); // RES_TABLE_PACKAGE_TYPE
  pkgHeader.writeUInt16LE(pkgHeaderSize, 2);
  pkgHeader.writeUInt32LE(pkgHeaderSize + typeChunk.length, 4);
  pkgHeader.writeUInt32LE(pkgId, 8);

  const pkgChunk = Buffer.concat([pkgHeader, typeChunk]);

  const tableHeader = Buffer.alloc(12);
  tableHeader.writeUInt16LE(0x0002, 0); // RES_TABLE_TYPE
  tableHeader.writeUInt16LE(12, 2);
  tableHeader.writeUInt32LE(12 + globalPool.length + pkgChunk.length, 4);
  tableHeader.writeUInt32LE(1, 8); // packageCount

  return Buffer.concat([tableHeader, globalPool, pkgChunk]);
}

export function buildFakeIpaBuffer(opts?: {
  binaryPlist?: boolean;
  provisioning?: 'adhoc' | 'enterprise' | 'appstore' | 'none';
  appName?: string;
  bundleId?: string;
  version?: string;
  buildNumber?: string;
}): Buffer {
  const appName = opts?.appName ?? 'Demo iOS';
  const bundleId = opts?.bundleId ?? 'com.example.demo';
  const version = opts?.version ?? '2.1.0';
  const buildNumber = opts?.buildNumber ?? '84';

  const infoPlistContent = opts?.binaryPlist
    ? buildBinaryPlistDict({
        CFBundleIdentifier: bundleId,
        CFBundleDisplayName: appName,
        CFBundleShortVersionString: version,
        CFBundleVersion: buildNumber,
        MinimumOSVersion: '16.0',
        UIDeviceFamily: [1, 2],
      })
    : `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>${bundleId}</string>
  <key>CFBundleDisplayName</key><string>${appName}</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${buildNumber}</string>
  <key>MinimumOSVersion</key><string>15.0</string>
  <key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
</dict>
</plist>`;

  const entries: Array<{ name: string; content: Buffer | string }> = [
    { name: 'Payload/Demo.app/Info.plist', content: infoPlistContent },
    { name: 'Payload/Demo.app/Demo', content: Buffer.from('FAKE_MACHO_BINARY_DATA_0123456789') },
  ];

  const prov = opts?.provisioning ?? 'adhoc';
  if (prov !== 'none') {
    const provBody =
      prov === 'enterprise'
        ? `<key>ProvisionsAllDevices</key><true/>`
        : prov === 'adhoc'
          ? `<key>ProvisionedDevices</key><array><string>UDID-1</string><string>UDID-2</string></array>
             <key>Entitlements</key><dict><key>get-task-allow</key><false/></dict>`
          : `<key>Entitlements</key><dict><key>get-task-allow</key><false/></dict>`;

    const provXml = `CMS_HEADER_BYTES<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>TeamName</key><string>Example Studio</string>
  <key>ExpirationDate</key><date>2028-06-01T00:00:00Z</date>
  ${provBody}
</dict>
</plist>CMS_TRAILER_BYTES`;

    entries.push({ name: 'Payload/Demo.app/embedded.mobileprovision', content: provXml });
  }

  return buildZipBuffer(entries);
}

export function buildFakeApkBuffer(opts?: {
  appName?: string;
  packageName?: string;
  versionName?: string;
  versionCode?: number;
  useResourceLabel?: boolean;
}): Buffer {
  const appName = opts?.appName ?? 'Demo Android';
  const packageName = opts?.packageName ?? 'com.example.android';
  const versionName = opts?.versionName ?? '1.4.2';
  const versionCode = opts?.versionCode ?? 42;
  const labelResId = 0x7f0e0002;

  const manifest = buildBinaryAndroidManifest({
    packageName,
    versionName,
    versionCode,
    minSdk: 24,
    targetSdk: 35,
    ...(opts?.useResourceLabel ? { labelResId } : { label: appName }),
  });

  const entries: Array<{ name: string; content: Buffer | string }> = [
    { name: 'AndroidManifest.xml', content: manifest },
    { name: 'classes.dex', content: Buffer.from('dex\n035\0FAKE_DEX_CONTENT') },
  ];

  if (opts?.useResourceLabel) {
    entries.push({ name: 'resources.arsc', content: buildMinimalArsc(labelResId, appName) });
  }

  return buildZipBuffer(entries);
}
