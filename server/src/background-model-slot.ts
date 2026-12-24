type Waiting = {
  begin: () => void;
  cancel: () => void;
};

/** One model request at a time for unattended work. Reader requests use their own slots. */
export function createBackgroundModelSlot() {
  const waiting: Waiting[] = [];
  let occupied = false;

  return async function run<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const entry: Waiting = {
        begin: () => {
          signal?.removeEventListener('abort', entry.cancel);
          occupied = true;
          resolve();
        },
        cancel: () => {
          const index = waiting.indexOf(entry);
          if (index !== -1) waiting.splice(index, 1);
          reject(signal!.reason);
        },
      };
      if (occupied) {
        waiting.push(entry);
        signal?.addEventListener('abort', entry.cancel, { once: true });
      } else {
        entry.begin();
      }
    });
    try {
      signal?.throwIfAborted();
      return await work();
    } finally {
      occupied = false;
      waiting.shift()?.begin();
    }
  };
}
