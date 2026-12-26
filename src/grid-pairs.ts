import type {CatalogItem, GridSize} from './types.ts'

// Starter armor has no Content metadata until the local catalogue loads.
const starter=new Map([
  ['LargeBlockArmorBlock','LightArmorBlock'],['SmallBlockArmorBlock','LightArmorBlock'],
  ['LargeHeavyBlockArmorBlock','HeavyArmorBlock'],['SmallHeavyBlockArmorBlock','HeavyArmorBlock']
])

export function indexGridPairs(catalog:CatalogItem[]){
  const pairs=new Map<CatalogItem,CatalogItem>()
  const groups=new Map<string,CatalogItem[]>()
  for(const item of catalog){
    const key=item.pair||(item.type==='CubeBlock'&&starter.get(item.subtype))
    if(!key)continue
    const group=groups.get(key)??[]
    group.push(item)
    groups.set(key,group)
  }
  for(const group of groups.values()){
    // Never silently pick an arbitrary variant when a mod has duplicate definitions.
    if(group.length!==2||group[0].size===group[1].size)continue
    pairs.set(group[0],group[1])
    pairs.set(group[1],group[0])
  }
  return (item:CatalogItem,size:GridSize)=>item.size===size?item:pairs.get(item)
}
