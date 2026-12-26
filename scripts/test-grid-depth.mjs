import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-symmetry',server:{port:5234,strictPort:true,host:'127.0.0.1',watch:null},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
window.v=viewport
`
}}]})
await server.listen()
const browser=spawn(process.env.SEDE_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--window-size=1600,1050','--remote-debugging-pipe','--no-first-run','--disable-background-networking','--enable-unsafe-swiftshader','--user-data-dir='+mkdtempSync(resolve('.bench/selection-')),'about:blank'],{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']})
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
 await call('Page.navigate',{url:'http://127.0.0.1:5234/?selection'})
 const read=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result.value
 for(let i=0;i<100&&!await read('!!window.v');i++)await wait(100)
 async function click(sel){
  const [x,y]=await read(`(()=>{const r=document.querySelector('${sel}').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`)
  for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1})
  await wait(200)
 }
 await click('#toggle-projection')
 await call('Input.dispatchMouseEvent',{type:'mouseWheel',x:800,y:400,deltaX:0,deltaY:4000})
 await wait(300)
 const results=[]
 for(let i=0;i<3;i++){
   await click('.bottomDock .fold')
   results.push(await read(`(()=>{
     const p=v.ground.geometry.attributes.position
     let min=Infinity,max=-Infinity
     for(let i=0;i<p.count;i++){
       const z=v.camera.position.clone().fromBufferAttribute(p,i).applyMatrix4(v.ground.matrixWorld).project(v.camera).z
       min=Math.min(min,z);max=Math.max(max,z)
     }
     return {min,max,h:v.canvas.clientHeight,zoom:v.camera.zoom,parallel:v.camera.isOrthographicCamera}
   })()`))
 }
 console.log(results)
 assert.ok(results[0].h>results[1].h && results.every(r=>r.parallel&&r.min>=-1&&r.max<=1&&r.zoom<1))
}finally{browser.kill();await server.close()}
