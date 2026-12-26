import type { Vec3 } from './types.ts'

/**
 * Minimal Space Engineers 1 MWM reader for local user-selected game assets.
 * It reads the current tagged MWM layout used by vanilla Content files and
 * deliberately keeps parsing bounded because these files are untrusted input.
 */
export type NativeMwmPart = { indices: Uint32Array; material: string; technique: string; textures: Record<string, string> }
export type NativeMwm = {
  version: number
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  parts: NativeMwmPart[]
  subparts?: ReturnType<typeof parseNativeDummies>
  geometryAsset?: string
  patternScale: number
}

// Native SBC CubeDefinition.Side order: Right, Top, Forward, Left, Bottom, Back.
export const nativeCubeSideDirections: Vec3[] = [[1,0,0],[0,1,0],[0,0,-1],[-1,0,0],[0,-1,0],[0,0,1]]

const textDecoder = new TextDecoder('utf-8')
const MAX_ITEMS = 2_000_000

export function normalizeNativeMwmPath(path: string): string {
  let normalized = path.replaceAll('\\','/').replace(/^Content\//i,'').replace(/^\//,'').toLowerCase()
  if (!/\.mwm$/i.test(normalized)) normalized += '.mwm'
  return normalized
}

class BinaryReader {
  readonly view: DataView
  readonly bytes: Uint8Array
  offset = 0
  constructor(buffer: ArrayBuffer) { this.view = new DataView(buffer); this.bytes = new Uint8Array(buffer) }
  require(count: number) {
    if (!Number.isSafeInteger(count) || count < 0 || this.offset + count > this.bytes.length) throw new Error('MWM 文件结构不完整。')
  }
  i32() { this.require(4); const v = this.view.getInt32(this.offset, true); this.offset += 4; return v }
  u32() { this.require(4); const v = this.view.getUint32(this.offset, true); this.offset += 4; return v }
  f32() { this.require(4); const v = this.view.getFloat32(this.offset, true); this.offset += 4; return v }
  bool() { this.require(1); return this.bytes[this.offset++] !== 0 }
  skip(count: number) { this.require(count); this.offset += count }
  string() {
    let length = 0, shift = 0, byte: number
    do {
      this.require(1); byte = this.bytes[this.offset++]
      length |= (byte & 0x7f) << shift; shift += 7
      if (shift > 28) throw new Error('MWM 字符串长度异常。')
    } while (byte >= 0x80)
    this.require(length)
    const value = textDecoder.decode(this.bytes.subarray(this.offset, this.offset + length))
    this.offset += length
    return value
  }
  count(label: string) {
    const count = this.i32()
    if (count < 0 || count > MAX_ITEMS) throw new Error(`MWM ${label} 数量异常。`)
    return count
  }
  strings() {
    const n = this.count('字符串表')
    return Array.from({ length:n }, () => this.string())
  }
}

function half(value: number): number {
  const sign = value & 0x8000 ? -1 : 1, exponent = (value >>> 10) & 31, fraction = value & 1023
  if (exponent === 0) return sign * fraction * 2 ** -24
  if (exponent === 31) return fraction ? NaN : sign * Infinity
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15)
}

function readPositions(reader: BinaryReader) {
  const out = new Float32Array(reader.count('顶点') * 3)
  for (let i = 0; i < out.length / 3; i++) {
    const low = reader.u32(), high = reader.u32(), scale = half(high >>> 16)
    out[i * 3] = half(low & 0xffff) * scale
    out[i * 3 + 1] = half(low >>> 16) * scale
    out[i * 3 + 2] = half(high & 0xffff) * scale
  }
  return out
}

function readNormals(reader: BinaryReader) {
  const count = reader.count('法线'), out = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const packed = reader.u32(), bx = packed & 255
    let by = (packed >>> 8) & 255
    const bz = (packed >>> 16) & 255, bw = packed >>> 24
    const sign = by > 127 ? 1 : -1
    if (sign > 0) by -= 128
    const x = Math.fround(2 * Math.fround((bx + 256 * by) / 32767) - 1)
    const y = Math.fround(2 * Math.fround((bz + 256 * bw) / 32767) - 1)
    out[i * 3] = x; out[i * 3 + 1] = y
    out[i * 3 + 2] = sign * Math.sqrt(Math.max(0, 1 - x * x - y * y))
  }
  return out
}

function readUvs(reader: BinaryReader) {
  const out = new Float32Array(reader.count('UV') * 2)
  for (let i = 0; i < out.length / 2; i++) {
    const packed = reader.u32()
    out[i * 2] = half(packed & 0xffff); out[i * 2 + 1] = half(packed >>> 16)
  }
  return out
}

function skipMaterial(reader: BinaryReader, version: number, part: NativeMwmPart) {
  part.material = reader.string()
  if (version < 1052002) {
    const color = reader.string(), normal = reader.string()
    if (color) part.textures.DiffuseTexture = color
    if (normal) part.textures.NormalTexture = normal
  } else {
    const count = reader.count('材质贴图')
    for (let i = 0; i < count; i++) {
      const name = reader.string(), path = reader.string()
      if (path) part.textures[name] = path
    }
  }
  if (version >= 1068001) {
    const extra = reader.count('材质附加数据')
    for (let i = 0; i < extra; i++) { reader.string(); reader.string() }
  }
  if (version < 1157001) reader.skip(28)
  part.technique = version < 1052001 ? `Legacy-${reader.i32()}` : reader.string()
  if (part.technique === 'GLASS') {
    if (version >= 1043001) { reader.string(); reader.string(); reader.bool() }
    else reader.skip(16)
  }
}

function readParts(reader: BinaryReader, version: number) {
  const n = reader.count('材质段'), parts: NativeMwmPart[] = []
  for (let i = 0; i < n; i++) {
    const part: NativeMwmPart = { indices:new Uint32Array(0), material:'', technique:'', textures:{} }
    reader.i32()
    if (version < 1052001) reader.i32()
    const count = reader.count('索引')
    const indices = new Uint32Array(count)
    for (let j = 0; j < count; j++) indices[j] = reader.u32()
    part.indices = indices
    if (reader.bool()) skipMaterial(reader,version,part)
    parts.push(part)
  }
  return parts
}

/** Parse the current (tag-offset) MWM version family used by vanilla SE1. */
function sections(buffer:ArrayBuffer){
  const reader = new BinaryReader(buffer)
  const signature = reader.string()
  if (!signature) throw new Error('MWM 文件没有有效签名。')
  const header = reader.strings()
  const versionHeader = header.find((entry) => entry.includes('Version:'))
  const version = Number.parseInt(versionHeader?.replace(/^.*Version:/, '') ?? '',10) || 0
  if (version < 1066002) throw new Error(`暂不支持旧版 MWM 布局（${version || '未知版本'}）。`)
  const sectionCount = reader.count('区段索引')
  const offsets = new Map<string, number>()
  for (let i = 0; i < sectionCount; i++) offsets.set(reader.string(),reader.i32())
  const seek = (tag: string) => {
    const offset = offsets.get(tag)
    if (offset === undefined || offset < 0 || offset >= buffer.byteLength) return false
    reader.offset = offset
    if (reader.string() !== tag) throw new Error(`MWM 区段标签 ${tag} 不匹配。`)
    return true
  }
  return {reader,seek,version}
}
export function parseNativeDummies(buffer:ArrayBuffer){
  const {reader,seek}=sections(buffer)
  const out:{name:string;matrix:number[];file:string}[]=[]
  if(!seek('Dummies'))return out
  const count=reader.count('Dummies')
  if(count>4096)throw new Error('模型标记数异常')
  for(let i=0;i<count;i++){
    const name=reader.string()
    const matrix=Array.from({length:16},()=>reader.f32())
    const n=reader.count('properties')
    let file=''
    for(let j=0;j<n;j++){
      const key=reader.string(),value=reader.string()
      if(key.toLowerCase()==='file')file=value
    }
    if(matrix.every(Number.isFinite))out.push({name,matrix,file})
  }
  return out
}
export function parseNativeMwm(buffer: ArrayBuffer): NativeMwm {
  const {reader,seek,version}=sections(buffer)
  const model: NativeMwm = { version,positions:new Float32Array(),normals:new Float32Array(),uvs:new Float32Array(),parts:[],patternScale:1 }
  if (seek('Vertices')) model.positions = readPositions(reader)
  if (seek('Normals')) model.normals = readNormals(reader)
  if (seek('TexCoords0')) model.uvs = readUvs(reader)
  if (seek('PatternScale')) model.patternScale = reader.f32()
  if (seek('MeshParts')) model.parts = readParts(reader,version)
  if (seek('GeometryDataAsset')) model.geometryAsset = reader.string()
  if (model.positions.length % 3 !== 0 || model.normals.length && model.normals.length !== model.positions.length || model.uvs.length && model.uvs.length !== model.positions.length / 3 * 2)
    throw new Error('MWM 顶点、法线或 UV 数量不匹配。')
  for (const part of model.parts) for (const index of part.indices) if (index >= model.positions.length / 3) throw new Error('MWM 索引超出顶点范围。')
  return model
}
