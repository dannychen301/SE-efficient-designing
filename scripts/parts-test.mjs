import assert from 'node:assert/strict'
import {newProject} from '../src/types.ts'
import {decodeProject} from '../src/core/document.ts'
import {assignParts,members,reconcileParts,cloneBranch} from '../src/core/parts.ts'
import {organize} from '../src/core/assembly.ts'
const p=newProject(), root=p.components[0], g=p.grids[0]
const block=id=>({id,subtype:'LargeBlockArmorBlock',type:'CubeBlock',name:id,min:[Number(id),0,0],up:'Up',forward:'Forward'})
g.blocks=['1','2','3'].map(block)
p.grids.push({...g,id:'child',entityId:'100',blocks:[block('4')]})
const arm={id:'arm',parentId:root.id,gridIds:['child'],name:'arm'}
const hand={id:'hand',parentId:'arm',gridIds:[],name:'hand'}
p.components.push(arm,hand)
assert.deepEqual(decodeProject(p).components[1].blockIds,['4'])
reconcileParts(p)
assignParts(p,arm,['1','4'])
assignParts(p,hand,['2'])
const before=JSON.stringify(p.grids)
organize(p,'grid',g.id,hand.id,'unchanged')
g.name=JSON.parse(before)[0].name
assert.deepEqual(members(p,'arm'),['1','4','2'])
assert.deepEqual(root.blockIds,['3'])
assert.equal(JSON.stringify(p.grids),before)
arm.frame={gridId:g.id,origin:[1,.5,0],forward:'Left',up:'Up'}
assert.deepEqual(decodeProject(p).components[1].frame,arm.frame)
const bad=structuredClone(p)
bad.components[2].blockIds.push('4')
assert.throws(()=>decodeProject(bad))
bad.components[2].blockIds=[]
bad.components[1].frame.up='Right'
assert.throws(()=>decodeProject(bad))
const copy=cloneBranch(p,arm,new Map([['1','5'],['2','6'],['4','7']]))
g.blocks.push(...['5','6','7'].map(block))
assert.deepEqual(members(decodeProject(p),copy.id),['5','7','6'])
g.blocks.pop()
reconcileParts(p)
assert.deepEqual(members(decodeProject(p),copy.id),['5','6'])
console.log('Legacy migration, split ownership, cross-grid parts, independent grid shortcuts, frames, nested copies and deletion passed')
