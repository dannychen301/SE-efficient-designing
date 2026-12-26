import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {execFileSync,spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync} from 'node:fs'
import {createServer} from 'node:net'
import {resolve,join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'

const zip=resolve(process.argv[2])
const read=f=>readFileSync(f,'utf8')
assert.equal(createHash('sha256').update(readFileSync(zip)).digest('hex'),read(zip+'.sha256').slice(0,64))
const probe=createServer()
await new Promise((ok,fail)=>probe.once('error',fail).listen(5282,'127.0.0.1',ok))
await new Promise(ok=>probe.close(ok))
mkdirSync('.bench',{recursive:true})
const folder=mkdtempSync(resolve('.bench/便携 验收-'))
execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
  '$ErrorActionPreference="Stop"; Expand-Archive -LiteralPath $env:SEDE_ZIP -DestinationPath $env:SEDE_OUT'],
  {env:{...process.env,SEDE_ZIP:zip,SEDE_OUT:folder},windowsHide:true})
const root=join(folder,readdirSync(folder)[0])
console.log(root)
assert.deepEqual(readdirSync(root).sort(),['README.txt','SEDE 0.2 Stable.exe','examples','runtime','version.txt','web'])
const origin='http://127.0.0.1:5282'
const env={...process.env,PATH:process.env.SystemRoot+'\\System32'}
const start=()=>execFileSync(join(root,'SEDE 0.2 Stable.exe'),['--check'],{env,cwd:folder,windowsHide:true,stdio:'ignore',timeout:20000})
start()
start()
assert.match(await (await fetch(origin)).text(),/SEDE 0.2 Stable/)
for(const path of ['/data/.sede-local.json','/runtime/node.exe','/api/se-content/catalog']){
  assert.equal((await fetch(origin+path)).status,path.includes('/api/')?403:404)
}
const chrome=process.env.SEDE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const browser=spawn(chrome,['--headless','--window-size=1680,1040','--remote-debugging-pipe','--no-first-run','--disable-background-networking','--enable-unsafe-swiftshader','--user-data-dir='+join(root,'data','browser'),'about:blank'],{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']})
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
  return new Promise((ok,fail)=>{
    const id=++seq,timer=setTimeout(()=>fail(Error(method)),15000)
    callbacks.set(id,e=>{clearTimeout(timer);callbacks.delete(id);e.error?fail(Error(e.error.message)):ok(e.result)})
    browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0')
  })
}
async function evaluate(expression){
  const e=await call('Runtime.evaluate',{expression,returnByValue:true})
  if(e.exceptionDetails)throw Error(e.exceptionDetails.exception?.description)
  return e.result.value
}
async function until(expression){
  for(let i=0;i<150;i++){
    if(await evaluate(expression))return
    await wait(150)
  }
  throw Error('Timed out: '+expression)
}
const client=new Client({name:'portable-test',version:'1'})
try{
  const {targetId}=await call('Target.createTarget',{url:'about:blank'})
  sessionId=(await call('Target.attachToTarget',{targetId,flatten:true})).sessionId
  await call('Page.navigate',{url:origin})
  await until('document.querySelector(".statusbar button") && window.sedeSession?.readyState===1 && !document.querySelector("#load-game-catalog").disabled')
  assert.equal(await evaluate('!!document.querySelector("#viewport").getContext("webgl2")'),true)
  console.log('Clean start, duplicate launch and WebGL2 OK')
  await evaluate('document.querySelector("#language").click()')
  await until('document.documentElement.lang==="en" && document.querySelector("#import-blueprint").textContent==="Import blueprint"')
  await call('Page.reload')
  await until('document.documentElement.lang==="en" && document.querySelector("#save-project")?.textContent==="Save" && window.sedeSession?.readyState===1')
  await evaluate('document.querySelector("#language").click()')
  await until('document.querySelector("#save-project").textContent==="保存工程"')
  console.log('English selection, persistence and Chinese restore OK')
  const content=process.argv[3]
  if(content){
    await evaluate('document.querySelector("#content-path").value='+JSON.stringify(content)+';document.querySelector("#load-game-catalog").click()')
    await until('document.querySelector("#content-state").textContent.includes("已载入")')
    console.log(await evaluate('document.querySelector("#content-state").textContent'))
    assert.ok(existsSync(join(root,'data','.sede-local.json')))
  }
  const {root:dom}=await call('DOM.getDocument')
  const {nodeId}=await call('DOM.querySelector',{nodeId:dom.nodeId,selector:'#file-project'})
  await call('DOM.setFileInputFiles',{nodeId,files:[join(root,'examples/kestrel-k27/Kestrel-K27.sede.json')]})
  await until('document.querySelector("#project-name").value==="Kestrel K-27"')
  await evaluate('document.querySelector(".statusbar button").click()')
  await until('document.querySelector(".statusbar button").textContent.includes("可读写")')
  await client.connect(new StdioClientTransport({command:join(root,'runtime/node.exe'),args:[join(root,'runtime/mcp.mjs')],env:{...env,SEDE_PORT:'5187'},cwd:folder}))
  const mcp=async(name,args={})=>{
    const r=await client.callTool({name:'sede_'+name,arguments:args})
    if(r.isError)throw Error(r.content[0].text)
    return JSON.parse(r.content[0].text)
  }
  assert.equal((await mcp('project')).items[0].count,713)
  if(content)assert.equal((await mcp('space_report')).ions,30)
  for(const format of ['sbc','project']){
    const result=await mcp('export',{format})
    assert.equal(result.blocks,713)
    assert.ok(result.path.startsWith(join(root,'mcp-exports')+'\\')&&existsSync(result.path))
  }
  console.log('K-27 project and both portable MCP exports OK')
}finally{
  await client.close()
  browser.kill()
}
await wait(14000)
await assert.rejects(fetch(origin,{signal:AbortSignal.timeout(2000)}),e=>e.cause?.code==='ECONNREFUSED')
console.log('Auto shutdown OK')
