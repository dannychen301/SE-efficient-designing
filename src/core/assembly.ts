import type {Project,Component} from '../types.ts'

export function validateAssembly(components:Component[]){
  const parents=new Map(components.map(c=>[c.id,c.parentId]))
  const seen=new Set<string>()
  for(const c of components){
    const path=new Set<string>()
    let at:string|null=c.id
    while(at!==null){
      if(!at||!parents.has(at)||path.has(at))throw Error('组件层级存在循环或无效父级')
      path.add(at)
      at=parents.get(at)!
    }
    for(const id of c.gridIds){
      if(seen.has(id))throw Error('网格不能重复归属于多个组件')
      seen.add(id)
    }
  }
}

export function branch(p:Project,id:string){
  const ids=new Set([id])
  for(const parent of ids)for(const c of p.components)if(c.parentId===parent)ids.add(c.id)
  return p.components.filter(c=>ids.has(c.id))
}

export function organize(p:Project,kind:'grid'|'component',id:string,parent:string,name:string){
  const to=p.components.find(c=>c.id===parent)
  const node=(kind==='grid'?p.grids:p.components).find(x=>x.id===id)
  if(!node||!to||!name.trim())throw Error('名称或目标组件无效')
  if(kind==='component'){
    const c=node as Component
    if(c.parentId===null && id!==parent)throw Error('根装配体不能移动')
    if(c.parentId!==null){
      if(branch(p,id).includes(to))throw Error('不能移入自身或下级组件')
      c.parentId=parent
    }
  }else if(!to.gridIds.includes(id)){
    for(const c of p.components)c.gridIds=c.gridIds.filter(g=>g!==id)
    to.gridIds.push(id)
  }
  node.name=name.trim()
}

// Display each grid once, including disconnected islands and closed loops.
export function mechanicalRows(p:Project,closed:Set<string>){
  const incoming=new Set(p.joints.map(j=>j.topGridId))
  const rows:{grid:Project['grids'][number];depth:number;hasChildren:boolean}[]=[]
  const seen=new Set<string>()
  function visit(id:string,depth:number,visible:boolean){
    if(seen.has(id))return
    const grid=p.grids.find(g=>g.id===id)
    if(!grid)return
    seen.add(id)
    const children=p.joints.filter(j=>j.baseGridId===id)
    if(visible)rows.push({grid,depth,hasChildren:children.some(j=>!seen.has(j.topGridId))})
    for(const j of children)visit(j.topGridId,depth+1,visible&&!closed.has(id))
  }
  for(const g of p.grids)if(!incoming.has(g.id))visit(g.id,0,true)
  for(const g of p.grids)visit(g.id,0,true)
  return rows
}
