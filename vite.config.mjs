import { defineConfig } from 'vite'
import { createReadStream } from 'node:fs'
import { access, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectDir = path.dirname(fileURLToPath(import.meta.url))
const settingsFile = path.join(projectDir, '.sede-local.json')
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

function localContentPlugin() {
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
  const middleware = async (req,res,next) => {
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
        const index = await getIndex()
        const documents = await Promise.all(index.definitions.map(async (name) => ({name,text:await readFile(path.join(index.root,name),'utf8')})))
        return json(res,200,{root:index.root,assets:index.assets,documents})
      }
      if (route === 'file' && req.method === 'GET') {
        const root = await getRoot(), relative = url.searchParams.get('path') ?? ''
        if (!relative || path.isAbsolute(relative) || !allowedExtension.test(relative)) throw new Error('资源路径无效。')
        const file = await realpath(path.resolve(root,relative))
        const within = path.relative(root,file)
        if (!within || within.startsWith('..') || path.isAbsolute(within) || !allowedExtension.test(file)) throw new Error('资源路径超出 Content 目录。')
        const info = await stat(file)
        if (!info.isFile()) throw new Error('资源不是文件。')
        res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':info.size,'Cache-Control':'private, max-age=300','X-Content-Type-Options':'nosniff'})
        createReadStream(file).pipe(res)
        return
      }
      return json(res,404,{error:'资源接口不存在。'})
    } catch (error) {
      return json(res,400,{error:error instanceof Error ? error.message : '本机资源读取失败。'})
    }
  }
  return {name:'sede-local-content',configureServer(server) { server.middlewares.use(middleware) },configurePreviewServer(server) { server.middlewares.use(middleware) }}
}

export default defineConfig({plugins:[localContentPlugin()]})
