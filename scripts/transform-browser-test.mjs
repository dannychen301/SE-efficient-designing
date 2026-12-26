import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
mkdirSync('.bench',{recursive:true})
const page=`<script type="module">
import {transformBlocks} from '/src/core/transform.ts'
import {importBlueprint,exportBlueprint,createBlock} from '/src/blueprint.ts'
import {newProject,STARTER_CATALOG} from '/src/types.ts'
const p=newProject(), g=p.grids[0]
const b=createBlock('MotorStator','LargeStator',[0,0,0],[1,2,1])
const h=createBlock('MotorRotor','LargeRotor',[0,0,0])
const child={...g,position:[0,.4708642244,0],blocks:[h],id:'child',entityId:'222'}
g.blocks.push(b)
p.grids.push(child)
p.joints.push({id:'J',name:'J',kind:'rotor',baseGridId:g.id,topGridId:'child',baseBlockId:b.id,topBlockId:h.id,axis:[0,1,0],pivot:[1.25,1.6708642244,1.25],angle:0,referenceAngle:0,displacement:.05,referenceDisplacement:.05,min:-90,max:90})
const original=importBlueprint(exportBlueprint(p))
const [base,head]=transformBlocks(original,[b.id,h.id],STARTER_CATALOG,{kind:'copy',offset:[4,0,0]})
const copy=importBlueprint(exportBlueprint(original))
if(copy.grids.length!==3||copy.joints.length!==2||!copy.joints.some(j=>j.baseBlockId===base&&j.topBlockId===head&&j.topGridId!==child.entityId))throw Error('lost joint')
if(Math.abs(copy.grids[2].position[0]-10)>1e-6)throw Error('offset')
fetch('/result',{method:'POST',body:'PASS'})
</script>`
let finish
const result=new Promise(r=>finish=r)
const server=await createServer({configFile:false,optimizeDeps:{entries:['src/core/transform.ts']},cacheDir:'node_modules/.vite-transform-test',server:{port:5298,host:'127.0.0.1',watch:null},plugins:[{name:'transform-test',configureServer(s){
  s.middlewares.use('/result',(req,res)=>{req.on('data',chunk=>finish(chunk.toString()));res.end()})
  s.middlewares.use('/check',(req,res)=>{res.setHeader('Content-Type','text/html');res.end('<script>onerror=m=>fetch("/result",{method:"POST",body:String(m)})</script>'+page)})
}}]})
await server.listen()
const browser=spawn(process.env.SEDE_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--no-first-run','--disable-background-networking','--user-data-dir='+mkdtempSync(resolve('.bench/transform-')),server.resolvedUrls.local[0]+'check'],{windowsHide:true,stdio:'ignore'})
try{
  const response=await Promise.race([result,new Promise(r=>setTimeout(()=>r('timeout'),15000).unref())])
  if(response!=='PASS')throw Error(response)
  console.log('Native SBC import -> copy rotor pair -> export -> import OK')
}finally{browser.kill();await server.close()}

