import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { parseHTML } from "linkedom";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { quotaWarning, UsageGuardrail, UsageGuardrailSetting } from "../src/client/components/UsageGuardrail";
import type { ProviderStatus } from "../src/shared/types";

function provider(id: string, ...values: number[]) {
  return {
    providerId: id, providerName: id, installed: true, authenticated: true,
    models: [{value:"first", name:"First"}, {value:"preferred", name:"Preferred"}],
    defaultModel: "preferred", defaultThoughtLevel: "medium",
    quotaGroups: [{ name:"Chat", buckets: values.map((remainingFraction, i) => ({
      id: String(i), remainingFraction, window:"5h", resetTime:null,
    })) }],
  } as ProviderStatus;
}

test("warnings use the tightest live limit including the exact threshold", () => {
  const p = provider("a", .9, 1 - .8);
  assert.equal(quotaWarning([p], "a", 20)?.low.percent, 20);
  assert.equal(quotaWarning([p], "a", 15), null);
  assert.equal(quotaWarning([p], "a", 0), null);
  p.quotaGroups[0].buckets[1].resetTime = "2001-01-01T00:00:00Z";
  assert.equal(quotaWarning([p], "a", 20), null);
  assert.equal(quotaWarning([provider("a", NaN)], "a", 20), null);
});

test("only usable alternatives qualify and known capacity ranks first", () => {
  const list = [provider("a", 0), provider("low", .99, .1),
    {...provider("missing", 1), installed:false}, {...provider("signedOut", 1), authenticated:false},
    {...provider("empty", 1), models:[]}];
  assert.equal(quotaWarning(list,"a",20)?.target, undefined);
  list.push(provider("unknown"));
  assert.equal(quotaWarning(list,"a",20)?.target.provider.providerId, "unknown");
  list.push(provider("best", .8), provider("other", .4));
  assert.equal(quotaWarning(list,"a",20)?.target.provider.providerId, "best");
});

test("composer waits for consent and an idle thread, honors dismissal, recovery and settings", t => {
  const {window} = parseHTML("<html><body><main></main></body></html>");
  const {document} = window;
  Object.assign(globalThis, {window, document});
  const storage = new Map();
  window.localStorage = {getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
  const main = document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    for (const k of ["window","document","localStorage"]) Reflect.deleteProperty(globalThis,k);
  });
  const update = t.mock.fn();
  const render = (pct: number, running = false) => flushSync(() => root.render(<>
    <UsageGuardrailSetting />
    <UsageGuardrail currentId="a" providers={[provider("a",pct),provider("b",.8)]}
      running={running} update={update} />
  </>));
  render(.2, true);
  assert.ok(main.querySelector("button")!.disabled);
  render(.2);
  assert.equal(update.mock.callCount(),0);
  flushSync(() => main.querySelector("button")!.click());
  assert.deepEqual(update.mock.calls[0].arguments[0], {providerId:"b",model:"preferred",thoughtLevel:"medium"});
  flushSync(() => main.querySelector<HTMLButtonElement>("[aria-label^=Dismiss]")!.click());
  render(.1);
  assert.equal(main.querySelector("[role=status]"),null);
  render(.9);
  render(.1);
  assert.ok(main.querySelector("[role=status]"));
  const select = main.querySelector("select")!;
  Object.defineProperty(select, "value", {value:"0",configurable:true});
  flushSync(() => select.dispatchEvent(new window.Event("change",{bubbles:true})));
  assert.equal(main.querySelector("[role=status]"),null);
  assert.equal([...storage.values()][0],"0");
});
