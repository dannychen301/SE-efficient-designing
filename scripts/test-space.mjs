import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-dock',server:{port:5226,strictPort:true,host:'127.0.0.1',watch:null,hmr:false},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search==="?dock")void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))
 const g=project.grids[0]
 g.size='Small'
 const add=(type,subtype,z)=>{const b=createBlock(type,subtype,[0,0,z],catalogById.get([type,subtype,'Small'].join('/'))?.dimensions);g.blocks.push(b);return b}
 add('Thrust','SmallBlockSmallThrust',0)
 const hit=add('CubeBlock','SmallBlockArmorBlock',-2)
 add('CubeBlock','SmallBlockArmorBlock',-3)
 add('BatteryBlock','SmallBlockBatteryBlock',4)
 add('Gyro','SmallBlockGyro',8)
 renderAll(true)
 window.six=()=>{
   for(const [i,f] of ['Left','Right','Down','Up','Backward'].entries()){
     const b=add('Thrust','SmallBlockSmallThrust',12+5*i)
     b.forward=f
     if(i===2||i===3)b.up='Forward'
   }
   add('Thrust','SmallBlockSmallThrust',50).enabled=false
   add('Thrust','SmallBlockSmallHydrogenThrust',55)
   renderAll(false)
   return executeMcp('sede_space_report',{speed:50})
 }
 window.mouseCheck=()=>({r:executeMcp('sede_space_report',{}),hit:hit.id,overlay:viewport.plumes.length,text:flightPanel.innerText})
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
 await call('Page.navigate',{url:'http://127.0.0.1:5226/?dock'})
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
 const xy=await probe("(()=>{const r=document.querySelector('#flight-check').getBoundingClientRect();return [r.x+10,r.y+7]})()")
 await click(xy)
 const {r,hit,overlay,text}=await read()
 console.log('single ion',r.kg,r.load,r.zones)
 assert.equal(r.unknownMass,0)
 assert.equal(r.directions[4].forceN,14400)
 assert.equal(r.battery,4)
 assert.equal(r.aux,.002)
 assert.equal(r.peak,.2)
 assert.equal(r.zones[0].fallback,false)
 assert.deepEqual(r.zones[0].hits,[hit])
 assert.equal(overlay,1)
 assert.ok(text.includes('净空风险 1 / 1'))
 const six=await probe('window.six()')
 assert.equal(six.disabled,1)
 assert.equal(six.other,1)
 assert.ok(Math.abs(six.peak-1.2)<1e-6)
 assert.equal(six.unknownMass,0)
 for(const d of six.directions){
   assert.equal(d.forceN,14400)
   assert.ok(Math.abs(d.stopMeters-1250*six.kg/14400)<1e-6)
 }
 console.log('six directions, stopping and exclusions passed')
}finally{browser.kill();await server.close()}
