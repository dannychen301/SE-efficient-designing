import type {Component,Project,Block,Vec3,PartDefinition} from '../types.ts'
import {Matrix4,Vector3} from 'three'
import {DIRECTIONS} from './document.ts'

export function basis(f:NonNullable<Component['frame']>){
  const z=new Vector3(...DIRECTIONS[f.forward]).negate(),y=new Vector3(...DIRECTIONS[f.up])
  return new Matrix4().makeBasis(y.clone().cross(z),y,z)
}
export function oriented(name:string,r:Matrix4){
  const d=new Vector3(...DIRECTIONS[name]).applyMatrix4(r)
  const result=Object.keys(DIRECTIONS).find(k=>new Vector3(...DIRECTIONS[k]).distanceTo(d)<1e-6)
  if(!result)throw Error('组件方向未对齐格点')
  return result
}
// A centre and a local basis survive quarter turns even for asymmetric multi-cell blocks.
export function span(b:Pick<Block,'forward'|'up'|'dimensions'>){
  const [x,y,z]=b.dimensions??[1,1,1]
  const f=new Vector3(...DIRECTIONS[b.forward]),u=new Vector3(...DIRECTIONS[b.up])
  const diagonal=f.clone().cross(u).multiplyScalar(x-1).addScaledVector(u,y-1).addScaledVector(f,z-1)
  return new Vector3(...diagonal.toArray().map(v=>Math.abs(v)/2))
}
export function snapshot(c:Component,blocks:Block[],revision:number):PartDefinition{
  const f=c.frame
  if(!blocks.length||!f||blocks.some(b=>!b.link)||new Set(blocks.map(b=>b.link)).size!==blocks.length)
    throw Error('关联组件需要唯一的局部方块标识')
  const inverse=basis(f).invert()
  const slots=blocks.map(b=>({
    key:b.link!,type:b.type,subtype:b.subtype,
    center:new Vector3(...b.min).add(span(b)).sub(new Vector3(...f.origin)).applyMatrix4(inverse).toArray() as Vec3,
    forward:oriented(b.forward,inverse),up:oriented(b.up,inverse),
  }))
  return {id:c.definitionId!,revision,slots}
}
export function pruneDefinitions(p:Project){
  if(!p.definitions?.length)return
  const ids=new Set(p.components.map(c=>c.definitionId))
  p.definitions=p.definitions.filter(d=>ids.has(d.id))
}
export function readDefinitions(raw:unknown,components:Component[]):PartDefinition[]|undefined{
  if(raw===undefined&&!components.some(c=>c.definitionId))return
  if(!Array.isArray(raw))throw Error('组件定义列表无效')
  const ids=new Set<string>()
  const definitions=raw.map((d:PartDefinition)=>{
    if(!d||typeof d.id!=='string'||!d.id||ids.has(d.id)||!Number.isSafeInteger(d.revision)||d.revision<1||!Array.isArray(d.slots)||!d.slots.length)throw Error('组件定义无效或重复')
    ids.add(d.id)
    const keys=new Set<string>()
    const slots=d.slots.map(s=>{
      if(!s||typeof s.key!=='string'||!s.key||keys.has(s.key)||typeof s.type!=='string'||typeof s.subtype!=='string'||!Array.isArray(s.center)||s.center.length!==3||!s.center.every(x=>typeof x==='number'&&Number.isSafeInteger(2*x))||
        !Object.hasOwn(DIRECTIONS,s.forward)||!Object.hasOwn(DIRECTIONS,s.up)||new Vector3(...DIRECTIONS[s.forward]).dot(new Vector3(...DIRECTIONS[s.up]))!==0)throw Error('组件局部方块定义无效')
      keys.add(s.key)
      return {key:s.key,type:s.type,subtype:s.subtype,center:[...s.center] as Vec3,forward:s.forward,up:s.up}
    })
    return {id:d.id,revision:d.revision,slots}
  })
  if(components.some(c=>c.definitionId&&!ids.has(c.definitionId)))throw Error('组件引用的定义不存在')
  return definitions
}
