import {chromium} from '../.bench/node_modules/playwright-core/index.mjs'
import {mkdirSync,mkdtempSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
mkdirSync('.bench/pk',{recursive:true})
const dir=mkdtempSync(resolve('.bench/pk/run-'))
console.log(dir)
process.env.TEMP=process.env.TMP=dir
const browser=await chromium.launch({channel:'msedge'})
try{
 const p=await browser.newPage({viewport:{width:1366,height:768}})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 const key=k=>p.keyboard.press(k)
 const shot=name=>p.screenshot({path:dir+'/'+name+'.png'})
 await p.goto('http://127.0.0.1:5210/')
 await p.waitForFunction(()=>document.querySelector('#asset-library-status').textContent.includes('MWM/DDS'),null,{timeout:60000})
 await p.setInputFiles('#file-blueprint','fixtures/rotor-pair-4block/bp.sbc')
 await p.waitForFunction(()=>window.sedePerf.snapshot().scene.blocks===4)
 await p.waitForTimeout(4500)
 const rect=()=>p.evaluate(async()=>{
   const canvas=document.querySelector('#viewport')
   const frames=[]
   for(let i=0;i<3;i++){
    await new Promise(requestAnimationFrame)
    const {x,y,width,height}=canvas.getBoundingClientRect()
    frames.push([x,y,width,height,canvas.width,canvas.height])
   }
   return frames
 })
 const failures=[]
 async function check(label,buttons=false){
   const base=(await rect()).at(-1)
   console.log(label,base)
   if(label==='default')await shot(label)
   for(const mode of ['p','k','p','Escape','k','Escape']){
    if(buttons&&mode!=='Escape')await p.click(mode==='p'?'#open-paint':'#open-terminal',{timeout:3000})
    else await key(mode)
    const frames=await rect()
    const state=await p.evaluate(()=>document.querySelector('#terminal').open?'k':document.querySelector('#paint-panel').hidden?'Escape':'p')
    assert.equal(state,mode)
    if(mode!=='Escape')assert.ok(await p.locator(mode==='p'?'#paint-panel':'#terminal .term-side').isVisible())
    if(frames.some(row=>String(row)!==String(base)))failures.push([label,mode,frames.at(-1)])
    if(label==='default'&&mode!=='Escape')await shot(mode)
   }
 }
 await check('default')
 await key('F8')
 await check('focus')
 await key('F8')
 await p.setViewportSize({width:1920,height:1080})
 await check('wide')
 const grip=await p.locator('.rightDock').boundingBox()
 await p.mouse.move(grip.x+2,grip.y+60)
 await p.mouse.down()
 await p.mouse.move(grip.x-80,grip.y+60,{steps:4})
 await p.mouse.up()
 await check('custom',true)
 console.log(JSON.stringify(failures))
 assert.deepEqual(errors,[])
 assert.deepEqual(failures,[])
}finally{await browser.close()}
