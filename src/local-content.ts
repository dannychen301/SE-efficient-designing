export type NativeAssetReader = { arrayBuffer(): Promise<ArrayBuffer>; smallDds?():Promise<ArrayBuffer> }
export type LocalDefinition = { text(): Promise<string> }
type ContentCatalog = { collisions?:Record<string,import("./collision.ts").Part[]>; root: string; assets: string[]; documents: Array<{name:string; text:string}>; categoryXml?:string; englishXml?:string; labelsXml?:string }

export function readBlockIndex(categoryXml = '', labelsXml = '') {
  const labels: Record<string,string> = Object.create(null)
  const categories: Array<{name:string; ids:string[]}> = []
  const parse = (xml:string) => new DOMParser().parseFromString(xml.trimStart(),'application/xml')
  if (labelsXml) {
    for (const row of Array.from(parse(labelsXml).getElementsByTagName('data'))) {
      const key = row.getAttribute('name')
      const label = row.getElementsByTagName('value')[0]?.textContent?.trim()
      if (key?.startsWith('DisplayName_') && label) labels[key] = label
    }
  }
  if (categoryXml) {
    for (const row of Array.from(parse(categoryXml).getElementsByTagName('Category'))) {
      const group = row.getElementsByTagName('Name')[0]?.textContent?.trim() ?? ''
      if (/^Section1_Position1_(Large|Small)Blocks$/.test(group)) continue
      const key = row.getElementsByTagName('DisplayName')[0]?.textContent?.trim() ?? ''
      const name = labels[key] || key.replace(/^DisplayName_Category_/, '') || group
      const ids = Array.from(row.getElementsByTagName('string'), item => item.textContent?.trim().replace(/^MyObjectBuilder_/, '') ?? '').filter(Boolean)
      if (name && ids.length) categories.push({name,ids})
    }
  }
  return {labels,categories}
}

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
    assets.set(key,{smallDds:async()=> (await request('/api/se-content/file?'+new URLSearchParams({path:name,small:'1'}))).arrayBuffer(),arrayBuffer:async () => (await request(`/api/se-content/file?${new URLSearchParams({path:name})}`)).arrayBuffer()})
  }
  const documents: LocalDefinition[] = catalog.documents.map((doc) => ({text:async () => doc.text}))
  return {root:catalog.root,assets,documents,collisions:catalog.collisions??{},englishLabels:readBlockIndex("",catalog.englishXml).labels,...readBlockIndex(catalog.categoryXml,catalog.labelsXml || catalog.englishXml)}
}

