import { createServer } from 'node:http'

createServer((request, response) => response.end('shared-extension-ok')).listen(
  Number(process.env.PORT || 3000),
  '0.0.0.0'
)
