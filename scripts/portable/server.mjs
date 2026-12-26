import {createServer} from 'node:http'
import {createHash} from 'node:crypto'
import {readFileSync, readdirSync, mkdirSync} from 'node:fs'
import {join, extname} from 'node:path'
import {createContentMiddleware} from '../local-content-plugin.mjs'
import mcp from '../mcp-bridge.mjs'

// Runs from the packaged runtime folder, with no dependency on the working directory.
const root=join(import.meta.dirname,'..')
const data=join(root,'data')
mkdirSync(data,{recursive:true})
const port=5282, host='127.0.0.1:'+port, origin='http://'+host
const identity=createHash('sha256').update(root.toLowerCase()).update(readFileSync(join(root,'version.txt'))).digest('hex')
const content=createContentMiddleware(data)
const web=join(root,'web')
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.wasm':'application/wasm'}
const files=new Map()
for(const name of ['index.html',...readdirSync(join(web,'assets')).map(n=>'assets/'+n)]){
  const type=types[extname(name)]
  if(type)files.set('/'+name,{type,bytes:readFileSync(join(web,name))})
}
files.set('/',files.get('/index.html'))

// Keep the local service alive while any editor tab is open, including across a reload.
const sessions=new Set()
let shutdown
function idle(ms){
  clearTimeout(shutdown)
  if(!sessions.size)shutdown=setTimeout(()=>process.exit(0),ms)
}
function serve(req,res){
  const fail=status=>{res.writeHead(status);res.end()}
  if(req.headers.host!==host || (req.headers.origin&&req.headers.origin!==origin) ||
      req.headers['sec-fetch-site']==='cross-site' || !req.url.startsWith('/') || req.url.startsWith('//'))return fail(403)
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('X-Frame-Options','DENY')
  const path=req.url.split('?')[0]
  if(path.startsWith('/api/se-content/'))return content(req,res,()=>fail(404))
  if(req.method!=='GET')return fail(405)
  if(path==='/portable/instance'){
    idle(90000)
    return res.end(identity)
  }
  if(path==='/portable/window'){
    res.writeHead(200,{'Content-Type':'text/event-stream'})
    sessions.add(res)
    clearTimeout(shutdown)
    res.write(': connected\n\n')
    res.on('close',()=>{sessions.delete(res);idle(12000)})
    return
  }
  const file=files.get(path)
  if(!file)return fail(404)
  res.writeHead(200,{'Content-Type':file.type})
  res.end(file.bytes)
}
const server=createServer((req,res)=>{
  Promise.resolve().then(()=>serve(req,res)).catch(()=>{
    if(!res.headersSent)res.writeHead(500)
    res.end()
  })
})
mcp.configurePreviewServer({httpServer:server})
server.on('error',async error=>{
  if(error.code==='EADDRINUSE'){
    try{
      const r=await fetch(origin+'/portable/instance',{redirect:'error',signal:AbortSignal.timeout(1800)})
      if(r.ok&&await r.text()===identity){
        console.log(origin)
        return
      }
    }catch{}
  }
  console.error(error.code??error.message)
  process.exitCode=1
})
server.listen(port,'127.0.0.1',()=>{
  idle(90000)
  console.log(origin)
})
