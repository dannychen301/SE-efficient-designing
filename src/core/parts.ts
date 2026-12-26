import {pruneDefinitions} from './definitions.ts'
import type {Project,Component} from '../types.ts'
import {branch} from './assembly.ts'

// Each physical block has one direct design owner. Tree grid links are bookmarks only.
export function reconcileParts(p:Project){
  const root=p.components.find(c=>c.parentId===null)!
  const remaining=new Set(p.grids.flatMap(g=>g.blocks.map(b=>b.id)))
  for(const c of p.components){
    if(c.frame&&!p.grids.some(g=>g.id===c.frame!.gridId))delete c.frame
    c.blockIds=(c.blockIds??[]).filter(id=>remaining.delete(id))
  }
  for(const id of remaining)root.blockIds!.push(id)
  if(p.definitions?.length){
    const links=new Map(p.grids.flatMap(g=>g.blocks.filter(b=>b.link).map(b=>[b.id,b.link!] as const)))
    const keys=new Map(p.definitions.map(d=>[d.id,new Set(d.slots.map(s=>s.key))]))
    for(const c of p.components)if(c.definitionId){
      const slots=keys.get(c.definitionId)
      if(!c.blockIds?.some(k=>slots?.has(links.get(k)!)))delete c.definitionId
    }
  }
  pruneDefinitions(p)
}

export function members(p:Project,id:string){
  return branch(p,id).flatMap(c=>c.blockIds??[])
}

export function assignParts(p:Project,target:Component,ids:string[]){
  const moved=new Set(ids)
  for(const c of p.components)c.blockIds=c.blockIds?.filter(id=>!moved.has(id))
  target.blockIds=[...(target.blockIds??[]),...moved]
}

export function cloneBranch(p:Project,source:Component,ids:Map<string,string>){
  const nodes=branch(p,source.id)
  const keys=new Map(nodes.map(c=>[c.id,crypto.randomUUID()]))
  const copies:Component[]=nodes.map(c=>({
    ...structuredClone(c),definitionId:undefined,id:keys.get(c.id)!,name:c===source?c.name+' 副本':c.name,
    parentId:c===source?(source.parentId??source.id):keys.get(c.parentId!)!,
    gridIds:[],blockIds:(c.blockIds??[]).map(id=>ids.get(id)!)
  }))
  p.components.push(...copies)
  return copies.find(c=>c.id===keys.get(source.id))!
}
