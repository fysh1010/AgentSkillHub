import assert from "node:assert/strict";
import { createTranslationQueue } from "../src/utils/translationQueue.ts";

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
};
const settle = async () => { await Promise.resolve(); await Promise.resolve(); };

// 相同原文在排队和请求途中都只发送一次；后续任务也不能突破三个并发。
{
  const requests = new Map();
  const results = new Map();
  let active = 0;
  let peak = 0;
  const queue = createTranslationQueue({
    translate(text) {
      const task = deferred();
      requests.set(text, task);
      active++;
      peak = Math.max(peak, active);
      return task.promise.finally(() => { active--; });
    },
    onTranslated: (text, translation) => results.set(text, translation),
  });
  for (const text of ["a", "b", "c", "d", "e"]) assert.equal(queue.request(text), true);
  assert.equal(queue.request("a"), false);
  assert.equal(queue.request("e"), false);
  assert.equal(requests.size, 3);
  requests.get("b").resolve("乙");
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(requests.size, 4);
  assert.equal(queue.request("d"), false);
  requests.get("a").resolve("甲");
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(requests.size, 5);
  for (const text of ["c", "d", "e"]) requests.get(text).resolve(text);
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(results.size, 5);
  assert.equal(peak, 3);
  assert.equal(active, 0);
}

// 网络失败及空响应都需要冷却；冷却期后允许显式重试，不会永久屏蔽描述。
{
  let time = 0;
  let calls = 0;
  const results = [];
  const queue = createTranslationQueue({
    now: () => time,
    cooldownMs: 100,
    translate: async () => {
      calls++;
      if (calls === 1) throw new Error("offline");
      return calls === 2 ? "  " : "翻译恢复";
    },
    onTranslated: (_, translation) => results.push(translation),
  });
  assert.equal(queue.request("retry"), true);
  await settle();
  for (let i = 0; i < 10; i++) assert.equal(queue.request("retry"), false);
  assert.equal(calls, 1);
  time = 100;
  assert.equal(queue.request("retry"), true);
  await settle();
  assert.equal(calls, 2);
  assert.equal(queue.request("retry"), false);
  time = 200;
  assert.equal(queue.request("retry"), true);
  await settle();
  assert.deepEqual(results, ["翻译恢复"]);
}

// 关闭自动翻译时丢弃尚未发出的任务；重新开启后由当前可见内容重新请求。
{
  const first = deferred();
  const calls = [];
  const results = [];
  const queue = createTranslationQueue({
    concurrency: 1,
    translate(text) { calls.push(text); return text === "active" ? first.promise : Promise.resolve("已翻译"); },
    onTranslated: (text) => results.push(text),
  });
  queue.request("active");
  queue.request("discarded");
  queue.setEnabled(false);
  assert.equal(queue.request("disabled"), false);
  first.resolve("在途结果");
  await settle();
  assert.deepEqual(calls, ["active"]);
  assert.deepEqual(results, ["active"]);
  queue.setEnabled(true);
  await settle();
  assert.deepEqual(calls, ["active"], "不能自动恢复旧页面的排队请求");
  assert.equal(queue.request("discarded"), true, "丢弃任务不能残留去重标记");
  await settle();
  assert.deepEqual(calls, ["active", "discarded"]);
}

console.log("翻译队列：三个并发上限、排队/在途去重、失败与空响应冷却重试、关闭清队列通过");
