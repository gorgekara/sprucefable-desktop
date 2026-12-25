import test from "node:test";
import assert from "node:assert/strict";
import { displayListText, listEdit } from "../src/client/lib/composerLists";

function press(value: string, key: string, caret = value.length) {
  const edit = listEdit(value, caret, key);
  return edit && value.slice(0, edit.start) + edit.text + value.slice(caret);
}

test("typing a marker indents just the current list line", () => {
  for (const marker of ["-", "*", "+", "•"]) {
    assert.equal(press("Tasks\n" + marker, " "), "Tasks\n  • ");
  }
  assert.equal(press("1.", " "), "  1. ");
  assert.equal(press("  4)", " "), "  4) ");
  assert.equal(press("Tasks\n-\nLater", " ", 7), "Tasks\n  • \nLater");
});

test("newline repeats bullets, increments numbers and exits empty items", () => {
  assert.equal(press("  • update the logo", "Enter"), "  • update the logo\n  • ");
  assert.equal(press("  9. review", "Enter"), "  9. review\n  10. ");
  assert.equal(press("  03) review", "Enter"), "  03) review\n  04) ");
  assert.equal(press("  • abcd", "Enter", 6), "  • ab\n  • cd");
  for (const key of ["Enter", "Backspace"]) {
    assert.equal(press("  • update\n  • ", key), "  • update\n");
    assert.equal(press("  1. ", key), "");
  }
});

test("ordinary typing, code and commands keep native editing", () => {
  for (const text of ["abc -", "1.5", "    -", "!echo\n-", "```md\n-", "~~~\n1.", "--", "  • two"]) {
    assert.equal(press(text, " "), null);
  }
  assert.equal(press("  • item", "Backspace"), null);
  assert.equal(press("  • item", "Enter", 4), null);
  assert.equal(press("```\ncode\n```\n-", " "), "```\ncode\n```\n  • ");
});

test("sent list items line up after trimming without double indentation", () => {
  assert.equal(displayListText("• first\n  • second"), "  • first\n  • second");
  assert.equal(displayListText("1. first\n2. second"), "  1. first\n  2. second");
});
