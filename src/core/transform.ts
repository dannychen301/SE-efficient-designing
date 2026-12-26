import {Matrix4,Quaternion,Vector3} from 'three'
import type {Block,CatalogItem,Project,Vec3} from '../types.ts'
import {DIRECTIONS} from './document.ts'
import {mirrorOrientation} from './symmetry.ts'

export type TransformOptions = {
  kind:'move'|'copy'|'rotate'|'mirror'
  offset?:Vec3
  axis?:'X'|'Y'|'Z'
  origin?:Vec3
  turns?:number
  plane?:number
  duplicate?:boolean
  gridId?:string
  gridMap?:Map<string,string>
}
const v=(p:Vec3)=>new Vector3(...p)
function direction(d:Vector3){
  const name=Object.keys(DIRECTIONS).find(k=>v(DIRECTIONS[k]).distanceTo(d)<1e-6)
  if(!name) throw Error('方向未对齐网格轴')
  return name
}
function operation(o:TransformOptions){
  const axis='XYZ'.indexOf(o.axis??'Y')
  const normal=new Vector3().setComponent(axis,1)
  const pivot=v(o.origin??[0,0,0]), delta=v(o.offset??[0,0,0])
  const plane=o.plane??pivot.getComponent(axis)
  if(!delta.toArray().every(Number.isSafeInteger)||!pivot.toArray().every(Number.isFinite)||
    !Number.isSafeInteger(o.turns??1)||!Number.isFinite(plane)) throw Error('平移和旋转次数须为整数，原点和对称面须有效')
  const q=new Quaternion().setFromAxisAngle(normal,o.kind==='rotate'?((o.turns??1)%4)*Math.PI/2:0)
  function vector(d:Vector3){return o.kind==='mirror'?d.reflect(normal):d.applyQuaternion(q)}
  function point(p:Vector3){
    if(o.kind==='mirror') p.setComponent(axis,2*plane-p.getComponent(axis))
    else p.sub(pivot).applyQuaternion(q).add(pivot)
    return p.add(delta)
  }
  return {q,point,vector,face:(d:string)=>direction(vector(v(DIRECTIONS[d])))}
}
export function transformFrame(origin:Vec3,forward:string,up:string,options:TransformOptions){
  const t=operation(options)
  return {origin:t.point(v(origin)).toArray() as Vec3,forward:t.face(forward),up:t.face(up)}
}
function occupied(b:Block,def?:CatalogItem){
  const [x,y,z]=b.dimensions??def?.dimensions??[1,1,1]
  const f=v(DIRECTIONS[b.forward]),u=v(DIRECTIONS[b.up])
  const d=f.clone().cross(u).multiplyScalar(x).addScaledVector(u,y).addScaledVector(f,z)
  return d.toArray().map(Math.abs) as Vec3
}
export function cloneNative(xml:string,id:string,refs:Map<string,string>){
  const doc=new DOMParser().parseFromString(xml,'application/xml')
  if(doc.querySelector('parsererror')) throw Error('原版数据无法解析，取消复制')
  const root=doc.documentElement
  const entity=Array.from(root.children).find(c=>c.localName==='EntityId')??root.appendChild(doc.createElement('EntityId'))
  for(const node of Array.from(root.querySelectorAll('EntityId,TopBlockId,ParentEntityId,BlockEntityId,GridEntityId'))){
    const target=node.textContent?.trim()
    if(target && refs.has(target)) node.textContent=refs.get(target)!
    else if(target && target!=='0' && (node.localName==='TopBlockId'||node.localName==='ParentEntityId')) throw Error('复制会留下未配对的机械引用')
  }
  entity.textContent=id
  return new XMLSerializer().serializeToString(root)
}

// Cell centres have integer coordinates. A grid pose instead maps the lower corner of cell zero.
// Only append-only copies on one grid can share these indexes. The caller owns rollback.
type CopyIndex={taken?:Map<string,string>,used?:Set<string>}
export function copyArray(project:Project,blockIds:string[],catalog:readonly CatalogItem[],gridId:string,steps:TransformOptions[]){
  const index:CopyIndex={}
  return steps.map(step=>applyTransform(project,blockIds,catalog,{...step,gridId,duplicate:true},index))
}
export function transformBlocks(project:Project,blockIds:string[],catalog:readonly CatalogItem[],options:TransformOptions):string[]{
  return applyTransform(project,blockIds,catalog,options)
}
function applyTransform(project:Project,blockIds:string[],catalog:readonly CatalogItem[],options:TransformOptions,index?:CopyIndex):string[]{
  const ids=new Set(blockIds)
  const grids=project.grids.filter(g=>g.blocks.some(b=>ids.has(b.id)))
  const grid=options.gridId?grids.find(g=>g.id===options.gridId):grids[0]
  if(!grid||grids.flatMap(g=>g.blocks.filter(b=>ids.has(b.id))).length!==ids.size) throw Error('请选择有效方块和参考网格')
  const mirror=options.kind==='mirror', copy=options.kind==='copy'||(options.duplicate??mirror)
  const axis=options.axis??'Y'
  if(mirror) options={...options,plane:options.plane??grid.symmetry?.[axis]}
  const t=operation(options)
  const others=new Set(grids.filter(g=>g!==grid).map(g=>g.id))
  if(index&&others.size)throw Error("阵列需要单网格组件")
  if(others.size&&(grids.some(g=>g!==grid&&g.blocks.some(b=>!ids.has(b.id)))))
    throw Error('跨网格变换支持平移、复制或旋转，请完整选择参考网格以外的子网格')
  const joints=project.joints.filter(j=>ids.has(j.baseBlockId)||j.topBlockId&&ids.has(j.topBlockId)||
    others.has(j.baseGridId)||others.has(j.topGridId)||!j.topBlockId&&j.topGridId===grid.id)
  if(joints.some(j=>!ids.has(j.baseBlockId)||!(j.topBlockId?ids.has(j.topBlockId):others.has(j.topGridId))))
    throw Error('不能拆开机械连接，请连同完整子网格一起移动或旋转或镜像')
  const defs=new Map(catalog.filter(d=>d.size===grid.size).map(d=>[d.type+'|'+d.subtype,d]))
  const lookup=(b:Block)=>defs.get(b.type+'|'+b.subtype)
  const pending=new Map<string,Block>()
  const used=index?.used??new Set(project.grids.flatMap(g=>[g.entityId,...g.blocks.map(b=>b.id)]))
  if(index)index.used=used
  let next=BigInt(Date.now())*1000000n+BigInt(Math.floor(Math.random()*1000000))
  function allocate(){
    while(used.has(String(++next))) { /* avoid collisions with originals */ }
    used.add(String(next))
    return String(next)
  }
  const refs=new Map<string,string>(), newGrids=new Map<string,string>()
  if(copy){
    for(const id of ids) refs.set(id,allocate())
    for(const g of grids) if(others.has(g.id)){
      const id=allocate()
      newGrids.set(g.id,id)
      refs.set(g.entityId,id)
    }
  }
  function duplicate(b:Block){
    delete b.link
    b.id=refs.get(b.id)!
    if(b.nativeXml) b.nativeXml=cloneNative(b.nativeXml,b.id,refs)
  }
  for(const b of grid.blocks){
    if(!ids.has(b.id)) continue
    const def=lookup(b), size=occupied(b,def)
    const center=t.point(v(b.min).addScaledVector(v(size).subScalar(1),.5))
    const out=structuredClone(b)
    if(mirror){
      if(!def) throw Error('缺少镜像定义，请加载本机 Content：'+b.subtype)
      const mapped=mirrorOrientation(def,b.forward,b.up,axis)
      if(mapped.offset)center.add(v(mapped.offset))
      out.forward=mapped.forward
      out.up=mapped.up
      if(mapped.subtype&&mapped.subtype!==b.subtype){
        out.subtype=mapped.subtype
        const other=lookup(out)
        if(!other) throw Error('未加载镜像配对方块：'+mapped.subtype)
        out.dimensions=other.dimensions??b.dimensions
      }
    }else{
      out.forward=t.face(b.forward)
      out.up=t.face(b.up)
    }
    const extent=occupied(out,lookup(out))
    const expected=t.vector(v(size)).toArray().map(x=>Math.round(Math.abs(x)))
    if(extent.some((n,i)=>expected[i]!==n)) throw Error('镜像方块尺寸或朝向不匹配：'+b.subtype)
    out.min=center.addScaledVector(v(extent).subScalar(1),-.5).toArray().map(x=>{
      if(!Number.isSafeInteger(Math.round(x))||Math.abs(x-Math.round(x))>1e-6) throw Error('变换后无法对齐格点，请调整原点或对称面')
      return Math.round(x)||0
    }) as Vec3
    if(copy) duplicate(out)
    pending.set(b.id,out)
  }
  const taken=index?.taken??new Map<string,string>()
  function reserve(b:Block,check:boolean){
    const [w,h,d]=occupied(b,lookup(b))
    if(w*h*d>1000000) throw Error('方块尺寸异常')
    for(let x=0;x<w;x++) for(let y=0;y<h;y++) for(let z=0;z<d;z++){
      const key=[x+b.min[0],y+b.min[1],z+b.min[2]].join(',')
      if(check&&taken.has(key)) throw Error('目标格已被占用 ('+key+') · '+taken.get(key))
      taken.set(key,b.subtype)
    }
  }
  if(!index?.taken)for(const b of grid.blocks) if(copy||!ids.has(b.id)) reserve(b,false)
  if(index)index.taken=taken
  for(const b of pending.values()) reserve(b,true)
  const unit=grid.size==='Large'?2.5:.5
  const local=(p:Vector3)=>t.point(p.divideScalar(unit).subScalar(.5)).addScalar(.5).multiplyScalar(unit)
  const rot=new Quaternion(...grid.quaternion).normalize(), inv=rot.clone().invert()
  const worldQ=rot.clone().multiply(t.q).multiply(inv)
  const base=v(grid.position)
  // Prepare independent grid, joint and pose IDs before changing the model.
  const moving=grids.filter(g=>others.has(g.id)).map(g=>{
    if(!copy)return mirror?structuredClone(g):g
    const id=newGrids.get(g.id)!
    const child={...structuredClone(g),id,entityId:id,nativeXml:undefined,name:g.name+' 副本'}
    child.blocks.forEach(duplicate)
    child.groupEdits=child.groupEdits?.map(group=>({...group,ids:group.ids.map(id=>refs.get(id)!).filter(Boolean)}))
    return child
  })
  // Two reflections restore a right-handed basis. Reflect each child
  // about its local X=0 metre plane (cell centre coordinate -0.5).
  if(mirror)for(const child of moving){
    const sub={...project,grids:[child],joints:[],poses:[],components:[]}
    transformBlocks(sub,child.blocks.map(b=>b.id),catalog,{kind:'mirror',axis:'X',plane:-.5,duplicate:false})
    if(child.symmetry?.X!=null)child.symmetry.X=-1-child.symmetry.X
    if(child.viewAnchor)child.viewAnchor[0]=-child.viewAnchor[0]
  }
  const jointIds=new Map<string,string>()
  const links=joints.map(j=>{
    if(!copy)return j
    const id=crypto.randomUUID()
    jointIds.set(j.id,id)
    return {...structuredClone(j),id,baseGridId:newGrids.get(j.baseGridId)??j.baseGridId,
      topGridId:newGrids.get(j.topGridId)??j.topGridId,baseBlockId:refs.get(j.baseBlockId)!,
      topBlockId:j.topBlockId?refs.get(j.topBlockId):undefined}
  })
  // Commit only after validating all target cells and joint endpoints.
  if(copy) for(const b of pending.values()) grid.blocks.push(b)
  else grid.blocks=grid.blocks.map(b=>pending.get(b.id)??b)
  for(const g of moving){
    g.position=local(v(g.position).sub(base).applyQuaternion(inv)).applyQuaternion(rot).add(base).toArray()
    if(mirror){
      const basis=new Matrix4().makeRotationFromQuaternion(new Quaternion(...g.quaternion))
      const columns=[0,1,2].map(i=>{
        const d=new Vector3().setFromMatrixColumn(basis,i).applyQuaternion(inv)
        return t.vector(d).applyQuaternion(rot).multiplyScalar(i===0?-1:1)
      })
      g.quaternion=new Quaternion().setFromRotationMatrix(basis.makeBasis(columns[0],columns[1],columns[2])).normalize().toArray()
      if(!copy)Object.assign(project.grids.find(x=>x.id===g.id)!,g)
    }else g.quaternion=worldQ.clone().multiply(new Quaternion(...g.quaternion)).normalize().toArray()
  }
  for(const j of links) if(j.baseGridId===grid.id){
    j.pivot=local(v(j.pivot)).toArray()
    j.axis=t.vector(v(j.axis)).toArray()
  }
  if(mirror)for(const j of links){
    if(j.baseGridId!==grid.id){
      j.pivot[0]*=-1;j.axis[0]*=-1
    }
    if(j.kind==='piston')continue
    j.angle*=-1;j.referenceAngle*=-1
    if(Number.isFinite(j.min)&&Number.isFinite(j.max))[j.min,j.max]=[-j.max,-j.min]
    if(!copy)for(const pose of project.poses)if(Object.hasOwn(pose.joints,j.id))pose.joints[j.id]*=-1
  }
  if(copy){
    project.grids.push(...moving)
    project.components.find(c=>c.parentId===null)?.gridIds.push(...newGrids.values())
    project.joints.push(...links)
    for(const pose of project.poses) for(const [source,target] of jointIds){
      if(Object.hasOwn(pose.joints,source)) pose.joints[target]=pose.joints[source]*(mirror&&links.find(j=>j.id===target)?.kind!=='piston'?-1:1)
      if(pose.offsets&&Object.hasOwn(pose.offsets,source)) pose.offsets[target]=pose.offsets[source]
    }
    for(const [source,target] of newGrids) options.gridMap?.set(source,target)
  }
  return blockIds.map(id=>refs.get(id)??id)
}

