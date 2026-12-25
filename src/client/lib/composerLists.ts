const marker = /^( *)([-*+•]|(\d{1,9})[.)])(?= |$)/;
const indent = "  ";

export function listEdit(value: string, caret: number, key: string) {
  const start = value.lastIndexOf("\n", caret - 1) + 1;
  const end = value.indexOf("\n", caret);
  const line = value.slice(start, end < 0 ? value.length : end);
  const before = value.slice(start, caret);
  const match = marker.exec(before);
  if (!match || match[1].length >= 4) return null;

  const [prefix, spaces, token, number] = match;
  if (key === " " && (line !== before || before !== prefix)) return null;
  if (key === "Backspace" && line !== prefix + " ") return null;
  // Leave code and quick shell commands to the native editor.
  if (value.trimStart().startsWith("!") || (value.slice(0, start).match(/^ {0,3}(?:```|~~~)/gm)?.length ?? 0) % 2) return null;
  if (key === " ") {
    return { start, text: (spaces || indent) + (number ? token : "•") + " " };
  }
  if (!before.startsWith(prefix + " ")) return null;
  if (!line.slice(prefix.length).trim()) {
    if (caret !== start + line.length) return null;
    return { start, text: "" };
  }
  if (key !== "Enter" || !before.slice(prefix.length).trim()) return null;
  const next = number ? String(Number(number) + 1).padStart(number.length, "0") + token.slice(-1) : token;
  return { start: caret, text: "\n" + spaces + next + " " };
}

// Sending trims the first line. Keep marker alignment consistent in plain-text bubbles.
export function displayListText(value: string) {
  if (value.includes("```") || value.includes("~~~") || value.startsWith("!")) return value;
  return value.replace(/^(?=(?:•|\d{1,9}[.)]) )/gm, indent);
}
