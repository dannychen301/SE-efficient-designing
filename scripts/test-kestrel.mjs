import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs'
if(process.argv[2]!=='--empty-test'||process.env.SEDE_PORT!=='5247')throw Error('Use the isolated --kestrel runner')
const c=new Client({name:'Kestrel',version:'1'})
await c.connect(new StdioClientTransport({command:process.execPath,env:{SEDE_PORT:'5247'},args:['scripts/mcp.mjs']}))
const folder='.bench/K27/'
mkdirSync(folder,{recursive:true})
const timings=[]
async function run(tool,args={}){
 const t=performance.now()
 const r=await c.callTool({name:'sede_'+tool,arguments:args})
 if(r.isError)throw Error(r.content[0].text)
 timings.push([tool,Math.round(performance.now()-t)])
 return tool==='snapshot'?Buffer.from(r.content[0].data,'base64'):JSON.parse(r.content[0].text)
}
try{
 const p=await run('project')
 assert.equal(p.name,'Kestrel K-27')
 assert.equal(p.total,1)
 const gridId=p.items[0].id
 assert.equal(p.items[0].count,0)
 assert.equal(p.items[0].size,'Small')
 const catalog=[]
 for(let offset=0;;offset+=100){
   const batch=await run('catalog',{size:'Small',offset,limit:100})
   catalog.push(...batch.items)
   if(catalog.length>=batch.total)break
 }
 const A='SmallBlockArmorBlock',S='SmallBlockArmorSlope',C='DBSmallBlockFighterCockpit',B='SmallBlockBatteryBlock',G='SmallBlockGyro',T='SmallBlockSmallThrust',L='SmallBlockLargeThrust'
 const white='#e3e6ed',ice='#b2c1d1',navy='#23304e',black='#141c29',orange='#ff7822'
 const blocks=[],cells=new Set()
 function put(subtype,x,y,z,color=white,forward='Forward',up='Up'){
   const item=catalog.find(b=>b.subtype===subtype&&(subtype||b.type==='SmallGatlingGun'))
   assert.ok(item?.allowed,'Missing '+subtype)
   const [dx,dy,dz]=item.dimensions
   const [w,h,d]=forward==='Left'||forward==='Right'?[dz,dy,dx]:forward==='Down'||forward==='Up'?[dx,dz,dy]:[dx,dy,dz]
   for(let i=x;i<x+w;i++)for(let j=y;j<y+h;j++)for(let k=z;k<z+d;k++){
     const key=[i,j,k].join()
     assert.ok(!cells.has(key),'Overlap '+key)
     cells.add(key)
   }
   blocks.push({type:item.type,subtype,min:[x,y,z],forward,up,color})
 }
 const armor=(x,y,z,color,forward,up)=>{if(!cells.has([x,y,z].join()))put(forward?S:A,x,y,z,color,forward,up)}
 // Fixed equipment before the hull, so the armor generator fills only vacant cells.
 put(C,-1,0,9,navy)
 for(const z of [17,24])put(B,-1,-1,z,navy)
 for(const x of [-1,1])put(G,x,-2,21,navy,'Forward','Down')
 for(const side of [-1,1]){
   const pod=4*side,out=side>0?'Right':'Left'
   put('',2*side,2,15,black)
   put(B,pod-1,-1,21,navy)
   put(L,pod-1,-1,29,navy,'Backward')
   for(const x of [pod,pod+side]){put(T,x,0,19,navy);put(T,x,-1,19,navy)}
   for(const z of [22,23,24,25])put(T,side>0?6:-7,1,z,navy,out)
   for(const z of [25,26]){
     put(T,pod,-2,z,black,'Down','Forward')
     put(T,pod,1,z,black,'Up','Backward')
   }
   for(const z of [16,17])put(T,2*side,-2,z,navy,'Down','Forward')
 }
 // Two-cell ramps spread each taper over a metre.
 const ramp=(x,y,z,paint,up)=>{
   put('SmallBlockArmorSlope2Tip',x,y,z,paint,'Backward',up)
   put('SmallBlockArmorSlope2Base',x,y,z+1,paint,'Backward',up)
 }
 ramp(0,0,0,ice,'Up')
 ramp(0,1,4,orange,'Up')
 for(const side of [-1,1]){
   const out=side>0?'Right':'Left'
   ramp(side,0,2,white,out)
   ramp(side,1,5,white,out)
   ramp(2*side,0,7,navy,out)
   ramp(2*side,1,9,white,out)
   ramp(3*side,0,13,navy,out)
 }
 // Keel, cockpit sill, pointed spine and the raised dorsal stripe.
 for(let z=0;z<=32;z++){
   const w=z<4?0:z<9?1:z<14?2:z<30?3:z<32?1:0
   for(let x=0-w;x<=w;x++){
     const d=Math.abs(x)
     const start=[0,4,9,14][d]
     armor(x,0,z,d===0&&z<6?orange:d===3?navy:white)
     if(z>=Math.max(6,start+1)&&z<31&&d<=2)armor(x,-1,z,navy)
     if(z>=Math.max(5,start+1)&&z<32&&d<=2)
       armor(x,1,z,!d?orange:d===2&&z>=13?navy:white,z===Math.max(5,start+1)?'Backward':z===31?'Forward':undefined)
     if(z>=15&&z<=30&&d<=1)armor(x,2,z,d?white:orange,z===30?'Forward':undefined)
   }
 }
 for(const side of [-1,1]){
   const pod=side*4,out=side>0?'Right':'Left'
   // Swept delta wings with mirrored orange chevrons.
   for(let i=4;i<=13;i++){
     const start=i<6?19:14+i
     for(let z=start;z<=29;z++){
       const stripe=i>=7&&i<=11&&[25,26].includes(z-Math.abs(i-9))
       armor(i*side,0,z,i===13||stripe?orange:i===6?ice:white,z===start?'Backward':undefined,out)
     }
   }
   // Engine fairings and twin rudders.
   for(let z=20;z<=31;z++)for(let x=pod-1;x<=pod+1;x++){
     armor(x,-1,z,navy,z===20?'Backward':undefined,'Down')
     armor(x,0,z,navy)
     armor(x,1,z,z===21?orange:navy,z===20?'Backward':z===31?'Forward':undefined)
     if(z>=22&&(z<=29||x===pod))armor(x,2,z,x===pod&&z<=24?ice:navy,z===22?'Backward':z===29&&x!==pod?'Forward':undefined)
   }
   armor(pod,2,32,navy)
   for(let y=3;y<=6;y++)for(let z=25+y;z<=32;z++)
     armor(pod,y,z,z===32?orange:navy,z===25+y?'Backward':undefined)
 }
 const bounds=[0,1,2].map(i=>{const v=[...cells].map(k=>Number(k.split(',')[i]));return Math.max(...v)-Math.min(...v)+1})
 assert.deepEqual(bounds,[27,9,33])
 console.log('blocks',blocks.length,'cells',cells.size,'bounds',bounds)
 await assert.rejects(run('build_batch',{gridId,blocks:[...blocks,blocks[0]],apply:true}),/Occupied/)
 await assert.rejects(run('build_batch',{gridId,blocks:[blocks[0],{...blocks[0],min:[100,0,0]}],apply:true}),/No mount path/)
 // Exercise the transport and validator at the advertised limit without applying it.
 const slab=Array.from({length:2048},(_,i)=>({type:'CubeBlock',subtype:A,min:[i%64,0,Math.floor(i/64)]}))
 const stress=await run('build_batch',{gridId,blocks:slab})
 assert.equal(stress.count,slab.length)
 const preview=await run('build_batch',{gridId,blocks})
 assert.equal(preview.count,blocks.length)
 assert.equal((await run('blocks')).total,0)
 const made=await run('build_batch',{gridId,blocks,apply:true})
 assert.equal(made.count,blocks.length)
 // Extend a wing in preview to check the path from new blocks into an existing grid.
 const tip={type:'CubeBlock',subtype:A,min:[14,0,29]}
 assert.equal((await run('build_batch',{gridId,blocks:[{...tip,min:[15,0,29]},tip]})).count,2)
 assert.equal((await run('blocks')).total,blocks.length)
 const audit=await run('audit'),report=await run('space_report')
 await new Promise(r=>setTimeout(r,3500))
 const collisions=await run('collisions')
 const hits=report.zones.filter(z=>z.hits.length)
 console.log('flight',report.kg,report.supply,report.load,report.control,report.gyro,report.ions,report.directions.map(d=>d.forceN),report.warnings)
 console.log('audit',audit.totalDisconnected,audit.blockedContacts,'plumes',hits.length,'collisions',collisions.total)
 writeFileSync(folder+'check.json',JSON.stringify({bounds,audit,report,collisions},null,2))
 const out=await run('export'),doc=await run('export',{format:'project'})
 const back=JSON.parse(readFileSync(doc.path))
 assert.equal(back.grids[0].blocks.length,blocks.length)
 assert.deepEqual(back.grids[0].blocks.map(({type,subtype,min,forward,up,colorHex})=>({type,subtype,min,forward,up,color:colorHex})),blocks)
 assert.equal(out.blocks,blocks.length)
 assert.equal(out.grids,1)
 copyFileSync(out.path,folder+'bp.sbc')
 copyFileSync(doc.path,folder+'Kestrel-K27.sede.json')
 for(const view of ['top','profile','rearIso','right']){
   await run('fit',{view,parallel:true})
   await new Promise(r=>setTimeout(r,240))
   writeFileSync(folder+view+'.jpg',await run('snapshot',{clean:true}))
 }
 console.log(timings.filter(([k])=>k!=='catalog'))
 writeFileSync(folder+'timings.json',JSON.stringify(timings))
 assert.equal(audit.totalDisconnected,0)
 assert.equal(collisions.total,0)
 assert.equal(report.missing+report.unknownMass,0)
 assert.deepEqual(report.warnings,[])
 assert.equal(back.grids[0].blocks.filter(b=>b.type==='SmallGatlingGun'&&b.subtype==='').length,2)
 assert.equal(report.ions,30)
 assert.equal(report.control,1)
 assert.equal(report.gyro,2)
 assert.equal(report.directions.length,6)
 assert.ok(report.directions.every(d=>d.forceN>0))
 assert.ok(report.supply>=report.load)
 assert.equal(hits.length,0)
 console.log('K27 OK')
}finally{await c.close()}
