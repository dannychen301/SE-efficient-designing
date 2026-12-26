import assert from 'node:assert/strict'
import {newProject,STARTER_CATALOG} from '../src/types.ts'
import {arrayParts,publishShape,detachInstances} from '../src/core/kits.ts'
import {extractPart,insertPart} from '../src/core/module-file.ts'
import {decodeProject} from '../src/core/document.ts'

const cube=(id,x,y=0)=>({id,type:'CubeBlock',subtype:'LargeBlockArmorBlock',forward:'Forward',up:'Up',min:[x,y,0],dimensions:[1,1,1],name:id})
const cells=b=>[b.min.join(',')]
const fresh=()=>crypto.randomUUID()
const p=newProject()
const g=p.grids[0],root=p.components[0]
g.blocks=[cube('A',0),cube('B',1),cube('wall',6)]
root.blockIds=['wall']
const c={id:'wing',name:'翼',parentId:root.id,gridIds:[],blockIds:['A','B'],frame:{gridId:g.id,origin:[0,0,0],forward:'Forward',up:'Up'}}
p.components.push(c)
function array(link=true,n=3){
 arrayParts(p,c,STARTER_CATALOG,'线性',n,1,'X','Z',3,1,link)
}
function atomic(fn){
 const before=structuredClone(p)
 assert.throws(fn)
 assert.deepEqual(p,before)
}
atomic(()=>array())
g.blocks[2].min=[6,1,0]
array()
const family=p.components.slice(1)
assert.ok(family.every(x=>x.definitionId===p.definitions[0].id))
assert.equal(p.definitions.length,1)
assert.equal(p.definitions[0].revision,1)
assert.equal(p.definitions[0].slots.length,2)
assert.equal(decodeProject(JSON.parse(JSON.stringify(p))).components.at(-1).definitionId,c.definitionId)
const invalid=structuredClone(p)
invalid.definitions[0].slots[0].center[1]=0.2
assert.throws(()=>decodeProject(invalid))
const firstIds=family[1].blockIds.slice()
g.blocks.push(cube('new',0,1));c.blockIds.push('new')
const publish=()=>publishShape(p,c.id,cells,fresh)
atomic(publish)
g.blocks[2].min=[9,1,0]
assert.equal(publish(),2)
assert.equal(p.definitions[0].revision,2)
assert.deepEqual(family[1].blockIds.slice(0,2),firstIds)
assert.equal(family[1].blockIds.length,3)
decodeProject(p)
const saved=extractPart(p,c.blockIds,c)
const imported=insertPart(p,saved,root.id)
assert.equal(imported.definitionId,undefined)
assert.ok(p.grids.at(-1).blocks.every(b=>!b.link))
const legacy=structuredClone(p)
delete legacy.definitions
for(const node of legacy.components)delete node.definitionId
legacy.components[2].blockIds.pop()
const retained=structuredClone(legacy.components[2])
assert.equal(publishShape(legacy,c.id,cells,fresh),1)
assert.deepEqual(legacy.components[2],retained)
assert.equal(legacy.definitions.length,1)
detachInstances(p,[family[1].blockIds[0]])
assert.equal(family[1].definitionId,undefined)
assert.ok(g.blocks.filter(b=>family[1].blockIds.includes(b.id)).every(b=>!b.link))
assert.ok(c.definitionId)
assert.equal(publish(),1)
assert.equal(p.definitions[0].revision,3)
console.log('PASS: transactional array and publish, revisions, orphan protection, import isolation, exact legacy upgrade')

// A 2×1×1 member rotates to a 1×1×2 member. Its centre lies on a half-cell.
const round=newProject(),ring=round.grids[0]
ring.blocks=[{...cube('wide',2,0),dimensions:[2,1,1]}]
round.components[0].blockIds=[]
const arm={id:'arm',parentId:round.components[0].id,name:'arm',blockIds:['wide'],gridIds:[],frame:{gridId:ring.id,origin:[0,0,0],forward:'Forward',up:'Up'}}
round.components.push(arm)
arrayParts(round,arm,STARTER_CATALOG,'环形',4,1,'Y','X',0,0,true)
const shape=()=>ring.blocks.map(({min,forward,up})=>[min.join(','),forward,up])
const before=shape()
assert.deepEqual(round.definitions[0].slots[0].center,[2.5,0,0])
publishShape(round,'arm',cells,fresh)
assert.deepEqual(shape(),before)
console.log('PASS: asymmetric multi-cell ring centres and orientation')
