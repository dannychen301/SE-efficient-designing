import {validateAssembly,branch,organize,mechanicalRows} from '../src/core/assembly.ts'
import assert from 'node:assert/strict'
const p={components:[{id:'root',parentId:null,name:'A',gridIds:['g']},{id:'arm',parentId:'root',name:'B',gridIds:['b']},{id:'hand',parentId:'arm',name:'C',gridIds:[]}],grids:['g','b','c'].map(id=>({id})),joints:[{baseGridId:'g',topGridId:'b'},{baseGridId:'b',topGridId:'c'}]}
validateAssembly(p.components)
assert.throws(()=>organize(p,'component','arm','hand','X'))
assert.equal(branch(p,'arm').length,2)
organize(p,'grid','b','hand','End')
assert.deepEqual(p.components[2].gridIds,['b'])
assert.equal(p.grids[1].name,'End')
assert.deepEqual(mechanicalRows(p,new Set()).map(r=>r.depth),[0,1,2])
assert.equal(mechanicalRows(p,new Set(['b'])).length,2)
p.joints.push({baseGridId:'c',topGridId:'g'})
assert.equal(mechanicalRows(p,new Set()).length,3)
p.components[1].parentId='hand'
assert.throws(()=>validateAssembly(p.components))
console.log('Assembly graph OK')
