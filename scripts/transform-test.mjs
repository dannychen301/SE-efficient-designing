import assert from 'node:assert/strict'
import { transformBlocks, transformFrame } from '../src/core/transform.ts'
import { newProject, STARTER_CATALOG } from '../src/types.ts'
import { solvePose } from '../src/kinematics/pose.ts'
import { Vector3 } from 'three'
const project=newProject(), grid=project.grids[0]
const block=(id,min)=>({id,min,forward:'Forward',up:'Up',type:'CubeBlock',subtype:'LargeBlockArmorBlock',dimensions:[1,1,1]})
grid.blocks=[block('A',[0,0,0]),block('B',[1,0,0]),block('C',[2,0,0])]
const tx=(ids,o)=>transformBlocks(project,ids,STARTER_CATALOG,o)
const before=structuredClone(project)
assert.throws(()=>tx(['A','B'],{kind:'move',offset:[1,0,0]}),/占用/)
assert.deepEqual(project,before)
tx(['A','B'],{kind:'move',offset:[-1,0,0]})
const [idB,idA]=tx(['B','A'],{kind:'copy',offset:[0,1,0]})
assert.deepEqual(grid.blocks.find(b=>b.id===idB).min,[0,1,0])
assert.deepEqual(grid.blocks.find(b=>b.id===idA).min,[-1,1,0])
grid.symmetry={X:2.5}
const [id]=tx(['C'],{kind:'mirror',axis:'X'})
assert.deepEqual(grid.blocks.find(b=>b.id===id).min,[3,0,0])
assert.deepEqual(transformFrame([1,0,0],'Forward','Up',{kind:'rotate',axis:'Y'}).forward,'Left')
const wide={...block('wide',[8,0,0]),dimensions:[3,2,1],subtype:'test'}
grid.blocks.push(wide)
const options={kind:'rotate',origin:[8,0,0],axis:'Y'}
tx(['wide'],options)
assert.deepEqual(grid.blocks.at(-1).min,[8,0,-2])
for(let n=0;n<3;n++)tx(['wide'],options)
assert.deepEqual(grid.blocks.at(-1),wide)
assert.throws(()=>tx(['wide'],{...options,origin:[8.5,0,0]}),/格点/)
const top={...grid,id:'top',position:[0,3,0],blocks:[block('D',[0,0,0])]}
project.grids.push(top)
project.joints.push({id:'J',kind:'rotor',baseGridId:grid.id,topGridId:top.id,baseBlockId:'B',topBlockId:'D',pivot:[1.25,2.5,1.25],axis:[0,1,0],referenceAngle:0,angle:35,displacement:.05,referenceDisplacement:0})
assert.throws(()=>tx(['B'],{kind:'move',offset:[0,0,4]}),/机械连接/)
const probe=()=>new Vector3(2,1,3).applyMatrix4(solvePose(project).world.get('top'))
const pivot=new Vector3(1.25,1.25,1.25)
const target=probe().sub(pivot).applyAxisAngle(new Vector3(0,0,1),Math.PI/2).add(pivot)
tx(['D','B'],{kind:'rotate',axis:'Z',gridId:grid.id})
assert.ok(probe().distanceTo(target)<1e-7)
project.poses.push({name:'Test',frame:0,joints:{J:12},offsets:{J:.1}})
const gridMap=new Map()
const [newB,newD]=tx(['B','D'],{kind:'copy',offset:[0,0,4],gridMap})
const newJ=project.joints[1]
assert.equal(newJ.baseBlockId,newB)
assert.equal(newJ.topBlockId,newD)
assert.equal(newJ.topGridId,gridMap.get('top'))
assert.equal(project.poses[0].joints[newJ.id],12)
assert.equal(project.poses[0].offsets[newJ.id],.1)
assert.ok(new Vector3(2,1,3).applyMatrix4(solvePose(project).world.get(newJ.topGridId)).distanceTo(probe().add(new Vector3(0,0,10)))<1e-7)
const prior=probe()
const mirrored=tx(['B','D'],{kind:'mirror',axis:'X',plane:14,gridId:grid.id})
const reflected=project.joints.at(-1)
assert.equal(reflected.baseBlockId,mirrored[0])
assert.equal(reflected.topBlockId,mirrored[1])
assert.equal(project.poses[0].joints[reflected.id],-12)
const actual=new Vector3(-2,1,3).applyMatrix4(solvePose(project).world.get(reflected.topGridId))
assert.ok(actual.distanceTo(new Vector3(29*2.5-prior.x,prior.y,prior.z))<1e-6)
console.log('Block transforms, copies, native mirror plane, joint motion and rollback OK')
import {extractPart,insertPart} from '../src/core/module-file.ts'
const part=extractPart(project,['B','D'])
assert.throws(()=>extractPart(project,['B']))
for(let i=0;i<2;i++){
 const instance=insertPart(project,part,project.components[0].id)
 const j=project.joints.at(-1)
 assert.deepEqual(instance.blockIds,[j.baseBlockId,j.topBlockId])
 assert.equal(project.poses[0].offsets[j.id],.1)
 assert.notEqual(j.id,project.joints.at(-2).id)
}
