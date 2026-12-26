import * as T from 'three'
import type { NativeMwmPart } from './native-mwm.ts'
import type { NativeAssetReader } from './local-content.ts'
import {parseModelDds} from './native-dds.ts'

const size=64
const normalize=(p:string)=>p.replaceAll('\\','/').replace(/\/+/g,'/').replace(/^\/?Content\//i,'').replace(/^\//,'').toLowerCase()
type Sample={pixels:Uint8Array,width:number,height:number}
function sample(m:Sample,x:number,y:number){
  return (Math.floor((y+.5)*m.height/size)*m.width+Math.floor((x+.5)*m.width/size))*4
}
export function maps(p:NativeMwmPart){
  const t=p.textures
  return [normalize(t.ColorMetalTexture??t.DiffuseTexture??''),normalize(t.AddMapsTexture??t.ExtensionsTexture??t.ExtrasTexture??''),p.material]
}
export class BalancedPaint {
  private images=new Map<string,Promise<Sample|null>>()
  private arrays=new Map<string,Promise<T.DataArrayTexture>>()
  private files:Map<string,NativeAssetReader>
  constructor(files:Map<string,NativeAssetReader>){this.files=files}
  dispose(){
    for(const a of this.arrays.values())void a.then(t=>t.dispose())
    this.arrays.clear();this.images.clear()
  }
  private image(path:string){
    const file=this.files.get(path)
    if(!file)return null
    let job=this.images.get(path)
    if(!job){
      job=(async()=>{
        const d=parseModelDds(await (file.smallDds?.()??file.arrayBuffer()))
        const mip=d.mipmaps.find(m=>Math.max(m.width,m.height)<=size)??d.mipmaps.at(-1)!
        if(Math.max(mip.width,mip.height)>512)return null
        const decode=d.dxt5?(await import('tex-decoder/build/esm/dxt.js')).decodeBC3:(await import('tex-decoder/build/esm/bc7.js')).decodeBC7
        return {pixels:new Uint8Array(decode(mip.data,mip.width,mip.height)),width:mip.width,height:mip.height}
      })().catch(()=>null)
      this.images.set(path,job)
    }
    return job
  }
  async layer([color,extras,name]:string[]){
    const [cm,add]=await Promise.all([this.image(color),this.image(extras)])
    const data=new Uint8Array(size*size*4)
    const tint=/colorable|colourable|armor/i.test(name)||(!color&&!name)
    const fallback=/black|dark|rubber|exhaust/i.test(name)?48:145
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const i=(y*size+x)*4,j=cm?sample(cm,x,y):0
      // Compensate for the absent environment reflections in the LOD shader.
      const metal=cm?T.MathUtils.clamp((cm.pixels[j+3]-178)/77,0,1):0
      const ao=add?add.pixels[sample(add,x,y)]/255:1
      for(let c=0;c<3;c++)data[i+c]=cm?Math.round(cm.pixels[j+c]*(1-.45*metal)*(.45+.55*ao)):fallback
      const mask=add?add.pixels[sample(add,x,y)+3]:tint?255:0
      data[i+3]=Math.round(mask*(cm?T.MathUtils.clamp((178.5-cm.pixels[j+3])/76.5,0,1):1))
    }
    return data
  }
  atlas(layers:string[][]){
    const key=JSON.stringify(layers)
    let a=this.arrays.get(key)
    if(!a){
      a=Promise.all(layers.map(l=>this.layer(l))).then(parts=>{
        const bytes=new Uint8Array(size*size*4*parts.length)
        parts.forEach((p,i)=>bytes.set(p,i*size*size*4))
        const tex=new T.DataArrayTexture(bytes,size,size,parts.length)
        tex.wrapS=tex.wrapT=T.RepeatWrapping
        tex.minFilter=tex.magFilter=T.LinearFilter
        tex.needsUpdate=true
        return tex
      })
      this.arrays.set(key,a)
    }
    return a
  }
}
export function bindPaint(mat:T.MeshStandardMaterial,atlas:T.DataArrayTexture,ion?:T.BufferGeometry){
  // The four standard ion LODs all have a circular lip at minimum local Z.
  // Use the smallest ring there as the opening, independent of grid size.
  let lip=0,radius=Infinity
  if(ion){
    const pos=ion.getAttribute('position')
    for(let i=0;i<pos.count;i++)lip=Math.min(lip,pos.getZ(i))
    for(let i=0;i<pos.count;i++)if(pos.getZ(i)<=lip+.001){
      const r=Math.hypot(pos.getX(i),pos.getY(i))
      if(r>.001)radius=Math.min(radius,r)
    }
  }
  const nozzle=lip<0&&Number.isFinite(radius)
  mat.customProgramCacheKey=()=>'balanced-paint-v2'+nozzle
  mat.onBeforeCompile=shader=>{
    shader.uniforms.rim={value:new T.Vector2(lip,radius)}
    shader.uniforms.sedeAtlas={value:atlas}
    shader.vertexShader='uniform vec2 rim; attribute vec3 paintUV; varying vec3 sedeUV; varying float throat;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nsedeUV=paintUV; throat=length(position.xy)-rim.y*.995; if(position.z>rim.x*.35)throat=rim.y;')
    shader.fragmentShader='uniform highp sampler2DArray sedeAtlas; varying vec3 sedeUV; varying float throat;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
      vec4 samplePaint=texture(sedeAtlas,sedeUV);
      diffuseColor.rgb=mix(sRGBTransferEOTF(samplePaint).rgb,diffuseColor.rgb,samplePaint.a);
      ${nozzle?'if(throat < 0.) diffuseColor.rgb=vec3(.012);':''}
    `)
  }
}
