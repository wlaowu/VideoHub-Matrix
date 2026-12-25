import { HttpFailure } from '../../http/failure.ts';

const memberHashLimit = 2;
const memberHashQueueLimit = 32;
const memberHashWaitMs = 5000;
type HashWaiter = {
  deadline: number;
  timer: NodeJS.Timeout;
  resolve: () => void;
  reject: (error: HttpFailure) => void;
};
const waiting: HashWaiter[] = [];
let admitted = 0;
const hashBusy = () =>
  new HttpFailure(429, 'MEMBER_HASH_BUSY', undefined, '登录尝试过于频繁，请稍后再试');

// Leave libuv workers available for DNS, filesystem and admin authentication.
export async function withMemberHashSlot<T>(work: () => Promise<T>) {
  if (admitted < memberHashLimit) {
    admitted++;
  } else {
    if (waiting.length >= memberHashQueueLimit) throw hashBusy();
    await new Promise<void>((resolve, reject) => {
      const deadline = performance.now() + memberHashWaitMs;
      const timer = setTimeout(() => {
        const index = waiting.indexOf(waiter);
        if (index < 0) return;
        waiting.splice(index, 1);
        reject(hashBusy());
      }, memberHashWaitMs);
      const waiter = { deadline, timer, resolve, reject };
      waiting.push(waiter);
    });
  }
  try {
    return await work();
  } finally {
    admitted--;
    let next: HashWaiter | undefined;
    while ((next = waiting.shift())) {
      clearTimeout(next.timer);
      // The timer callback can be delayed when the event loop is busy.
      if (performance.now() >= next.deadline) {
        next.reject(hashBusy());
        continue;
      }
      admitted++;
      next.resolve();
      break;
    }
  }
}
