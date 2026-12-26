import assert from 'node:assert/strict'
import {newProject,STARTER_CATALOG} from '../src/types.ts'
import {arrayParts,publishShape,syncLinks,fitKit,weld} from '../src/core/kits.ts'
import {extractPart} from '../src/core/module-file.ts'
import {decodeProject,DIRECTIONS} from '../src/core/document.ts'
const block=(id,min)=>({id,min,dimensions:[1,1,1],type:'CubeBlock',subtype:'LargeBlockArmorBlock',name:id,forward:'Forward',up:'Up'})
const model=newProject()
const g=model.grids[0]
g.blocks=[block('B',[1,0,0])]
model.components[0].blockIds=[]
model.components.push({id:'wing',name:'翼',gridIds:[],parentId:model.components[0].id,blockIds:['B'],frame:{gridId:g.id,origin:[0,0,0],forward:'Forward',up:'Up'}})
const cells=b=>[b.min.join(',')]
for(const [mode,n,m] of [['线性',3,1],['矩形',3,2],['环形',4,1]]){
 const p=structuredClone(model),grid=p.grids[0]
 arrayParts(p,p.components[1],STARTER_CATALOG,mode,n,m,'Y','X',1,2,true)
 assert.equal(grid.blocks.length,n*m)
 assert.equal(new Set(grid.blocks.flatMap(cells)).size,n*m)
 const old=decodeProject(structuredClone(p))
 grid.blocks[0].colorHex='#ff3322';grid.blocks[0].enabled=false
 syncLinks(p,old)
 assert.ok(grid.blocks.every(b=>b.colorHex==='#ff3322'&&!b.enabled))
 assert.ok(old.grids[0].blocks.every(b=>b.link))
 grid.blocks.push(block('extra',[1,0,1]))
 p.components[1].blockIds.push('extra')
 assert.equal(publishShape(p,'wing',cells,()=>crypto.randomUUID()),n*m-1)
 assert.equal(new Set(grid.blocks.flatMap(cells)).size,2*n*m)
 decodeProject(p)
}
const part=extractPart(model,['B'],model.components[1])
for(const face of Object.values(DIRECTIONS))for(const normal of Object.values(DIRECTIONS))for(let i=0;i<4;i++){
 const fit=fitKit(part,[1,0,0],face,[1,0,0],normal,i)
 const p=structuredClone(model)
 weld(p,fit,g.id,p.components[0].id)
 assert.equal(p.grids.length,1)
 assert.deepEqual(p.grids[0].blocks[1].min,normal.map((v,i)=>v+(i===0?1:0)))
 decodeProject(p)
}
assert.throws(()=>arrayParts(model,model.components[1],STARTER_CATALOG,'线性',2,1,'X','Z',0,1,false),/占用/)
console.log('3 arrays, link persistence, shape replication, 144 mounting transforms and conflict rejection passed')
