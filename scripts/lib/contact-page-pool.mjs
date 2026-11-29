import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const slots = Array.from({length:Math.max(1, Math.min(3, availableParallelism()-2))}, () => ({worker:null, task:null}));
const queue = [];

if (!isMainThread && workerData === 'contact-page') {
  parentPort.on('message', async ({html, url}) => {
    const { readContact } = await import('./business-lead-web.mjs');
    const details = readContact(html, new URL(url));
    parentPort.postMessage({...details, contactLinks:details.contactLinks.map(link => link.href)});
  });
}

function dispatch(slot) {
  if (slot.task || !queue.length) return;
  const task = queue.shift();
  slot.task = task;
  if (!slot.worker) {
    const worker = new Worker(new URL(import.meta.url), {workerData:'contact-page', execArgv:[]});
    slot.worker = worker;
    worker.on('message', result => {
      if (slot.worker !== worker) return;
      const current = slot.task;
      clearTimeout(current.timer);
      slot.task = null;
      worker.unref();
      current.resolve({...result,contactLinks:result.contactLinks.map(href => new URL(href))});
      dispatch(slot);
    });
    const failed = () => {
      if (slot.worker !== worker) return;
      slot.worker = null;
      if (slot.task) {
        clearTimeout(slot.task.timer);
        slot.task.resolve(null);
        slot.task = null;
      }
      dispatch(slot);
    };
    worker.on('error', failed);
    worker.on('exit', failed);
  }
  const worker = slot.worker;
  worker.ref();
  task.timer = setTimeout(() => { void worker.terminate(); }, 8000);
  worker.postMessage({html:task.html, url:task.url});
}

export function parseContactPage(html, url) {
  return new Promise(resolve => {
    queue.push({html,url:url.href,resolve});
    for (const slot of slots) dispatch(slot);
  });
}
