import {normalizeNativeMwmPath,parseNativeDummies,parseNativeMwm} from './native-mwm.ts'
import type {NativeMwm} from './native-mwm.ts'
import type {NativeAssetReader} from './local-content.ts'

// Prefer a middle mesh. The last LOD often omits small fittings or glass.
// The wrapper still owns the drill heads, turret barrels and other attachment frames.
export async function loadBalancedLod(path:string, assets:ReadonlyMap<string,NativeAssetReader>,distant=false,requested?:1|2|3):Promise<NativeMwm|undefined>{
  const base=normalizeNativeMwmPath(path).replace(/(?:_lod\d+)?\.mwm$/,'')
  const levels=requested===3?[3,2,1]:requested===2?[2,1,3]:requested===1?[1,2,3]:distant?[3,2,1]:assets.has(base+'_lod3.mwm')?[2,1]:[1,2]
  for(const level of levels){
    const geometry=assets.get(base+'_lod'+level+'.mwm')
    if(!geometry)continue
    try{
      const model=parseNativeMwm(await geometry.arrayBuffer())
      if(!model.positions.length||!model.parts.some(p=>p.indices.length>=3))continue
      const wrapper=assets.get(base+'.mwm')
      if(wrapper)model.subparts=parseNativeDummies(await wrapper.arrayBuffer()).filter(d=>/^subpart_/i.test(d.name)&&d.file)
      return model
    }catch{ /* Unreadable local LOD: try the next level or the normal full loader. */ }
  }
}
