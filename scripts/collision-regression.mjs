import {collisionReady,makeBody,worldBody,penetrates} from '../src/collision.ts'
import {Vector3,Quaternion} from 'three'
import assert from 'node:assert/strict'
import fs from 'node:fs'
await collisionReady
const file=new URL('../.sede-collision.json',import.meta.url)
const cache=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{}
const at=(part,x=0,y=0,z=0,q=new Quaternion())=>worldBody(makeBody(part),new Vector3(x,y,z),q)
const cube={kind:'Box',half:[1.25,1.25,1.25],radius:0}
assert(!penetrates(at(cube),at(cube,2.5)))
assert(penetrates(at(cube),at(cube,2.48)))
assert(!penetrates(at(cube),at(cube,2.6)))
console.log('PASS contact, penetration, gap')
const parts=name=>cache['models/cubes/large/'+name+'.mwm'].parts
if(!Object.keys(cache).length){console.log('SKIP local Havok cache');process.exit(0)}
const disc=parts('motorrotor')[0],panel=parts('lightarmorpanel')[0]
for(const sign of [-1,1]){
 const q=new Quaternion().setFromAxisAngle(new Vector3(0,0,1),sign*Math.PI/2)
 assert(!penetrates(at(disc,0,0,0,q),at(cube,sign*1.6)))
 assert(penetrates(at(disc,0,0,0,q),at(cube,-sign*2.4)))
}
assert(!penetrates(at(panel),at(cube,-1.3)))
assert(penetrates(at(panel),at(cube,2.45)))
assert(!penetrates(at(disc),at(cube,0,2.5)))
assert(penetrates(at(disc),at(cube,0,2.45)))
let count=0
for(const {parts} of Object.values(cache))for(const p of parts){
 const x=at(p)
 assert(Number.isFinite(x.bounds.min.x))
 assert(penetrates(x,x))
 x.body.wire.dispose()
 count++
}
console.log('PASS rotor, plate and '+count+' local shapes')

// Sweep a grid around a rotor at two heights. The upper arm clears the plate,
// the lowered arm passes through it near 0 degrees, then clears it again.
const plate=at(panel,3.8,0,0)
const sweeps=[0,2.6].map(height=>{
  const states=[]
  for(let deg=-90;deg<=90;deg++){
    const q=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),deg*Math.PI/180)
    const pos=new Vector3(5,height,0).applyQuaternion(q)
    states.push(penetrates(plate,at(cube,pos.x,pos.y,pos.z,q)))
  }
  return states
})
assert(!sweeps[0][0] && sweeps[0][90] && !sweeps[0][180])
assert(!sweeps[1].some(Boolean))
console.log('PASS 362 poses, clear / intersect / clear')
