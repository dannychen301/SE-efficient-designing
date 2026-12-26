import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-term',server:{port:5279,strictPort:true,host:'127.0.0.1',watch:null,hmr:false},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search==="?dock")void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))
 const g=project.grids[0]
 g.size='Small'
 const a=createBlock('MotorStator','SmallStator',[0,0,0],[1,2,1])
 const w=createBlock('MotorSuspension','SmallSuspension3x3',[4,0,0],[1,2,1])
 const m=createBlock('MotorSuspension','SmallSuspension3x3mirrored',[-5,0,0],[1,2,1])
 w.up='Right';m.up='Left'
 g.blocks=[a,w,m]
 createAttachment(g,a,{kind:'rotor',top:{type:'MotorRotor',subtype:'SmallRotor',dimensions:[1,1,1]},label:'head'})
 createAttachment(g,w,{kind:'wheel',top:{type:'Wheel',subtype:'SmallRealWheel',dimensions:[3,1,3]},label:'wheel'})
 createAttachment(g,m,{kind:'wheel',top:{type:'Wheel',subtype:'SmallRealWheelmirrored',dimensions:[3,1,3]},label:'mirror'})
 placementMode=false;selectedBlockId=a.id;renderAll(true)
 window.allWheels=()=>{
   const saved=project
   const failures=[]
   try{
     for(const def of catalog.filter(i=>i.type==='MotorSuspension')){
       project=newProject(def.size)
       const grid=project.grids[0],unit=grid.size==='Large'?2.5:.5
       const base=createBlock(def.type,def.subtype,[0,0,0],def.dimensions)
       grid.blocks=[base]
       const top=catalog.find(t=>t.type==='Wheel'&&t.size===def.size&&t.pair?.toLowerCase()===def.rotorPart?.toLowerCase())
       if(!top?.motorAnchor||!def.motorAnchor||!def.heightRange){failures.push(def.subtype);continue}
       createAttachment(grid,base,{top,kind:'wheel',label:'wheel'})
       const j=project.joints[0],child=project.grids[1],center=new Vector3(...blockExtents(child.blocks[0])).multiplyScalar(unit/2)
       const pos=()=>center.clone().applyMatrix4(solvePose(project).world.get(child.id))
       const start=pos()
       j.angle=88.9535
       if(start.distanceTo(pos())>1e-6)failures.push(def.subtype+' spin')
       j.displacement=def.heightRange[1]
       if(Math.abs(start.distanceTo(pos())-(def.heightRange[1]-def.heightRange[0]))>1e-6)failures.push(def.subtype+' height')
       if(importBlueprint(exportBlueprint(project),'test',catalog).joints[0]?.displacement!==j.displacement)failures.push(def.subtype+' XML')
     }
   }finally{project=saved}
   return failures
 }
 window.pickWheel=()=>{selectedBlockId=w.id;renderAll(false)}
 window.mouseCheck=()=>{
  try{
   const xml=exportBlueprint(project),p=importBlueprint(xml)
   const defs=catalog.filter(i=>i.type==='MotorSuspension')
   const missing=defs.filter(i=>!i.heightRange||!i.motorAnchor||!catalog.some(t=>t.type==='Wheel'&&t.size===i.size&&t.pair?.toLowerCase()===i.rotorPart?.toLowerCase()&&t.motorAnchor)).map(i=>i.subtype)
   const center=new Vector3(.25,.75,.75).applyMatrix4(solvePose(project).world.get(project.grids[2].id)).toArray()
   return {defs:defs.length,missing,center,raw:xml.match(/<DummyDisplacement>([^<]+)/)?.[1],height:xml.match(/<Height>([^<]+)/)?.[1],values:p.joints.map(j=>j.displacement),pos:p.grids.map(g=>g.position)}
  }catch(e){return {error:String(e)}}
 }
})()
`
}}]})
await server.listen()
const browser=spawn(process.env.SEDE_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--window-size=1366,840','--remote-debugging-pipe','--no-first-run','--disable-background-networking','--enable-unsafe-swiftshader','--user-data-dir='+mkdtempSync(resolve('.bench/dock-')),'about:blank'],{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']})
let seq=0,sessionId,buffer=''
const callbacks=new Map()
browser.stdio[4].setEncoding('utf8').on('data',chunk=>{
 const lines=(buffer+chunk).split('\0')
 buffer=lines.pop()
 for(const line of lines){
   const event=JSON.parse(line)
   callbacks.get(event.id)?.(event)
 }
})
function call(method,params={}){
 return new Promise((resolve,reject)=>{
   const id=++seq,timer=setTimeout(()=>reject(Error(method)),15000)
   callbacks.set(id,e=>{clearTimeout(timer);callbacks.delete(id);e.error?reject(Error(e.error.message)):resolve(e.result)})
   browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0')
 })
}
try{
 const {targetId}=await call('Target.createTarget',{url:'about:blank'})
 sessionId=(await call('Target.attachToTarget',{targetId,flatten:true})).sessionId
 await call('Page.navigate',{url:'http://127.0.0.1:5279/?dock'})
 const read=async()=> (await call('Runtime.evaluate',{expression:'window.mouseCheck?.()',returnByValue:true})).result.value
 let initial
 for(let i=0;i<150&&!initial;i++){await wait(150);initial=await read()}
 assert.ok(initial,'fixture not ready')
 const probe=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result.value
 async function mouse(type,[x,y],buttons,modifiers=0){
   await call('Input.dispatchMouseEvent',{type,x,y,buttons,button:'left',clickCount:1,modifiers})
 }
 async function click(label,modifiers=0){
   const point=Array.isArray(label)?label:await probe(`(()=>{
     const el=Array.from(document.querySelectorAll('.part-tools button,.transform-dock button')).find(b=>b.textContent.trim()===${JSON.stringify(label)})
     if(!el)return null
     const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2
     if(!el.contains(document.elementFromPoint(x,y)))el.scrollIntoView({block:'center'})
     const t=el.getBoundingClientRect()
     return [t.x+t.width/2,t.y+t.height/2]
   })()`)
   assert.ok(point,'not found '+label)
   await mouse('mouseMoved',point,0,modifiers)
   await mouse('mousePressed',point,1,modifiers)
   await mouse('mouseReleased',point,0,modifiers)
   await wait(300)
 }
 const at=async sel=>click(await probe("(()=>{const e=document.querySelector('"+sel+"');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()"))
 console.log(initial)
 assert.equal(initial.height,'-0.32')
 await at('input[type=number][data-value=displacement]')
 const key=async(key,modifiers=0)=>{for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key,modifiers,windowsVirtualKeyCode:key==='Enter'?13:65})}
 await key('a',2)
 await call('Input.insertText',{text:'0.0089'})
 await key('Enter')
 await wait(300)
 const rotor=await read()
 console.log(rotor)
 assert.equal(rotor.raw,'-0.0361')
 assert.equal(rotor.values[0],.0089)
 assert.ok(Math.abs(rotor.pos[1][1]-rotor.pos[0][1])<.0001)
 await probe('window.pickWheel()')
 await wait(300)
 await at('input[type=range][data-value=displacement]')
 const wheel=await read()
 console.log(wheel)
 assert.ok(Math.abs(+wheel.height+.03)<.02)
 assert.ok(Math.abs(wheel.pos[2][0]-3.1248633)<.0001)
 assert.ok(Math.abs(wheel.pos[2][2]-wheel.pos[0][2]+.5+Number(wheel.height))<.0001)
 assert.ok(Math.abs(wheel.pos[3][0]+3.1248633)<.0001)
 assert.equal(wheel.values[2],-.32)
 assert.ok(Math.abs(wheel.pos[3][2]+.18)<.0001)
 for(const [name,v] of [['displacement','-0.32'],['angle','88.9535'],['angle','-90'],['displacement','0.26'],['angle','180']]){
   await at('input[type=number][data-value='+name+']')
   await key('a',2)
   await call('Input.insertText',{text:v})
   await key('Enter')
   await wait(200)
   const t=await read()
   console.log(name,v,t.center)
   assert.ok(Math.abs(t.center[2]-.25-(-Number(t.height)))<.0001)
   assert.ok(Math.abs(t.center[1]-.25)<.0001)
 }
 assert.deepEqual(await probe('window.allWheels()'),[])
}finally{browser.kill();await server.close()}


