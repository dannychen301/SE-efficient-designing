import { parseBptcDds } from './native-dds.ts'
import type { NativeAssetReader } from './local-content.ts'
const cache=new WeakMap<NativeAssetReader,Promise<string>>()
async function decode(reader:NativeAssetReader){
  const {decodeBC7}=await import('tex-decoder/build/esm/bc7.js')
  const levels=parseBptcDds(await reader.arrayBuffer()).mipmaps
  const m=levels.find(x=>x.width<=128)??levels[0]
  const canvas=document.createElement('canvas')
  canvas.width=m.width
  canvas.height=m.height
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(decodeBC7(m.data,m.width,m.height)),m.width,m.height),0,0)
  return canvas.toDataURL()
}
export function thumbnail(reader:NativeAssetReader,img:HTMLImageElement){
  const load=cache.get(reader)??decode(reader)
  cache.set(reader,load)
  load.then(src=>img.src=src).catch(()=>img.hidden=true)
}
