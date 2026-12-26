import assert from 'node:assert/strict'
import { Matrix4, Vector3 } from 'three'
import { solvePose, workspaceFromWorld } from '../src/kinematics/pose.ts'
const grid=(id,x=0)=>({id,position:[x,0,0],quaternion:[0,0,0,1],size:'Large',blocks:[]})
const joint=(id,baseGridId,topGridId,angle=120)=>({
  id,name:id,baseGridId,topGridId,kind:'rotor',axis:[0,0,-1],pivot:[1,0,0],
  angle,referenceAngle:30,displacement:.15,referenceDisplacement:.05
})
const near=(actual,expected)=>actual.forEach((v,i)=>assert.ok(Math.abs(v-expected[i])<1e-7,actual+' != '+expected))
const position=(s,id)=>new Vector3().setFromMatrixPosition(s.world.get(id)).toArray()
const p={grids:[grid('A'),grid('B',2),grid('C',3),grid('D',9)],joints:[
  joint('ab','A','B'),{...joint('bc','B','C',1250),kind:'piston',referenceAngle:250,axis:[1,0,0]}]}
const original=structuredClone(p)
const s=solvePose(p)
near(position(s,'B'),[1,-1,-.1])
near(position(s,'C'),[1,-3,-.1])
near(position(s,'D'),[9,0,0])
assert.deepEqual(p,original)
assert.deepEqual([...s.moved],['B','C'])
near(position(solvePose(p,{ab:30}),'B'),[2,0,-.1])
p.workFrame={gridId:'C',rotation:[0,0,0,1]}
near(workspaceFromWorld(p,s).multiply(s.world.get('C')).elements,new Matrix4().elements)
assert.deepEqual(solvePose(p),s)
p.joints.push(joint('second','A','B'))
assert.deepEqual(solvePose(p),s)
p.joints.reverse()
assert.deepEqual(solvePose(p),s)
p.joints[0].angle=110
const bad=solvePose(p)
assert.equal(bad.issues.length,1)
near(position(bad,'B'),[2,0,0])
near(position(bad,'C'),[3,0,0])
assert.deepEqual(solvePose({...p,joints:p.joints.reverse()}),bad)
const neutral=(...args)=>({...joint(...args,30),displacement:.05})
p.joints=[neutral('a','A','B'),neutral('b','B','C'),neutral('c','C','A')]
assert.equal(solvePose(p).issues.length,0)
p.joints[1].angle=90
assert.equal(solvePose(p).issues.length,1)
p.joints=[neutral('missing','A','X')]
assert.equal(solvePose(p).issues.length,1)
console.log('PASS negative axis, nested piston, offset, preview, work frame, parallel edges, cycles, disconnected grids, invalid endpoints')
import { captureChannels, applyChannels, travelControl, defined } from '../src/kinematics/channels.ts'
{
  const t={grids:[grid('base'),grid('plate')],joints:[0,1,2].map(i=>({
    ...joint('r'+i,'base','plate',30),fixed:true,min:30,max:30,
    pivot:[i*2.5,0,0],axis:[0,i===2?-1:1,0],displacement:i*.02,referenceDisplacement:i*.02
  }))}
  assert.ok(!t.joints.some(defined))
  const control=travelControl(t,t.joints[0],()=>[-.4,.2])
  assert.equal(control.group.length,3)
  for(const {joint:j} of control.group)j.travel=true
  const keys=[{frame:0,...captureChannels(t)}]
  assert.deepEqual(keys[0].joints,{})
  assert.equal(control.set(.19),false)
  assert.equal(control.set(.15),true)
  keys.push({frame:120,...captureChannels(t)})
  for(const f of [60,120,0,70,10]) {
    applyChannels(t,keys,f)
    const snap=solvePose(t)
    assert.deepEqual(snap.issues,[])
    near(position(snap,'plate'),[0,.15*f/120,0])
    assert.equal(t.joints[0].angle,30)
  }
  t.joints[0].travel=false
  const last=t.joints[0].displacement
  applyChannels(t,keys,80)
  assert.equal(t.joints[0].displacement,last)
  console.log('PASS 3 parallel rotors, opposed axis, travel intersection, fixed angle, displacement-only keyframes')
}
