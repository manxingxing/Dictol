import { buildApplication } from './build-application.mjs'

buildApplication('win', 'x64', process.argv.slice(2), true)
