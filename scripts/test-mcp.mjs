import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import assert from 'node:assert/strict'
const c=new Client({name:'test',version:'1'})
await c.connect(new StdioClientTransport({command:process.execPath,env:{SEDE_PORT:'5199'},args:['scripts/mcp.mjs']}))
async function run(n,args={},bad=false){
 const r=await c.callTool({name:'sede_'+n,arguments:args})
 assert.equal(!!r.isError,bad,r.content[0].text)
 if(bad)return;return JSON.parse(r.content[0].text)
}
try{
console.log((await c.listTools()).tools.length)
if(process.argv.includes('--turrets')){
 const fs=await import('node:fs')
 const names=new Set()
 for(const size of ['Large','Small']){
   const results=await run('catalog',{query:'turret',size,limit:100})
   for(const item of results.items)names.add(item.subtype)
 }
 console.log([...names])
 assert(names.size>=6)
 const snap=(await c.callTool({name:'sede_snapshot',arguments:{}})).content[0]
 fs.writeFileSync('.bench/turret-preview.jpg',Buffer.from(snap.data,'base64'))
 const report=await run('project')
 console.log(report.name)
 assert(report.name.startsWith('OK '))
}else{
const p=await run('project')
if(process.argv.includes('--fit')||process.argv.includes('--assembly')||process.argv.includes('--origin'))assert.equal(p.name,'未命名设计',p.name);assert.equal(p.total,1);assert.equal(p.items[0].count,0)
if(process.argv[2]!=='--empty-test')throw Error('Requires disposable empty test tab')
const size=process.argv.includes('--small')?'Small':'Large'
assert.equal(p.items[0].size,size)
const gridId=p.items[0].id
const base={gridId,part:'armor',min:[0,0,0]}
const first=await run('place',base)
const armor=(await run('catalog',{query:size+'BlockArmorBlock',size})).items.find(i=>i.subtype===size+'BlockArmorBlock')
assert.equal(armor.faces.length,6)
const face={blockId:first.blockId,type:armor.type,subtype:armor.subtype}
for(const [direction,min] of Object.entries({Left:[-1,0,0],Right:[1,0,0],Up:[0,1,0],Down:[0,-1,0],Forward:[0,0,-1],Backward:[0,0,1]})){
 for(let spin=0;spin<4;spin++)assert.deepEqual((await run('attach',{...face,direction,spin})).min,min)
}
assert.equal((await run('blocks')).total,1)
await run('place',base,true)
await run('place',{...base,min:[5,5,5]},true)
const {blockId,jointId}=await run('attach',{blockId:first.blockId,type:'MotorStator',subtype:size+'Stator',direction:'Up',apply:true})
const j=(await run('joints')).items[0]
await run('attach',{...face,blockId:j.topBlockId,direction:'Right'},true);await run('attach',{...face,blockId:j.topBlockId,direction:'Up',apply:true})
await run('edit_block',{blockId,name:'TestRotor',color:'#0099ff'})
assert.equal((await run('blocks',{query:'TestRotor'})).total,1)
await run('move_joint',{jointId,angle:9999},true)
console.log(await run('move_joint',{jointId,angle:35,displacement:0.04}),await run('audit'))
assert.equal((await run('blocks')).total,4)
assert.equal((await run('collisions')).total,0)
const snap=(await c.callTool({name:'sede_snapshot',arguments:{}})).content[0]
assert.equal(snap.type,'image')
const out=await run('export')
assert.equal(out.blocks,4);assert.equal(out.links,1)
const fs=await import('node:fs')
assert.match(fs.readFileSync(out.path,'utf8'),/TestRotor/)
fs.writeFileSync(out.path+'.jpg',Buffer.from(snap.data,'base64'))
console.log(out)
}
}finally{await c.close()}








