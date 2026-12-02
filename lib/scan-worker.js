import { parentPort, workerData } from 'node:worker_threads'
import { scanFiles } from './sessions.js'

parentPort.postMessage(await scanFiles(workerData))
