import {newProject,STARTER_CATALOG} from '../src/types.ts'
import {arrayParts,publishShape} from '../src/core/kits.ts'
import {decodeProject} from '../src/core/document.ts'
import assert from 'node:assert/strict'
import {writeFileSync,mkdirSync,readFileSync} from 'node:fs'
const files='examples/assembly'
const key=b=>[b.min.join(',')]
function fixture(name,origin,points,base){
 const p=newProject('Small'),g=p.grids[0],root=p.components[0]
 p.name=name
 const c={id:crypto.randomUUID(),parentId:root.id,gridIds:[],blockIds:[],name:'模块 A',frame:{gridId:g.id,origin,forward:'Forward',up:'Up'}}
 root.blockIds=[]
 p.components.push(c)
 function add(min,owner){
   const id=String(1000000000000000+g.blocks.length)
   g.blocks.push({id,type:'CubeBlock',subtype:'SmallBlockArmorBlock',name:'轻型装甲块',dimensions:[1,1,1],min,forward:'Forward',up:'Up',color:owner===root?[0,-.8,0]:[.57,.1,.1]})
   owner.blockIds.push(id)
 }
 base.forEach(v=>add(v,root));points.forEach(v=>add(v,c))
 return {p,g,c,add}
}
const line=(n,x=0)=>Array.from({length:n},(_,i)=>[i+x,0,0])
const array=(c,p,n,mode='线性')=>arrayParts(p,c,STARTER_CATALOG,mode,n,1,mode==='环形'?'Y':'X','Z',3,1,true)
if(process.argv.includes('--bench')){
 const {p,g,c}=fixture('bench',[0,1,0],[[0,1,0]],line(12000))
 const t=performance.now()
 array(c,p,64)
 console.log('12000 + 64 instances ms',Math.round(performance.now()-t))
 assert.equal(g.blocks.length,12064)
 assert.equal(new Set(g.blocks.flatMap(key)).size,g.blocks.length)
 process.exit()
}
const examples=[
 ['01-rail','导轨上的四组支架',[0,1,0],[[0,1,0],[0,2,0]],line(10),[1,2,0]],
 ['02-ring','十字旋转阵列',[0,0,0],[[1,0,0],[2,0,0],[2,1,0]],[[0,0,0]],[2,2,0]],
 ['03-stop','同步冲突练习',[0,1,0],[[0,1,0],[0,2,0]],[...line(11),[10,1,0],[10,2,0]],[1,2,0]]
]
for(const [file,name,origin,points,base,extra] of examples){
 const path=files+'/'+file+'.sede.json'
 if(process.argv.includes('--write')){
   const {p,c,add}=fixture(name,origin,points,base)
   array(c,p,4,file==='02-ring'?'环形':'线性')
   add(extra,c)
   mkdirSync(files,{recursive:true})
   writeFileSync(path,JSON.stringify(p,null,2)+'\n')
 }
 const p=decodeProject(JSON.parse(readFileSync(path,'utf8')))
 const g=p.grids[0],c=p.components[1]
 assert.equal(p.components.length,5)
 assert.equal(g.blocks.length,base.length+points.length*4+1)
 assert.equal(new Set(g.blocks.flatMap(key)).size,g.blocks.length)
 assert.ok(g.blocks.some(b=>c.blockIds.includes(b.id)&&key(b)[0]===extra.join(",")))
 const publish=()=>publishShape(p,c.id,key,()=>crypto.randomUUID())
 if(file==='03-stop'){
   const before=structuredClone(p)
   assert.throws(publish,/10,2,0/)
   assert.deepEqual(p,before)
   const wall=g.blocks.find(v=>key(v)[0]==='10,2,0')
   g.blocks.splice(g.blocks.indexOf(wall),1)
   p.components[0].blockIds=p.components[0].blockIds.filter(id=>id!==wall.id)
 }
 assert.equal(publish(),3)
 assert.equal(new Set(g.blocks.flatMap(key)).size,g.blocks.length)
 assert.equal(decodeProject(JSON.parse(JSON.stringify(p))).definitions[0].revision,2)
 console.log(file,'PASS')
}
