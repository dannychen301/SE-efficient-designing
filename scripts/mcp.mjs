import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {z} from 'zod'
import WebSocket from 'ws'

const server=new McpServer({name:'sede',version:'0.2.0'})
function call(name,args){
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket('ws://127.0.0.1:'+Number(process.env.SEDE_PORT||5187)+'/sede-mcp',{headers:{'X-SEDE-Client':'stdio'}})
    const timer=setTimeout(()=>{reject(Error('Timeout. Check state before retrying.'));ws.terminate()},15000)
    ws.on('open',()=>ws.send(JSON.stringify({name,args})))
    ws.on('message',raw=>{
      try{resolve(response(name,JSON.parse(raw.toString())))}catch(err){reject(err)}
      
      ws.close()
    })
    ws.on('error',reject)
    ws.on('close',(_,reason)=>{clearTimeout(timer);reject(Error(reason.toString()||'Start SEDE and enable MCP'))})
  })
}
import {tools} from './mcp-tools.mjs'
for(const [name,{description,inputSchema,readOnlyHint}] of tools) server.registerTool(name,{description,inputSchema,annotations:{readOnlyHint,destructiveHint:false,openWorldHint:false}},args=>call(name,args))
await server.connect(new StdioServerTransport())
import {mkdirSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
function response(name,msg){
  if(msg.error)return {content:[{type:'text',text:String(msg.error)}],isError:true}
  if(name==='sede_snapshot')return {content:[{type:'image',mimeType:'image/jpeg',data:msg.result}]}
  if(name==='sede_export'){
    const folder=new URL('../mcp-exports/',import.meta.url)
    mkdirSync(folder,{recursive:true})
    const path=fileURLToPath(new URL(randomUUID()+(msg.result.format==='project'?'.sede.json':'.sbc'),folder))
    const {xml,...stats}=msg.result
    writeFileSync(path,xml,{flag:'wx'})
    return {content:[{type:'text',text:JSON.stringify({path,...stats})}]}
  }
  return {content:[{type:'text',text:JSON.stringify(msg.result)}]}
}

