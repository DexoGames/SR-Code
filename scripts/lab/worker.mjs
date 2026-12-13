import {parentPort, workerData} from 'node:worker_threads';
import {runTrial} from './trial.mjs';

parentPort.on('message', async task => {
  try {
    parentPort.postMessage({task, row: await runTrial(task, workerData)});
  } catch (error) {
    parentPort.postMessage({task, row: {pass: false, wrong: false, error: 'simulation: ' + error.message, crashed: true}});
  }
});
