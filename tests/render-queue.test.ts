import { expect, test } from 'vitest';
import { RenderQueue } from '../src/pdf/render-queue';

const settle = () => new Promise(resolve => setTimeout(resolve));

test('runs the lowest pages first, within the limit, and skips removed ones', async () => {
  const queue = new RenderQueue(2);
  const started: number[] = [];
  const finish = new Map<number, () => void>();
  const add = (key: number) => queue.add(key, () => {
    started.push(key);
    return new Promise(resolve => finish.set(key, resolve));
  });
  [5, 6, 9, 3, 4].forEach(add);
  expect(started).toEqual([5, 6]);
  queue.delete(3);
  finish.get(5)!();
  await settle();
  expect(started).toEqual([5, 6, 4]);
  queue.clear();
  finish.get(6)!();
  finish.get(4)!();
  await settle();
  expect(started).toEqual([5, 6, 4]);
});

test('continues after a job fails', async () => {
  const queue = new RenderQueue(1);
  let ran = false;
  queue.add(1, () => Promise.reject(new Error('failed')));
  queue.add(2, () => { throw new Error('failed before returning a promise'); });
  queue.add(3, async () => { ran = true; });
  await settle();
  expect(ran).toBe(true);
});
