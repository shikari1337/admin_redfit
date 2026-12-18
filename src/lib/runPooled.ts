/** Run `task` over `items`, `width` at a time, reporting progress as it goes. */
export async function runPooled<T, R>(
  items: T[],
  width: number,
  task: (item: T) => Promise<R>,
  onResult: (r: R) => void,
): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(width, items.length) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      onResult(await task(items[i]));
    }
  });
  await Promise.all(workers);
}
