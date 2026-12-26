import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-buildmenu',server:{port:5237,strictPort:true,host:'127.0.0.1',watch:null},plugins:[{name:'isolated-mouse-test',transform(code,id){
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
 await call('Page.navigate',{url:'http://127.0.0.1:5237/?selection'})
 const read=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result.value
 for(let i=0;i<100&&!await read('!!window.v');i++)await wait(100)
 async function click(sel){
  const [x,y]=await read(`(()=>{const r=document.querySelector('${sel}').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`)
  for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1})
  await wait(200)
 }
 async function key(code){
  for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,code,key:code.slice(-1).toLowerCase()})
  await wait(200)
 }
 await key('KeyG')
 assert.ok(await read('document.querySelector("#build-menu").open'))
 await click('.build-items button')
 await key('Digit1')
 await click('#build-menu header button')
 await key('Digit1')
 assert.ok(await read('!!document.querySelector(".center .build-slot[aria-pressed=true]")'))
 await key('Digit0')
 await click('.center .build-bar button')
 await click('.build-items button:nth-child(2)')
 await click('#build-menu .build-slot:nth-of-type(4)')
 await click('#build-menu header button')
 await call('Page.reload',{})
 await wait(2500)
 await key('Digit2')
 assert.ok(await read('!!document.querySelector(".center .build-slot:nth-of-type(5)[aria-pressed=true]")'))
 console.log('G menu, key and mouse assignments, reload and selection passed')
}finally{browser.kill();await server.close()}

