import { buildApplication } from './build-application.mjs'

buildApplication('mac', process.argv[2], process.argv.slice(3), true)
