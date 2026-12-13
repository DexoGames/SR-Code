// Run lab tasks on worker threads. Results arrive in completion order.
import {Worker} from 'node:worker_threads';
import {availableParallelism} from 'node:os';

export async function runTasks(tasks, {threads = availableParallelism() - 1, framesDir = null, progress = null} = {}) {
  const results = [];
  let next = 0;
  threads = Math.max(1, Math.min(threads, tasks.length));
  await new Promise((resolveAll, reject) => {
    let live = threads;
    for (let t = 0; t < threads; t++) {
      const worker = new Worker(new URL('./worker.mjs', import.meta.url), {workerData: {framesDir}});
      const feed = () => {
        if (next >= tasks.length) { worker.terminate(); if (--live === 0) resolveAll(); return; }
        worker.postMessage(tasks[next++]);
      };
      worker.on('message', ({task, row}) => {
        results.push({...task, ...row});
        progress?.(results.length, tasks.length);
        feed();
      });
      worker.on('error', reject);
      feed();
    }
  });
  return results;
}
