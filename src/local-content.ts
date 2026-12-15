export type NativeAssetReader = { arrayBuffer(): Promise<ArrayBuffer> }
export type LocalDefinition = { text(): Promise<string> }
type ContentCatalog = { root: string; assets: string[]; documents: Array<{name:string; text:string}> }

const headers = { 'X-SEDE-Local':'1' }
async function request(url: string, options?: RequestInit) {
  const response = await fetch(url,{...options,headers:{...headers,...options?.headers}})
  if (!response.ok) {
    const detail = await response.json().catch(() => null) as {error?:string} | null
    throw new Error(detail?.error ?? `本机资源接口返回 ${response.status}。`)
  }
  return response
}

export async function openLocalContent(root?: string) {
  if (root !== undefined) await request('/api/se-content/connect',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:root}),
  })
  const catalog = await (await request('/api/se-content/catalog')).json() as ContentCatalog
  const assets = new Map<string,NativeAssetReader>()
  for (const name of catalog.assets) {
    const key = name.replaceAll('\\','/').toLowerCase()
    assets.set(key,{arrayBuffer:async () => (await request(`/api/se-content/file?${new URLSearchParams({path:name})}`)).arrayBuffer()})
  }
  const documents: LocalDefinition[] = catalog.documents.map((doc) => ({text:async () => doc.text}))
  return {root:catalog.root,assets,documents}
}
