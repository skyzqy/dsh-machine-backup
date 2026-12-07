/**
 * A small, dependency-free ZIP writer and reader.
 *
 * Why hand-rolled: the plugin must ship one file that any unzipper can open,
 * and it must stream multi-hundred-megabyte archives without loading them into
 * memory. Node ships zlib but no zip container, and pulling a package would add
 * an install-time dependency to a plugin whose only job is to move bytes.
 *
 * Writer: every entry is written with a local header whose CRC and sizes are
 * patched afterwards (seek-back), so files stream straight from disk to the
 * archive. Zip64 extras are emitted only when a value cannot fit in 32 bits.
 *
 * Reader: driven by the central directory, so it handles archives produced by
 * this writer and by ordinary tools. Each entry is CRC- and size-verified while
 * it is extracted.
 */
import { createReadStream } from 'node:fs'
import fsp from 'node:fs/promises'
import { Transform, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import zlib from 'node:zlib'

const MAX32 = 0xffffffff
/** Above this, a file's compressed size could also cross the 32-bit limit. */
const ZIP64_SAFE = 0xffff0000
const SIG_LOCAL = 0x04034b50
const SIG_CENTRAL = 0x02014b50
const SIG_EOCD = 0x06054b50
const SIG_ZIP64_EOCD = 0x06064b50
const SIG_ZIP64_LOCATOR = 0x07064b50
const FLAG_UTF8 = 0x0800

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[i] = c
  }
  return table
})()

/** Incremental CRC-32, so large files never sit in memory. */
export function crc32(buffer, previous = 0) {
  let c = (previous ^ -1) >>> 0
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function dosDateTime(mtimeMs) {
  const d = new Date(Number.isFinite(mtimeMs) ? mtimeMs : Date.now())
  const year = Math.min(2107, Math.max(1980, d.getFullYear()))
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

/** Formats that are already compressed: storing them is faster and no bigger. */
const STORED_EXT = /\.(zst|zstd|gz|zip|7z|rar|bz2|xz|png|jpe?g|webp|gif|avif|mp4|mov|mkv|webm|mp3|m4a|ogg|opus|flac|pdf|docx|xlsx|pptx|jar|woff2?|ttf|otf|ico|wasm)$/i

function methodFor(name) {
  return STORED_EXT.test(name) ? 0 : 8
}

function zip64Extra(items) {
  const buf = Buffer.alloc(4 + items.length * 8)
  buf.writeUInt16LE(0x0001, 0)
  buf.writeUInt16LE(items.length * 8, 2)
  items.forEach((value, index) => buf.writeBigUInt64LE(BigInt(value), 4 + index * 8))
  return buf
}

/**
 * Open an archive for writing.
 *
 * @param {string} filePath
 * @returns {Promise<{ addFile(name: string, absPath: string, mtimeMs?: number): Promise<void>,
 *   addBuffer(name: string, buffer: Buffer, mtimeMs?: number): Promise<void>,
 *   count(): number, close(): Promise<void>, abort(): Promise<void> }>}
 */
export async function createZip(filePath) {
  const handle = await fsp.open(filePath, 'w')
  let offset = 0
  const central = []
  let closed = false

  const writeAt = async (buffer, position) => {
    let written = 0
    while (written < buffer.length) {
      const { bytesWritten } = await handle.write(buffer, written, buffer.length - written, position + written)
      if (bytesWritten <= 0) throw new Error('写入备份文件失败：磁盘已满或目标不可写')
      written += bytesWritten
    }
  }
  const append = async (buffer) => {
    await writeAt(buffer, offset)
    offset += buffer.length
  }

  async function addEntry(name, method, mtimeMs, fill) {
    const nameBuf = Buffer.from(name, 'utf8')
    const { time, date } = dosDateTime(mtimeMs)
    central.push({ name, nameBuf, method, time, date, headerOffset: offset })
    return fill(nameBuf, time, date)
  }

  async function addBuffer(name, buffer, mtimeMs = Date.now()) {
    if (typeof name !== 'string' || name.length === 0) throw new Error('归档条目缺少名称')
    const method = methodFor(name)
    const crc = crc32(buffer)
    let payload = buffer
    if (method === 8) payload = zlib.deflateRawSync(buffer, { level: 6 })
    const { time, date } = dosDateTime(mtimeMs)
    const nameBuf = Buffer.from(name, 'utf8')
    const header = Buffer.alloc(30)
    header.writeUInt32LE(SIG_LOCAL, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(FLAG_UTF8, 6)
    header.writeUInt16LE(method, 8)
    header.writeUInt16LE(time, 10)
    header.writeUInt16LE(date, 12)
    header.writeUInt32LE(crc, 14)
    header.writeUInt32LE(payload.length, 18)
    header.writeUInt32LE(buffer.length, 22)
    header.writeUInt16LE(nameBuf.length, 26)
    header.writeUInt16LE(0, 28)
    const headerOffset = offset
    await append(Buffer.concat([header, nameBuf]))
    await append(payload)
    central.push({ name, nameBuf, method, time, date, headerOffset, crc, csize: payload.length, usize: buffer.length })
  }

  async function addFile(name, absPath, mtimeMs) {
    if (typeof name !== 'string' || name.length === 0) throw new Error('归档条目缺少名称')
    const stat = await fsp.stat(absPath)
    const method = methodFor(name)
    const nameBuf = Buffer.from(name, 'utf8')
    const { time, date } = dosDateTime(mtimeMs ?? stat.mtimeMs)
    const needsZip64 = stat.size >= ZIP64_SAFE
    const extra = needsZip64 ? zip64Extra([stat.size, 0]) : Buffer.alloc(0)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(SIG_LOCAL, 0)
    header.writeUInt16LE(needsZip64 ? 45 : 20, 4)
    header.writeUInt16LE(FLAG_UTF8, 6)
    header.writeUInt16LE(method, 8)
    header.writeUInt16LE(time, 10)
    header.writeUInt16LE(date, 12)
    header.writeUInt32LE(0, 14)
    header.writeUInt32LE(needsZip64 ? MAX32 : 0, 18)
    header.writeUInt32LE(needsZip64 ? MAX32 : 0, 22)
    header.writeUInt16LE(nameBuf.length, 26)
    header.writeUInt16LE(extra.length, 28)

    const headerOffset = offset
    await append(Buffer.concat([header, nameBuf, extra]))

    let crc = 0
    let usize = 0
    let csize = 0
    const counter = new Transform({
      transform(chunk, _encoding, callback) {
        crc = crc32(chunk, crc)
        usize += chunk.length
        callback(null, chunk)
      },
    })
    const sink = new Writable({
      write(chunk, _encoding, callback) {
        csize += chunk.length
        writeAt(chunk, offset + csize - chunk.length).then(() => callback(), callback)
      },
    })

    const source = createReadStream(absPath, { highWaterMark: 1 << 20 })
    const stages = [source, counter]
    if (method === 8) stages.push(zlib.createDeflateRaw({ level: 6 }))
    stages.push(sink)
    await pipeline(...stages)
    offset += csize

    // Patch the local header now that the real values are known.
    const patch = Buffer.alloc(12)
    patch.writeUInt32LE(crc, 0)
    patch.writeUInt32LE(needsZip64 ? MAX32 : csize, 4)
    patch.writeUInt32LE(needsZip64 ? MAX32 : usize, 8)
    await writeAt(patch, headerOffset + 14)
    if (needsZip64) {
      const sizes = Buffer.alloc(16)
      sizes.writeBigUInt64LE(BigInt(usize), 0)
      sizes.writeBigUInt64LE(BigInt(csize), 8)
      await writeAt(sizes, headerOffset + 30 + nameBuf.length + 4)
    }
    central.push({ name, nameBuf, method, time, date, headerOffset, crc, csize, usize })
  }

  async function close() {
    if (closed) return
    closed = true
    const cdStart = offset
    for (const entry of central) {
      const needsSize = entry.usize >= MAX32 || entry.csize >= MAX32
      const needsOffset = entry.headerOffset >= MAX32
      const extraItems = []
      if (needsSize) extraItems.push(entry.usize, entry.csize)
      if (needsOffset) extraItems.push(entry.headerOffset)
      const extra = extraItems.length > 0 ? zip64Extra(extraItems) : Buffer.alloc(0)
      const head = Buffer.alloc(46)
      head.writeUInt32LE(SIG_CENTRAL, 0)
      head.writeUInt16LE(needsSize || needsOffset ? 45 : 20, 4)
      head.writeUInt16LE(needsSize || needsOffset ? 45 : 20, 6)
      head.writeUInt16LE(FLAG_UTF8, 8)
      head.writeUInt16LE(entry.method, 10)
      head.writeUInt16LE(entry.time, 12)
      head.writeUInt16LE(entry.date, 14)
      head.writeUInt32LE(entry.crc, 16)
      head.writeUInt32LE(needsSize ? MAX32 : entry.csize, 20)
      head.writeUInt32LE(needsSize ? MAX32 : entry.usize, 24)
      head.writeUInt16LE(entry.nameBuf.length, 28)
      head.writeUInt16LE(extra.length, 30)
      head.writeUInt16LE(0, 32)
      head.writeUInt16LE(0, 34)
      head.writeUInt16LE(0, 36)
      head.writeUInt32LE(0, 38)
      head.writeUInt32LE(needsOffset ? MAX32 : entry.headerOffset, 42)
      await append(Buffer.concat([head, entry.nameBuf, extra]))
    }
    const cdSize = offset - cdStart
    const total = central.length
    if (total >= 0xffff || cdStart >= MAX32 || cdSize >= MAX32) {
      const zip64Offset = offset
      const record = Buffer.alloc(56)
      record.writeUInt32LE(SIG_ZIP64_EOCD, 0)
      record.writeBigUInt64LE(44n, 4)
      record.writeUInt16LE(45, 12)
      record.writeUInt16LE(45, 14)
      record.writeUInt32LE(0, 16)
      record.writeUInt32LE(0, 20)
      record.writeBigUInt64LE(BigInt(total), 24)
      record.writeBigUInt64LE(BigInt(total), 32)
      record.writeBigUInt64LE(BigInt(cdSize), 40)
      record.writeBigUInt64LE(BigInt(cdStart), 48)
      await append(record)
      const locator = Buffer.alloc(20)
      locator.writeUInt32LE(SIG_ZIP64_LOCATOR, 0)
      locator.writeUInt32LE(0, 4)
      locator.writeBigUInt64LE(BigInt(zip64Offset), 8)
      locator.writeUInt32LE(1, 16)
      await append(locator)
    }
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(SIG_EOCD, 0)
    eocd.writeUInt16LE(0, 4)
    eocd.writeUInt16LE(0, 6)
    eocd.writeUInt16LE(Math.min(total, 0xffff), 8)
    eocd.writeUInt16LE(Math.min(total, 0xffff), 10)
    eocd.writeUInt32LE(Math.min(cdSize, MAX32), 12)
    eocd.writeUInt32LE(Math.min(cdStart, MAX32), 16)
    eocd.writeUInt16LE(0, 20)
    await append(eocd)
    await handle.sync().catch(() => {})
    await handle.close()
  }

  async function abort() {
    closed = true
    await handle.close().catch(() => {})
  }

  return { addBuffer, addFile, close, abort, count: () => central.length }
}

async function readAt(handle, position, length) {
  const buffer = Buffer.alloc(length)
  const { bytesRead } = await handle.read(buffer, 0, length, position)
  return bytesRead === length ? buffer : buffer.subarray(0, bytesRead)
}

/**
 * Open an archive for reading.
 *
 * @param {string} filePath
 * @returns {Promise<{ entries: Array<{name: string, usize: number, csize: number, method: number, crc: number}>,
 *   read(entry: object): Promise<Buffer>, extract(entry: object, destPath: string): Promise<void>,
 *   close(): Promise<void> }>}
 */
export async function openZip(filePath) {
  const handle = await fsp.open(filePath, 'r')
  const stat = await handle.stat()
  const tailLength = Math.min(stat.size, 66 * 1024)
  const tailStart = stat.size - tailLength
  const tail = await readAt(handle, tailStart, tailLength)
  let eocd = -1
  for (let i = tail.length - 22; i >= 0; i -= 1) {
    if (tail.readUInt32LE(i) === SIG_EOCD) { eocd = i; break }
  }
  if (eocd < 0) {
    await handle.close()
    throw new Error('不是有效的 ZIP 备份文件')
  }
  let total = tail.readUInt16LE(eocd + 10)
  let cdSize = tail.readUInt32LE(eocd + 12)
  let cdStart = tail.readUInt32LE(eocd + 16)
  if (total === 0xffff || cdSize === MAX32 || cdStart === MAX32) {
    const locatorOffset = tailStart + eocd - 20
    if (locatorOffset >= 0) {
      const locator = await readAt(handle, locatorOffset, 20)
      if (locator.length === 20 && locator.readUInt32LE(0) === SIG_ZIP64_LOCATOR) {
        const zip64Offset = Number(locator.readBigUInt64LE(8))
        const record = await readAt(handle, zip64Offset, 56)
        if (record.length === 56 && record.readUInt32LE(0) === SIG_ZIP64_EOCD) {
          total = Number(record.readBigUInt64LE(32))
          cdSize = Number(record.readBigUInt64LE(40))
          cdStart = Number(record.readBigUInt64LE(48))
        }
      }
    }
  }
  const entries = []
  let cursor = cdStart
  const chunk = 64 * 1024
  let window = await readAt(handle, cdStart, Math.min(chunk, cdSize))
  let windowStart = cdStart
  const need = async (position, length) => {
    const relative = position - windowStart
    if (relative >= 0 && relative + length <= window.length) return window.subarray(relative, relative + length)
    window = await readAt(handle, position, Math.min(Math.max(length, chunk), cdStart + cdSize - position))
    windowStart = position
    return window.subarray(0, length)
  }
  for (let i = 0; i < total; i += 1) {
    const head = await need(cursor, 46)
    if (head.length < 46 || head.readUInt32LE(0) !== SIG_CENTRAL) {
      await handle.close()
      throw new Error('备份文件的目录区已损坏')
    }
    const method = head.readUInt16LE(10)
    const crc = head.readUInt32LE(16)
    let csize = head.readUInt32LE(20)
    let usize = head.readUInt32LE(24)
    const nameLength = head.readUInt16LE(28)
    const extraLength = head.readUInt16LE(30)
    const commentLength = head.readUInt16LE(32)
    let localOffset = head.readUInt32LE(42)
    const nameBuf = await need(cursor + 46, nameLength)
    const name = nameBuf.toString('utf8')
    if (extraLength > 0) {
      const extra = await need(cursor + 46 + nameLength, extraLength)
      let p = 0
      while (p + 4 <= extra.length) {
        const id = extra.readUInt16LE(p)
        const size = extra.readUInt16LE(p + 2)
        if (id === 0x0001) {
          let q = p + 4
          if (usize === MAX32 && q + 8 <= p + 4 + size) { usize = Number(extra.readBigUInt64LE(q)); q += 8 }
          if (csize === MAX32 && q + 8 <= p + 4 + size) { csize = Number(extra.readBigUInt64LE(q)); q += 8 }
          if (localOffset === MAX32 && q + 8 <= p + 4 + size) { localOffset = Number(extra.readBigUInt64LE(q)); q += 8 }
        }
        p += 4 + size
      }
    }
    entries.push({ name, usize, csize, method, crc, localOffset })
    cursor += 46 + nameLength + extraLength + commentLength
  }

  const dataOffsetOf = async (entry) => {
    const local = await readAt(handle, entry.localOffset, 30)
    if (local.length < 30 || local.readUInt32LE(0) !== SIG_LOCAL) throw new Error(`备份内条目损坏：${entry.name}`)
    return entry.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28)
  }

  async function read(entry) {
    const start = await dataOffsetOf(entry)
    const raw = await readAt(handle, start, entry.csize)
    const data = entry.method === 0 ? raw : zlib.inflateRawSync(raw)
    if (data.length !== entry.usize) throw new Error(`备份内条目长度不符：${entry.name}`)
    return data
  }

  async function extract(entry, destPath) {
    const start = await dataOffsetOf(entry)
    await fsp.mkdir(dirname(destPath), { recursive: true })
    const out = await fsp.open(destPath, 'w')
    let crc = 0
    let written = 0
    const sink = new Writable({
      write(chunk, _encoding, callback) {
        crc = crc32(chunk, crc)
        written += chunk.length
        out.write(chunk).then(() => callback(), callback)
      },
    })
    // A fresh descriptor per entry: the shared handle cannot take one close
    // listener per extracted file without warning on a large archive.
    const source = createReadStream(filePath, { start, end: start + entry.csize - 1 })
    const chain = [source]
    if (entry.method === 8) chain.push(zlib.createInflateRaw())
    chain.push(sink)
    try {
      await pipeline(...chain)
    } finally {
      await out.close()
    }
    if (written !== entry.usize || crc !== entry.crc) {
      await fsp.rm(destPath, { force: true })
      throw new Error(`备份内条目校验失败：${entry.name}`)
    }
  }

  return { entries, read, extract, close: () => handle.close() }
}

function dirname(path) {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return index <= 0 ? '.' : path.slice(0, index)
}
