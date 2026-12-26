import {build} from 'esbuild'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {cpSync,copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'

if(process.platform!=='win32'||process.arch!=='x64'||process.versions.node.split('.')[0]!=='24')throw Error('Use Windows x64 and Node.js 24')
const revision=execFileSync('git',['rev-parse','--short','HEAD'],{encoding:'utf8'}).trim()
const name='SEDE-0.2-Stable-win-x64'
mkdirSync('backups',{recursive:true})
mkdirSync('.bench',{recursive:true})
const stage=mkdtempSync(resolve('.bench/portable-'))
const out=join(stage,name),runtime=join(out,'runtime')
mkdirSync(runtime,{recursive:true})
const read=f=>readFileSync(f,'utf8')
const write=(f,s)=>writeFileSync(join(out,f),s)
const sha=f=>createHash('sha256').update(readFileSync(f)).digest('hex')
const license='.bench/node-'+process.version+'-LICENSE'
if(!existsSync(license))execFileSync('curl.exe',['--fail','--silent','--show-error','--max-time','30','https://raw.githubusercontent.com/nodejs/node/'+process.version+'/LICENSE','-o',license])
if(!read(license).startsWith('Node.js is licensed')||read(license).length<50000)throw Error('Missing Node.js license')
copyFileSync(license,join(runtime,'NODE-LICENSE.txt'))
copyFileSync(process.execPath,join(runtime,'node.exe'))
const notices=[read('LICENSE')]
for(const [dir,dep] of Object.entries(JSON.parse(read('package-lock.json')).packages)){
  if(!dir||dep.dev)continue
  for(const f of readdirSync(dir).filter(f=>/^(licen[cs]e|notice)($|[._-])/i.test(f))){
    notices.push(dir.split('node_modules/').pop()+' '+dep.version+' '+f+'\n'+read(join(dir,f)))
  }
}
write('runtime/THIRD-PARTY.txt',notices.join('\n\n'))
write('version.txt','SEDE 0.2 Stable | Windows x64\r\nSource baseline '+revision+' | Node.js '+process.version+'\r\n')
cpSync('dist',join(out,'web'),{recursive:true})
const html=read('dist/index.html').replace('<title>SE Design Engine</title>','<title>SEDE 0.2 Stable</title>\n    <script>window.sedeSession = new EventSource("/portable/window")</script>')
if(!html.includes('sedeSession'))throw Error('Unexpected page template')
write('web/index.html',html)
for(const [name,source] of [['server','scripts/portable/server.mjs'],['mcp','scripts/mcp.mjs']]){
  await build({entryPoints:[source],outfile:join(runtime,name+'.mjs'),bundle:true,platform:'node',format:'esm',target:'node24',
    define:{'process.env.SEDE_PORT':'"5282"','process.env.WS_NO_BUFFER_UTIL':'"1"','process.env.WS_NO_UTF_8_VALIDATE':'"1"'},
    banner:{js:"import {createRequire as portableRequire} from 'node:module';const require=portableRequire(import.meta.url);"}})
}
cpSync('examples/kestrel-k27',join(out,'examples','kestrel-k27'),{recursive:true})
write('README.txt','\uFEFF'+read('scripts/portable/README.txt').replace(/\r?\n/g,'\r\n'))
execFileSync(join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),[
  '/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001','/win32icon:launcher\\SEDE.ico',
  '/out:'+join(out,'SEDE 0.2 Stable.exe'),'scripts\\portable\\Launcher.cs'
],{stdio:'inherit'})
// Write into a fresh directory so rebuilding can never replace an existing user profile.
const destination=mkdtempSync(resolve('backups/Stable-0.2-'+revision+'-'))
const zip=join(destination,name+'.zip')
execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
  '$ErrorActionPreference="Stop"; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:SEDE_PACK_DIR,$env:SEDE_PACK_ZIP,[IO.Compression.CompressionLevel]::Optimal,$true)'],
  {env:{...process.env,SEDE_PACK_DIR:out,SEDE_PACK_ZIP:zip},windowsHide:true})
writeFileSync(zip+'.sha256',sha(zip)+'  '+name+'.zip\r\n')
console.log(zip)
