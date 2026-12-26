import {pruneDefinitions} from './definitions.ts'
import type {Project,Component} from '../types.ts'
import {branch} from './assembly.ts'
import {cloneNative} from './transform.ts'
import {Quaternion,Vector3} from 'three'

function channels(values:Record<string,number>,map:Map<string,string>){
  return Object.fromEntries(Object.entries(values).filter(([id])=>map.has(id)).map(([id,v])=>[map.get(id)!,v]))
}
export function extractPart(project:Project,ids:string[],c?:Component):Project{
  const set=new Set(ids),p=structuredClone(project)
  delete p.sourceXml;delete p.sourceName;delete p.workFrame
  p.name=c?.name??project.name+' 选区'
  p.grids=p.grids.filter(g=>{
    delete g.nativeXml
    g.blocks=g.blocks.filter(b=>set.has(b.id))
    g.groupEdits=g.groupEdits?.map(a=>({...a,ids:a.ids.filter(id=>set.has(id))})).filter(a=>a.ids.length)
    return g.blocks.length
  })
  const grids=new Set(p.grids.map(g=>g.id))
  p.joints=p.joints.filter(j=>{
    const base=set.has(j.baseBlockId),top=j.topBlockId?set.has(j.topBlockId):grids.has(j.topGridId)
    if(base!==top)throw Error('请同时选中机械连接两端')
    return base
  })
  const keys=new Map(p.joints.map(j=>[j.id,j.id]))
  p.poses=p.poses.map(a=>({...a,joints:channels(a.joints,keys),offsets:channels(a.offsets??{},keys)})).filter(a=>Object.keys(a.joints).length||Object.keys(a.offsets).length)
  p.components=c?branch(p,c.id):[{id:crypto.randomUUID(),name:p.name,parentId:null,gridIds:[...grids],blockIds:ids}]
  for(const n of p.components){
    if(n.id===c?.id)n.parentId=null
    n.gridIds=n.gridIds.filter(id=>grids.has(id))
    n.blockIds=n.blockIds?.filter(id=>set.has(id))
    if(n.frame&&!grids.has(n.frame.gridId))delete n.frame
  }
  pruneDefinitions(p)
  return p
}
function bounds(p:Project){
  let min=Infinity,max=-Infinity
  for(const g of p.grids){
    const q=new Quaternion(...g.quaternion),unit=g.size==='Large'?2.5:0.5
    for(const b of g.blocks){
      const x=g.position[0]+new Vector3(...b.min).applyQuaternion(q).x*unit
      const r=Math.hypot(...(b.dimensions??[1,1,1]))*unit
      min=Math.min(min,x-r);max=Math.max(max,x+r)
    }
  }
  return {min,max}
}
export function insertPart(into:Project,source:Project,parent:string){
  const p=structuredClone(source),root=p.components.find(c=>c.parentId===null)!
  if(!root||p.components.filter(c=>c.parentId===null).length!==1)throw Error('需要单一根组件')
  const left=bounds(p).min,right=bounds(into).max
  if(!Number.isFinite(left))throw Error('组件为空')
  const dx=Number.isFinite(right)?Math.ceil((right-left)/2.5)*2.5:0
  const refs=new Map<string,string>(),grids=new Map<string,string>()
  const used=new Set(into.grids.flatMap(g=>[g.entityId,...g.blocks.map(b=>b.id)]))
  function fresh(){
    let id:string
    do{id=String(BigInt(Date.now())*1000000n+BigInt(Math.floor(Math.random()*1e6)))}while(used.has(id))
    used.add(id);return id
  }
  for(const g of p.grids){
    const id=fresh();refs.set(g.entityId,id);grids.set(g.id,id)
    for(const b of g.blocks)refs.set(b.id,fresh())
  }
  const block=(id:string)=>refs.get(id)!
  const grid=(id:string)=>grids.get(id)!
  for(const g of p.grids){
    g.entityId=g.id=grid(g.id);delete g.nativeXml;g.position[0]+=dx
    for(const group of g.groupEdits??[])group.ids=group.ids.map(block)
    for(const b of g.blocks){
      delete b.link; b.id=block(b.id)
      if(b.nativeXml)b.nativeXml=cloneNative(b.nativeXml,b.id,refs)
    }
  }
  const nodes=new Map(p.components.map(c=>[c.id,crypto.randomUUID()]))
  for(const c of p.components){
    delete c.definitionId
    c.id=nodes.get(c.id)!;c.parentId=c.parentId?nodes.get(c.parentId)!:parent
    c.gridIds=c.gridIds.map(grid);c.blockIds=c.blockIds?.map(block)
    if(c.frame)c.frame.gridId=grid(c.frame.gridId)
  }
  const keys=new Map<string,string>()
  for(const j of p.joints){
    keys.set(j.id,crypto.randomUUID());j.id=keys.get(j.id)!
    j.baseGridId=grid(j.baseGridId);j.topGridId=grid(j.topGridId)
    j.baseBlockId=block(j.baseBlockId)
    if(j.topBlockId)j.topBlockId=block(j.topBlockId)
  }
  for(const a of p.poses){
    let pose=into.poses.find(v=>v.frame===a.frame)
    if(!pose)into.poses.push(pose={name:a.name,frame:a.frame,joints:{}})
    Object.assign(pose.joints,channels(a.joints,keys))
    Object.assign(pose.offsets??={},channels(a.offsets??{},keys))
  }
  into.grids.push(...p.grids);into.components.push(...p.components);into.joints.push(...p.joints)
  return root
}
