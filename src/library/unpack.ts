import {workerData,parentPort} from 'node:worker_threads';
import {readFileSync} from 'node:fs';
import {readEpub} from './epub.js';
if(parentPort)parentPort.postMessage(readEpub(readFileSync(workerData.file),workerData.dir));
