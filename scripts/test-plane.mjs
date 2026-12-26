import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
const c=new Client({name:'plane-test',version:'1'})
if(process.argv[2]!=='--empty-test'||process.env.SEDE_PORT!=='5247')throw Error('Requires isolated runner')
await c.connect(new StdioClientTransport({command:process.execPath,env:{SEDE_PORT:'5247'},args:['scripts/mcp.mjs']}))
async function run(tool,args={}){
 const r=await c.callTool({name:'sede_'+tool,arguments:args})
 if(r.isError)throw Error(r.content[0].text)
 return JSON.parse(r.content[0].text)
}
try{
 const p=await run('project')
 assert.equal(p.total,1);assert.equal(p.items[0].count,0);assert.equal(p.items[0].size,'Small')
 const gridId=p.items[0].id,blocks=[]
 async function item(subtype){
   const b=(await run('catalog',{size:'Small',query:subtype,limit:100})).items.find(i=>i.subtype===subtype)
   assert.ok(b,subtype)
   return (x,y,z,forward='Forward',up='Up')=>blocks.push({type:b.type,subtype,min:[x,y,z],forward,up})
 }
 const armor=await item('SmallBlockArmorBlock'),battery=await item('SmallBlockSmallBatteryBlock'),gyro=await item('SmallBlockGyro'),cockpit=await item('SmallBlockCockpit'),ion=await item('SmallBlockSmallThrust')
 for(let z=-5;z<=4;z++)for(let x=-1;x<=1;x++){
   if(z===-5&&x)continue
   if(z===3&&x===0){armor(x,0,z);gyro(x,1,z)}
   else if(z>=-1&&z<3)battery(x,0,z)
   else armor(x,0,z)
 }
 cockpit(-1,1,-3)
 const slope=await item('SmallBlockArmorSlope')
 for(let x=-1;x<=1;x++){
   slope(x,1,-4,'Backward')
   slope(x,1,0)
 }
 for(let i=0;i<3;i++)armor(0,0,-6-i)
 slope(0,0,-9,'Backward')
 for(const side of [-1,1]){
   armor(side,0,-5)
   slope(side,0,-6,'Backward')
   for(let i=1;i<=2;i++)armor(side,0,4+i)
   armor(side,1,5)
   slope(side,2,5,'Backward')
   slope(side,1,4,'Backward')
   slope(side,1,6)
   armor(side*2,0,4)
   slope(side*2,0,5)
   armor(side*2,0,-1)
   slope(side*2,0,-2,'Backward')
   slope(side*5,0,-1,'Backward')
 }
 for(const sign of [-1,1]){
   for(let x=2;x<=5;x++)for(let z=0;z<=2;z++)armor(sign*x,0,z)
   ion(sign*4,0,3,'Backward');ion(sign*4,0,-2)
   ion(sign>0?6:-7,0,1,sign>0?'Right':'Left')
   ion(sign*4,1,1,'Up','Backward');ion(sign*4,-2,1,'Down','Forward')
 }
 for(const b of blocks){
   const [x,y,z]=b.min
   b.color=b.subtype.includes('Thrust')?'#354956':Math.abs(x)===5||z===-7||y===2?'#e58a28':y===0&&x===0?'#304858':'#91a6b2'
 }
 await assert.rejects(run('build_batch',{gridId,blocks:[...blocks,blocks[0]],apply:true}),/Occupied/)
 const preview=await run('build_batch',{gridId,blocks})
 assert.equal((await run('blocks')).total,0)
 assert.equal(preview.count,blocks.length)
 const made=await run('build_batch',{gridId,blocks,apply:true})
 const audit=await run('audit'),report=await run('space_report')
 console.log(JSON.stringify(audit))
 console.log({count:made.count,audit,...report,zones:report.zones.filter(z=>z.hits.length)})
 writeFileSync('.bench/plane.json',JSON.stringify(report,null,2))
 assert.equal(audit.totalDisconnected,0)
 assert.equal(audit.blockedContacts,0)
 assert.ok(report.control&&report.gyro&&report.directions.every(d=>d.forceN>0))
 assert.ok(report.supply>=report.load)
 assert.ok(!report.zones.some(z=>z.hits.length))
 await run('fit')
 await new Promise(r=>setTimeout(r,6500))
 const shot=await c.callTool({name:'sede_snapshot',arguments:{}})
 writeFileSync('.bench/plane.jpg',Buffer.from(shot.content[0].data,'base64'))
 const out=await run('export')
 assert.equal(out.grids,1);assert.equal(out.links,0);assert.equal(out.blocks,blocks.length)
 console.log(out)
}finally{await c.close()}
