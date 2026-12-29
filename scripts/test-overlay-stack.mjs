import assert from "node:assert/strict";
import { createOverlayStack } from "../src/utils/overlayStack.ts";

const stack = createOverlayStack();
const calls = [];
const disposeA = stack.push({ id: "a", onEscape: () => { calls.push("a"); return true; } });
const disposeB = stack.push({ id: "b", onEscape: () => { calls.push("b"); return false; } });
const disposeC = stack.push({ id: "c", onEscape: () => { calls.push("c"); return true; } });

// 最上层先处理；返回 true 后不再向下传递。
assert.equal(stack.escape(), true);
assert.deepEqual(calls, ["c"]);

// 最上层返回 false 时继续交给下一层。
disposeC();
calls.length = 0;
assert.equal(stack.escape(), true);
assert.deepEqual(calls, ["b", "a"]);

// 未激活的浮层不参与 Esc 与焦点圈定。
const elementA = { id: "el-a" };
const elementB = { id: "el-b" };
let activeB = false;
let activeHandles = true;
const disposeInactive = stack.push({
  id: "inactive",
  isActive: () => activeB,
  onEscape: () => { calls.push("inactive"); return true; },
  getElement: () => elementB,
});
const disposeActive = stack.push({
  id: "active",
  onEscape: () => { calls.push("active"); return activeHandles; },
  getElement: () => elementA,
});
calls.length = 0;
assert.equal(stack.escape(), true);
assert.deepEqual(calls, ["active"]);
assert.equal(stack.topElement(), elementA);

// 上层未消费时落到下层；未激活的浮层即使注册更晚也不会截获。
activeHandles = false;
calls.length = 0;
assert.equal(stack.escape(), true);
assert.deepEqual(calls, ["active", "b", "a"]);
assert.equal(stack.top()?.id, "active");
assert.equal(stack.topElement(), elementA);

// 激活后成为最上层：先于更早注册但已激活的层收到 Esc。
activeB = true;
activeHandles = true;
calls.length = 0;
assert.equal(stack.escape(), true);
assert.deepEqual(calls, ["active"]);
activeHandles = false;
calls.length = 0;
assert.equal(stack.escape(), true);
assert.deepEqual(calls, ["active", "inactive"]);
assert.equal(stack.top()?.id, "active");
assert.equal(stack.topElement(), elementA);
activeB = false;
activeHandles = true;

// 注销后不再收到 Esc，重复注销安全。
disposeInactive();
disposeInactive();
calls.length = 0;
assert.equal(stack.escape(), true);
assert.deepEqual(calls, ["active"]);
disposeActive();
disposeB();
disposeA();
assert.equal(stack.escape(), false);
assert.equal(stack.size(), 0);
assert.equal(stack.topElement(), null);

// 没有任何浮层能处理时返回 false，不抛错。
const stackEmpty = createOverlayStack();
assert.equal(stackEmpty.escape(), false);
assert.equal(stackEmpty.top(), undefined);
stackEmpty.push({ id: "no-handler" });
assert.equal(stackEmpty.escape(), false);
console.log("弹层栈 Esc 分发、激活判定、元素定位与注销回归通过");
