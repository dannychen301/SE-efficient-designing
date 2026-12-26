import mcp from './scripts/mcp-bridge.mjs'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { localContentPlugin } from './scripts/local-content-plugin.mjs'

const projectDir = fileURLToPath(new URL('.',import.meta.url))

export default defineConfig({
  optimizeDeps:{entries:['index.html']},plugins:[localContentPlugin(projectDir),mcp],
  server:{
    watch:{ignored:['**/.bench/**','**/.npm-cache/**','**/mcp-exports/**','**/launcher/**','**/.release-staging/**']},
    fs:{deny:['**/.bench/**','**/mcp-exports/**','.env','.env.*','*.{crt,pem}','**/.git/**','**/launcher/**','**/.sede-local.json','**/.sede-collision.json']},
  },
})



