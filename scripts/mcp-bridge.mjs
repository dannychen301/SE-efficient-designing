import {WebSocketServer} from 'ws'
import {randomUUID} from 'node:crypto'

function setup(server){
  const sockets=new WebSocketServer({noServer:true,maxPayload:32*1024*1024})
  let editor
  const pending=new Map()
  server.httpServer.on('upgrade',(req,socket,head)=>{
    if(req.url!=='/sede-mcp')return
    const {origin,host}=req.headers
    const client=!origin && req.headers['x-sede-client']==='stdio'
    if(!/^127\.0\.0\.1:\d+$/.test(host)||(!client && origin!=='http://'+host))return socket.destroy()
    sockets.handleUpgrade(req,socket,head,ws=>{
      ws.on('error',()=>ws.terminate())
      if(client){
        ws.once('message',raw=>{
          if(!editor || editor.readyState!==1)return ws.close(4001,'Enable MCP in SEDE')
          const id=randomUUID()
          pending.set(id,ws)
          ws.on('close',()=>pending.delete(id))
          editor.send(JSON.stringify({id,request:raw.toString()}))
        })
        return
      }
      if(editor)return ws.close(4002,'Another editor is connected')
      editor=ws
      ws.on('message',raw=>{
        try{
          const msg=JSON.parse(raw.toString())
          pending.get(msg.id)?.send(raw.toString())
          pending.delete(msg.id)
        }catch{ws.terminate()}
      })
      ws.on('close',()=>{
        editor=undefined
        for(const c of pending.values())c.close(4003,'Editor disconnected')
        pending.clear()
      })
    })
  })
}
export default {name:'sede-mcp',configureServer:setup,configurePreviewServer:setup}

