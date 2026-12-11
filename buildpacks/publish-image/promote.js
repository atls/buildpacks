import { promoteImages } from './src/promote.js'

await promoteImages(JSON.parse(process.env.RELEASES ?? ''))
