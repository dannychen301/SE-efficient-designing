import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, access, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

const apiPrefix = '/api/se-content/'
const allowedExtension = /\.(sbc|xml|mwm|dds)$/i

async function validateContentRoot(input) {
  if (typeof input !== 'string' || !path.isAbsolute(input)) throw new Error('请输入 Content 目录的绝对路径。')
  const root = await realpath(input)
  await Promise.all(['Data/CubeBlocks','Models','Textures'].map((part) => access(path.join(root,part))))
  return root
}

async function walk(root, relative, accept, output) {
  const entries = await readdir(path.join(root,relative),{withFileTypes:true}).catch(() => [])
  await Promise.all(entries.map(async (entry) => {
    const child = path.join(relative,entry.name)
    if (entry.isDirectory()) await walk(root,child,accept,output)
    else if (entry.isFile() && accept(child)) output.push(child.replaceAll('\\','/'))
  }))
}

export function createContentMiddleware(projectDir) {
  const settingsFile = path.join(projectDir, '.sede-local.json')
  let rootPromise
  let indexPromise
  const getRoot = () => rootPromise ??= (async () => {
    const settings = JSON.parse(await readFile(settingsFile,'utf8').catch(() => '{}'))
    return validateContentRoot(settings.contentRoot ?? '')
  })()
  const getIndex = () => indexPromise ??= (async () => {
    const root = await getRoot(), definitions = [], assets = []
    await Promise.all([
      walk(root,'Data/CubeBlocks',(p) => /\.(sbc|xml)$/i.test(p),definitions),
      walk(root,'Data/AssetModifiers',(p) => /\.(sbc|xml)$/i.test(p),definitions),
      walk(root,'Models',(p) => /\.mwm$/i.test(p),assets),
      walk(root,'Textures',(p) => /\.dds$/i.test(p),assets),
    ])
    definitions.sort(); assets.sort()
    return {root,definitions,assets}
  })()
  const json = (res,status,value) => {
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
    res.end(JSON.stringify(value))
  }
  return async (req,res,next) => {
    const url = new URL(req.url ?? '/',`http://${req.headers.host ?? 'localhost'}`)
    if (!url.pathname.startsWith(apiPrefix)) return next()
    // The endpoint serves local game files. Require same-origin requests from the local app.
    const host = url.hostname
    const origin = req.headers.origin
    if (!['127.0.0.1','localhost','[::1]'].includes(host) || req.headers['x-sede-local'] !== '1' ||
        (origin && origin !== url.origin) || req.headers['sec-fetch-site'] === 'cross-site') {
      return json(res,403,{error:'仅允许本机工作台访问游戏资源。'})
    }
    try {
      const route = url.pathname.slice(apiPrefix.length)
      if (route === 'connect' && req.method === 'POST') {
        let body = ''
        for await (const chunk of req) { body += chunk; if (body.length > 4096) throw new Error('路径请求过长。') }
        const root = await validateContentRoot(JSON.parse(body).path)
        await writeFile(settingsFile,JSON.stringify({contentRoot:root},null,2),'utf8')
        rootPromise = Promise.resolve(root); indexPromise = undefined
        return json(res,200,{root})
      }
      if (route === 'catalog' && req.method === 'GET') {
        indexPromise = undefined // Rescan after Steam updates even with the server running.
        const index = await getIndex()
        const documents = await Promise.all(index.definitions.map(async (name) => ({name,text:await readFile(path.join(index.root,name),'utf8')})))
        const optionalText = (file) => readFile(path.join(index.root,'Data',file),'utf8').catch(() => '')
        documents.unshift({name:'Data/BlockVariantGroups.sbc',text:await optionalText('BlockVariantGroups.sbc')})
        documents.unshift({name:'Data/Components.sbc',text:await optionalText('Components.sbc')})
        const [categoryXml,labelsXml,englishXml] = await Promise.all([
          optionalText('BlockCategories.sbc'), optionalText('Localization/MyTexts.zh-CN.resx'), optionalText('Localization/MyTexts.resx'),
        ])
        // Local extraction is opt-in. Never load DLLs from a browser-selected folder.
        const cache = await readFile(path.join(projectDir,'.sede-collision.json'),'utf8').then(JSON.parse).catch(()=>({}))
        const collisions=Object.create(null)
        const pending=index.assets.filter(name=>cache[name.toLowerCase()])
        // Limit peak memory when validating a full local library of MWM files.
        for(let i=0;i<pending.length;i+=8)await Promise.all(pending.slice(i,i+8).map(async name=>{
          const key=name.toLowerCase(), row=cache[key]
          const bytes=await readFile(path.join(index.root,name)).catch(()=>null)
          if(bytes && createHash('sha256').update(bytes).digest('hex')===row.hash.toLowerCase()) collisions[key]=row.parts
        }))
        return json(res,200,{root:index.root,assets:index.assets,documents,categoryXml,labelsXml,englishXml,collisions})
      }
      if (route === 'file' && req.method === 'GET') {
        const root = await getRoot(), relative = url.searchParams.get('path') ?? ''
        if (!relative || path.isAbsolute(relative) || !allowedExtension.test(relative)) throw new Error('资源路径无效。')
        const file = await realpath(path.resolve(root,relative))
        const within = path.relative(root,file)
        if (!within || within.startsWith('..') || path.isAbsolute(within) || !allowedExtension.test(file)) throw new Error('资源路径超出 Content 目录。')
        const info = await stat(file)
        if (!info.isFile()) throw new Error('资源不是文件。')
        // Send a single small compressed mip. Do not transfer full textures for LOD paint.
        if(url.searchParams.get('small')==='1'&&/\.dds$/i.test(file)){
          const handle=await open(file,'r')
          try{
            const header=Buffer.alloc(148)
            await handle.read(header,0,148,0)
            const dx10=header.toString('ascii',84,88)==='DX10'
            const len=dx10?148:128
            let w=header.readUInt32LE(16),h=header.readUInt32LE(12),offset=len
            const count=Math.max(1,header.readUInt32LE(28))
            if(!w||!h||w>32768||h>32768||count>16)throw Error('Invalid DDS')
            for(let i=1;i<count&&Math.max(w,h)>64;i++){
              offset+=Math.ceil(w/4)*Math.ceil(h/4)*16
              w=Math.max(1,w>>1);h=Math.max(1,h>>1)
            }
            const bytes=Math.ceil(w/4)*Math.ceil(h/4)*16
            if(bytes>262144||offset+bytes>info.size)throw Error('Missing DDS mip')
            const out=Buffer.alloc(len+bytes)
            header.copy(out,0,0,len)
            out.writeUInt32LE(w,16);out.writeUInt32LE(h,12);out.writeUInt32LE(1,28);out.writeUInt32LE(bytes,20)
            if((await handle.read(out,len,bytes,offset)).bytesRead!==bytes)throw Error('Incomplete DDS mip')
            res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'private, no-cache','X-Content-Type-Options':'nosniff'})
            res.end(out);return
          }finally{await handle.close()}
        }
        res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':info.size,'Cache-Control':'private, no-cache','X-Content-Type-Options':'nosniff'})
        createReadStream(file).pipe(res)
        return
      }
      return json(res,404,{error:'资源接口不存在。'})
    } catch (error) {
      return json(res,400,{error:error instanceof Error ? error.message : '本机资源读取失败。'})
    }
  }
}

export function localContentPlugin(projectDir) {
  const middleware=createContentMiddleware(projectDir)
  return {name:'sede-local-content',configureServer(server) { server.middlewares.use(middleware) },configurePreviewServer(server) { server.middlewares.use(middleware) }}
}
