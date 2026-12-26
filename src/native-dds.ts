/** Bounded reader for the BC7/DX10 DDS files used by Space Engineers. */
export type BptcDds = { width: number; height: number; srgb: boolean; mipmaps: Array<{ data: Uint8Array; width: number; height: number }> }

const FOURCC_DX10 = 0x30315844
const DXGI_BC7_UNORM = 98
const DXGI_BC7_UNORM_SRGB = 99

export function parseBptcDds(buffer: ArrayBuffer): BptcDds {
  return parseModelDds(buffer,false)
}

export function parseModelDds(buffer:ArrayBuffer,allowDXT5=true):BptcDds & {dxt5:boolean} {
  if (buffer.byteLength < 128) throw new Error('DDS 文件头不完整。')
  const view = new DataView(buffer)
  if (view.getUint32(0,true) !== 0x20534444) throw new Error('DDS 文件签名错误。')
  const dxt5 = allowDXT5 && view.getUint32(84,true) === 0x35545844
  if (!dxt5 && (buffer.byteLength < 148 || view.getUint32(84,true) !== FOURCC_DX10)) throw new Error('DDS 不是 DX10/BC7 格式。')
  const format = dxt5 ? 77 : view.getUint32(128,true)
  if (!dxt5 && format !== DXGI_BC7_UNORM && format !== DXGI_BC7_UNORM_SRGB) throw new Error(`暂不支持 DDS DXGI 格式 ${format}。`)
  const height = view.getUint32(12,true), width = view.getUint32(16,true)
  const mipCount = Math.max(1,view.getUint32(28,true))
  if (!width || !height || width > 32768 || height > 32768 || mipCount > 16) throw new Error('DDS 贴图尺寸或 mipmap 数量异常。')
  let offset = dxt5 ? 128 : 148, mipWidth = width, mipHeight = height
  const mipmaps: BptcDds['mipmaps'] = []
  for (let i = 0; i < mipCount; i++) {
    const length = Math.ceil(mipWidth / 4) * Math.ceil(mipHeight / 4) * 16
    if (offset + length > buffer.byteLength) throw new Error('DDS mipmap 数据不完整。')
    mipmaps.push({ data:new Uint8Array(buffer,offset,length), width:mipWidth, height:mipHeight })
    offset += length
    mipWidth = Math.max(1,mipWidth >> 1); mipHeight = Math.max(1,mipHeight >> 1)
  }
  return { dxt5,width,height,srgb:format === DXGI_BC7_UNORM_SRGB,mipmaps }
}
