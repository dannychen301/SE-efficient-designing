import {loadBalancedLod} from '../src/balanced-lod.ts'
import {parseNativeMwm,parseNativeDummies} from '../src/native-mwm.ts'
import {readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const root=process.argv[2]??'D:/SteamLibrary/steamapps/common/SpaceEngineers/Content'
let fixed=0,mixed=0,totalParts=0,fixedParts=0
let high=0,mid=0,n=0,hbytes=0,mbytes=0,subs=0
for(const size of ['Small','Large']){
  const dir=join(root,'Models','Cubes',size)
  const files=await readdir(dir)
  const assets=new Map(files.map(name=>[name.toLowerCase(),{async arrayBuffer(){const b=await readFile(join(dir,name));return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)}}]))
  for(const path of assets.keys()){
    if(!path.endsWith('_lod0.mwm')||/construct|buildprogress|_build/.test(path))continue
    const base=path.replace('_lod0.mwm','.mwm')
    if(!assets.has(base))continue
    const model=await loadBalancedLod(base,assets)
    if(!model)continue
    const paint=model.parts.filter(p=>p.textures.AddMapsTexture||p.textures.ExtensionsTexture||p.textures.ExtrasTexture||/colorable|armor/i.test(p.material)).length
    totalParts+=model.parts.length;fixedParts+=model.parts.length-paint
    if(paint<model.parts.length){fixed++;if(paint)mixed++}
    const wrapper=await assets.get(base).arrayBuffer()
    const parts=parseNativeDummies(wrapper).filter(d=>/^subpart_/i.test(d.name)&&d.file)
    assert.deepEqual(model.subparts,parts)
    subs+=parts.length
    const full=parseNativeMwm(await assets.get(path).arrayBuffer())
    const triangles=m=>m.parts.reduce((a,p)=>a+p.indices.length/3,0)
    const bytes=m=>m.parts.reduce((a,p)=>a+p.indices.byteLength,m.positions.byteLength+m.normals.byteLength+m.uvs.byteLength)
    n++;high+=triangles(full);mid+=triangles(model);hbytes+=bytes(full);mbytes+=bytes(model)
    if(/^(motorstator|cockpit|motorsuspension|wheelsuspension3x3|drill|batteryblock)\.mwm$/.test(base))console.log(size,base,triangles(full),triangles(model))
  }
}
console.log({fixed,mixed,totalParts,fixedParts,n,subs,high,mid,hbytes,mbytes})
assert.ok(n>0&&mid<high*.8)
