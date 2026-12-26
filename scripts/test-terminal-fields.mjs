import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
mkdirSync('.bench',{recursive:true})
const page=`<script type="module">
import {transformBlocks} from '/src/core/transform.ts'
import {importBlueprint,exportBlueprint,createBlock} from '/src/blueprint.ts'
import {newProject,STARTER_CATALOG} from '/src/types.ts'
import {terminalFields} from '/src/terminalFields.ts'
const p=newProject()
const g=p.grids[0]
const owner=document.createElement('div')
document.body.append(owner)
const create=(type,subtype)=>{
 const b=createBlock(type,subtype,[g.blocks.length*20,0,0])
 g.blocks.push(b)
 return b
}
for(const [type,subtype,key,input,expected] of [
 ['MotorSuspension','SmallSuspension3x3','StrengthNew','70','.7'],
 ['MotorStator','LargeStator','TargetVelocity','-50','-.5'],
 ['Gyro','LargeBlockGyro','GyroPower','40','.4'],
 ['BatteryBlock','LargeBlockBatteryBlock','ChargeMode','1','1'],
 ['Thrust','SmallBlockSmallThrust','ThrustOverride','500','500'],
 ['TimerBlock','TimerBlockLarge','Delay','5','5000']
]){
 const b=create(type,subtype)
 owner.replaceChildren()
 terminalFields(owner,b,fn=>fn())
 const field=document.querySelector('#terminal-'+key)
 field.value=input
 field.dispatchEvent(new Event('change'))
 if(Number(b.settings[key])!==Number(expected))throw Error('value '+key)
 const doc=new DOMParser().parseFromString(exportBlueprint(p),'application/xml')
 if(Number(doc.querySelector(key)?.textContent)!==Number(expected))throw Error('export '+key)
 field.nextElementSibling.click()
 if(Object.hasOwn(b.settings,key))throw Error('reset '+key)
}
fetch('/result',{method:'POST',body:'PASS'})</script>`
let finish
const result=new Promise(r=>finish=r)
const server=await createServer({configFile:false,optimizeDeps:{entries:['src/core/transform.ts']},cacheDir:'node_modules/.vite-terminal-fields',server:{port:5317,host:'127.0.0.1',watch:null},plugins:[{name:'transform-test',configureServer(s){
  s.middlewares.use('/result',(req,res)=>{req.on('data',chunk=>finish(chunk.toString()));res.end()})
  s.middlewares.use('/check',(req,res)=>{res.setHeader('Content-Type','text/html');res.end('<script>onerror=m=>fetch("/result",{method:"POST",body:String(m)})</script>'+page)})
}}]})
await server.listen()
const browser=spawn(process.env.SEDE_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--no-first-run','--disable-background-networking','--user-data-dir='+mkdtempSync(resolve('.bench/transform-')),server.resolvedUrls.local[0]+'check'],{windowsHide:true,stdio:'ignore'})
try{
  const response=await Promise.race([result,new Promise(r=>setTimeout(()=>r('timeout'),15000).unref())])
  if(response!=='PASS')throw Error(response)
  console.log('Terminal field edit, export, reset OK')
}finally{browser.kill();await server.close()}


