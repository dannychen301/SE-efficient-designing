import type {Block,CatalogItem,Grid,Vec3} from '../types.ts'
import {mirrorOrientation,axes} from './symmetry.ts'

export function reflectBuild(grid:Grid,source:Block,lookup:(b:Block)=>CatalogItem|undefined,extent:(b:Block)=>Vec3){
  const blocks=[source]
  for(const [i,axis] of axes.entries()){
    const plane=grid.symmetry?.[axis]
    if(plane==null)continue
    for(const b of [...blocks]){
      const size=extent(b)
      const min=[...b.min] as Vec3
      min[i]=2*plane-min[i]-size[i]+1

      const def=lookup(b)
      if(!def)throw Error('缺少镜像方块定义')
      const {offset,...mapped}=mirrorOrientation(def,b.forward,b.up,axis)
      if(offset)for(let j=0;j<3;j++)min[j]+=offset[j]
      if(min.every((v,k)=>v===b.min[k]))continue
      const out={...b,...mapped,min,subtype:mapped.subtype||b.subtype}
      const paired=lookup(out)
      if(!paired)throw Error('未加载配对方块 '+out.subtype)
      out.dimensions=paired.dimensions??b.dimensions
      if(extent(out).some((v,k)=>v!==size[k]))throw Error('镜像尺寸不匹配')
      blocks.push(out)
    }
  }
  return blocks.slice(1)
}
