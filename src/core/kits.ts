import {basis,oriented,snapshot,span,pruneDefinitions} from './definitions.ts'
import {Matrix4,Vector3} from 'three'
import type {Block,Component,Project,Vec3,CatalogItem} from '../types.ts'
import {DIRECTIONS} from './document.ts'
import {insertPart} from './module-file.ts'
import {cloneBranch,members} from './parts.ts'
import {cloneNative,copyArray,transformFrame} from './transform.ts'
import {branch} from './assembly.ts'

type Axis='X'|'Y'|'Z'
const vec=(p:Vec3)=>new Vector3(...p)

export function arrayParts(p:Project,c:Component,catalog:CatalogItem[],mode:string,n:number,m:number,a:Axis,b:Axis,dx:number,dy:number,link:boolean){
  const ids=members(p,c.id),f=c.frame!
  const g=p.grids.find(g=>g.id===f?.gridId)
  if(!g||!ids.length)throw Error('阵列需要单网格组件及局部轴')
  if(mode!=='矩形')m=1
  if(mode==='环形'&&![2,4].includes(n))throw Error('格点环形支持 2 或 4 份，请先设置局部轴原点')
  if(![n,m,dx,dy].every(Number.isSafeInteger)||n<2||m<1||n*m>128||n*m*ids.length>20000)throw Error('数量或间距无效，最多 128 份、2 万块')
  if(m>1&&a===b)throw Error('矩形的两个轴必须不同')
  const index=(axis:Axis)=>'XYZ'.indexOf(axis)
  const dir=(axis:Axis)=>new Vector3().setComponent(index(axis),1).applyMatrix4(basis(f))
  const axisIndex=dir(a).toArray().findIndex(Boolean)
  const wanted=new Set(ids)
  const selected=g.blocks.filter(v=>wanted.has(v.id))
  if(selected.length!==ids.length)throw Error('阵列需要单网格组件')
  const source=structuredClone(c)
  const originalLinks=selected.map(v=>v.link)
  const count=g.blocks.length,parts=p.components.length
  let definition:ReturnType<typeof snapshot>|undefined
  try{
    if(link)for(const v of selected)v.link??=crypto.randomUUID()
    if(link&&branch(p,c.id).length===1&&!c.definitionId){
      source.definitionId=crypto.randomUUID()
      definition=snapshot(source,selected,1)
    }
    const steps=[]
    for(let i=1;i<n*m;i++){
      const offset=dir(a).multiplyScalar(i%n*dx).addScaledVector(dir(b),Math.floor(i/n)*dy).toArray() as Vec3
      const o=mode==='环形'?{kind:'rotate' as const,duplicate:true,axis:'XYZ'[axisIndex] as Axis,turns:i*4/n*dir(a).getComponent(axisIndex),origin:f.origin}:{kind:'copy' as const,offset}
      steps.push(o)
    }
    const copies=copyArray(p,ids,catalog,g.id,steps)
    for(let i=1;i<n*m;i++){
      const made=copies[i-1],o=steps[i-1]
      const map=new Map(ids.map((id,k)=>[id,made[k]]))
      const copy=cloneBranch(p,c,map)
      if(link)copy.definitionId=source.definitionId
      copy.name=c.name+' · '+(i+1)
      for(const node of branch(p,copy.id))if(node.frame)Object.assign(node.frame,transformFrame(node.frame.origin,node.frame.forward,node.frame.up,o))
      if(link){
        const copied=new Map(g.blocks.slice(count+(i-1)*selected.length,count+i*selected.length).map(v=>[v.id,v]))
        for(const src of selected)copied.get(map.get(src.id)!)!.link=src.link
      }
    }
  }catch(e){
    g.blocks.length=count;p.components.length=parts
    selected.forEach((v,i)=>{if(originalLinks[i])v.link=originalLinks[i];else delete v.link})
    throw e
  }
  if(definition){(p.definitions??=[]).push(definition);c.definitionId=definition.id}
}
// A link propagates editable finish and terminal values only. Placement and names stay local.
export function syncLinks(p:Project,old:Project){
  if(!p.grids.some(g=>g.blocks.some(b=>b.link)))return
  const before=new Map(old.grids.flatMap(g=>g.blocks.filter(b=>b.link).map(b=>[b.id,b] as const)))
  const groups=new Map<string,Block[]>()
  for(const g of p.grids)for(const b of g.blocks)if(b.link){
    const key=JSON.stringify([b.link,b.type,b.subtype,g.size])
    if(!groups.has(key))groups.set(key,[])
    groups.get(key)!.push(b)
  }
  for(const group of groups.values())for(const key of ['color','colorHex','skin','enabled','settings','showInTerminal','showOnHUD'] as const){
    const src=group.find(b=>before.has(b.id)&&JSON.stringify(before.get(b.id)![key])!==JSON.stringify(b[key]))
    if(src)for(const b of group)Object.assign(b,{[key]:structuredClone(src[key])})
  }
}
export function fitKit(source:Project,anchor:Vec3,face:Vec3,dest:Vec3,normal:Vec3,turn:number){
  const part=structuredClone(source)
  if(part.grids.length!==1||part.joints.length)throw Error('吸附需要单网格固定零件')
  const target=vec(normal).negate()
  const up=(d:Vector3)=>Math.abs(d.y)===1?new Vector3(0,0,1):new Vector3(0,1,0)
  const matrix=(z:Vector3,y:Vector3)=>new Matrix4().makeBasis(y.clone().cross(z),y,z)
  const r=matrix(target,up(target).applyAxisAngle(target,turn*Math.PI/2)).multiply(matrix(vec(face),up(vec(face))).invert())
  const point=(v:Vec3)=>vec(v).sub(vec(anchor)).applyMatrix4(r).add(vec(dest)).add(vec(normal))
  const name=(d:string)=>Object.keys(DIRECTIONS).find(k=>vec(DIRECTIONS[k]).distanceTo(vec(DIRECTIONS[d]).applyMatrix4(r))<1e-5)!
  for(const block of part.grids[0].blocks){
    const f=vec(DIRECTIONS[block.forward]),u=vec(DIRECTIONS[block.up]),[x,y,z]=block.dimensions??[1,1,1]
    const diagonal=f.clone().cross(u).multiplyScalar(x-1).addScaledVector(u,y-1).addScaledVector(f,z-1)
    const lo=point(block.min),hi=point(diagonal.toArray().map((v,i)=>block.min[i]+Math.abs(v)) as Vec3)
    block.min=lo.min(hi).round().toArray()
    block.forward=name(block.forward);block.up=name(block.up)
  }
  for(const c of part.components)if(c.frame){
    const f=c.frame
    f.origin=point(f.origin).multiplyScalar(2).round().divideScalar(2).toArray()
    f.forward=name(f.forward);f.up=name(f.up)
  }
  return part
}
export function weld(p:Project,part:Project,id:string,parent:string){
  const target=p.grids.find(g=>g.id===id)!
  if(part.grids.length!==1||part.joints.length||target.size!==part.grids[0].size)throw Error('仅支持同尺寸的单网格固定零件')
  const root=insertPart(p,part,parent),added=p.grids.pop()!
  target.blocks.push(...added.blocks)
  for(const c of branch(p,root.id)){
    c.gridIds=[]
    if(c.frame)c.frame.gridId=id
  }
  for(const group of added.groupEdits??[]){
    const existing=target.groupEdits?.find(v=>v.name===group.name)
    if(existing)existing.ids.push(...group.ids)
    else (target.groupEdits??=[]).push(group)
  }
  return root
}

export function publishShape(p:Project,id:string,cells:(b:Block)=>string[],fresh:()=>string){
  const src=p.components.find(n=>n.id===id)!
  const grid=p.grids.find(g=>g.id===src.frame?.gridId)
  if(!grid||!src.frame)throw Error('需要局部轴')
  const byId=new Map(grid.blocks.map(b=>[b.id,b]))
  const ends=new Set(p.joints.flatMap(j=>[j.baseBlockId,j.topBlockId]))
  const parents=new Set(p.components.map(c=>c.parentId))
  function leaf(c:Component){
    if(!c.frame||c.frame.gridId!==grid!.id||parents.has(c.id))throw Error('同步结构只支持同一网格的末级组件')
    const blocks=(c.blockIds??[]).map(key=>byId.get(key))
    if(blocks.some(b=>!b||ends.has(b.id)))throw Error('无法同步机械连接或跨网格组件')
    return blocks as Block[]
  }
  const original=leaf(src)
  const existing=p.definitions?.find(d=>d.id===src.definitionId)
  const priorKeys=new Set(existing?.slots.map(s=>s.key)??original.map(b=>b.link).filter(Boolean))
  if(!original.some(b=>b.link&&priorKeys.has(b.link)))throw Error('缺少与定义相同的关联块')
  const targets=p.components.filter(n=>{
    if(n===src)return false
    if(existing)return n.definitionId===existing.id
    // Legacy v1 has only block links. Never overwrite a component with partial overlap.
    if(n.definitionId||!n.parentId||n.blockIds?.length!==priorKeys.size)return false
    const keys=new Set(n.blockIds?.map(k=>byId.get(k)?.link))
    return keys.size===priorKeys.size&&[...priorKeys].every(k=>keys.has(k))
  })
  if(!targets.length)throw Error('找不到同组副本')
  const blocks=original.map(b=>({...b,link:b.link??crypto.randomUUID()}))
  const definition=snapshot({...src,definitionId:existing?.id??crypto.randomUUID()},blocks,(existing?.revision??0)+1)
  const omit=new Set(targets.flatMap(n=>n.blockIds??[]))
  const used=new Set(grid.blocks.filter(b=>!omit.has(b.id)).flatMap(cells))
  const next:Block[]=[],assignments=new Map<Component,string[]>()
  const ids=new Set(p.grids.flatMap(g=>g.blocks.map(b=>b.id)))
  for(const c of targets){
    const old=leaf(c),f=c.frame!,r=basis(f)
    const prior=new Map(old.filter(b=>b.link).map(b=>[b.link,b]))
    if(![...prior.keys()].some(k=>priorKeys.has(k))||prior.size!==old.filter(b=>b.link).length)
      throw Error('副本已解除关联或局部标识重复，取消同步')
    const refs=new Map(blocks.map(b=>{
      let key=prior.get(b.link)?.id
      if(!key){
        key=fresh()
        if(!key||ids.has(key))throw Error('新方块标识冲突')
        ids.add(key)
      }
      return [b.id,key]
    }))
    for(const [index,slot] of definition.slots.entries()){
      const b=blocks[index],v=structuredClone(b)
      const previous=prior.get(slot.key)
      v.id=refs.get(b.id)!
      if(previous)v.name=previous.name
      v.forward=oriented(slot.forward,r);v.up=oriented(slot.up,r)
      v.min=vec(slot.center).applyMatrix4(r).add(vec(f.origin)).sub(span(v)).toArray()
      if(!v.min.every(Number.isSafeInteger))throw Error('局部轴未对齐格点')
      if(v.nativeXml)v.nativeXml=cloneNative(v.nativeXml,v.id,refs)
      for(const key of cells(v)){
        if(used.has(key))throw Error('同步时发生占格冲突 '+key)
        used.add(key)
      }
      next.push(v)
    }
    assignments.set(c,[...refs.values()])
  }
  // Commit only after validating every destination and native reference.
  original.forEach((b,i)=>b.link=blocks[i].link)
  src.definitionId=definition.id
  p.definitions=[...(p.definitions??[]).filter(d=>d.id!==definition.id),definition]
  for(const [c,keys] of assignments){c.blockIds=keys;c.definitionId=definition.id}
  grid.blocks=grid.blocks.filter(b=>!omit.has(b.id)).concat(next)
  const keep=new Set(grid.blocks.map(b=>b.id))
  for(const group of grid.groupEdits??[])group.ids=group.ids.filter(key=>keep.has(key))
  return targets.length
}

// A component definition owns whole slots. Partially detaching an instance
// would allow the next publish to remove and recreate its detached blocks.
export function detachInstances(p:Project,ids:string[]){
  const chosen=new Set(ids)
  for(const c of p.components){
    if(!c.definitionId||!c.blockIds?.some(id=>chosen.has(id)))continue
    delete c.definitionId
    for(const id of c.blockIds)chosen.add(id)
  }
  for(const g of p.grids)for(const b of g.blocks)if(chosen.has(b.id))delete b.link
  pruneDefinitions(p)
}
