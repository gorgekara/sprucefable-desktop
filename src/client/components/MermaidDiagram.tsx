import React, { useMemo, useState } from "react";
import { Check, Code2, Copy, GitBranch } from "lucide-react";

type Direction = "LR" | "RL" | "TD" | "BT";
type NodeShape = "rect" | "round" | "pill" | "diamond" | "db";

interface FlowNode {
  id: string;
  label: string;
  shape: NodeShape;
}

interface FlowEdge {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
}

interface ParsedFlowchart {
  direction: Direction;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

function cleanLabel(raw: string): string {
  return raw
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseNodeToken(rawToken: string): { id: string; label?: string; shape?: NodeShape } | null {
  const token = rawToken.trim().replace(/;$/, "").trim();
  if (!token) return null;

  // Match shapes in priority order (most specific delimiters first)
  const patterns: Array<{ rx: RegExp; shape: NodeShape }> = [
    { rx: /^([A-Za-z0-9_.-]+)\(\[([^\]]+)\]\)$/, shape: "pill" },
    { rx: /^([A-Za-z0-9_.-]+)\[\(([^)]+)\)\]$/, shape: "db" },
    { rx: /^([A-Za-z0-9_.-]+)\(\(([^)]+)\)\)$/, shape: "pill" },
    { rx: /^([A-Za-z0-9_.-]+)\[([^\]]+)\]$/, shape: "rect" },
    { rx: /^([A-Za-z0-9_.-]+)\(([^)]+)\)$/, shape: "round" },
    { rx: /^([A-Za-z0-9_.-]+)\{([^}]+)\}$/, shape: "diamond" },
  ];

  for (const { rx, shape } of patterns) {
    const m = token.match(rx);
    if (m) {
      return { id: m[1], label: cleanLabel(m[2]), shape };
    }
  }

  const bare = token.match(/^([A-Za-z0-9_.-]+)$/);
  if (bare) {
    return { id: bare[1] };
  }
  return null;
}

export function parseMermaidFlowchart(source: string): ParsedFlowchart | null {
  const lines = source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("%%"));

  if (lines.length < 2) return null;

  const headerMatch = lines[0].match(/^(?:flowchart|graph)\s+(LR|RL|TD|TB|BT)\b/i);
  if (!headerMatch) return null;

  const rawDir = headerMatch[1].toUpperCase();
  const direction: Direction = rawDir === "TB" ? "TD" : (rawDir as Direction);

  const nodeMap = new Map<string, FlowNode>();
  const edges: FlowEdge[] = [];

  const upsertNode = (parsed: { id: string; label?: string; shape?: NodeShape }) => {
    const existing = nodeMap.get(parsed.id);
    if (existing) {
      if (parsed.label) existing.label = parsed.label;
      if (parsed.shape) existing.shape = parsed.shape;
    } else {
      nodeMap.set(parsed.id, {
        id: parsed.id,
        label: parsed.label || parsed.id,
        shape: parsed.shape || "round",
      });
    }
  };

  // Edge separator matcher: -->, -.->, ==>, -->|label|, -- label -->, -. label .->
  const edgeTokenRx =
    /\s*(-->\s*\|([^|]+)\||-\.->\s*\|([^|]+)\||==>\s*\|([^|]+)\||--\s+([^->]+?)\s+-->|-\.\s+([^->]+?)\s+\.->|-->|-\.->|==>)\s*/g;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    // Skip Mermaid metadata/styling directives cleanly
    if (/^(?:subgraph\b|end\b|classDef\b|class\b|style\b|linkStyle\b|click\b|direction\b)/i.test(line)) {
      continue;
    }

    // Split chained edges like A[Start] --> B[Middle] -->|ok| C[Done]
    const parts: string[] = [];
    const connectors: Array<{ label?: string; dashed: boolean }> = [];
    let lastIdx = 0;
    let m: RegExpExecArray | null;
    edgeTokenRx.lastIndex = 0;
    while ((m = edgeTokenRx.exec(line)) !== null) {
      parts.push(line.slice(lastIdx, m.index));
      const fullConn = m[1];
      const label = cleanLabel(m[2] || m[3] || m[4] || m[5] || m[6] || "");
      connectors.push({
        label: label || undefined,
        dashed: fullConn.includes("."),
      });
      lastIdx = edgeTokenRx.lastIndex;
    }
    if (connectors.length > 0) {
      parts.push(line.slice(lastIdx));
      for (let p = 0; p < connectors.length; p++) {
        // Handle multi-source or multi-target with &
        const fromTokens = parts[p].split("&");
        const toTokens = parts[p + 1].split("&");
        for (const ft of fromTokens) {
          const fromNode = parseNodeToken(ft);
          if (!fromNode) continue;
          upsertNode(fromNode);
          for (const tt of toTokens) {
            const toNode = parseNodeToken(tt);
            if (!toNode) continue;
            upsertNode(toNode);
            edges.push({
              from: fromNode.id,
              to: toNode.id,
              label: connectors[p].label,
              dashed: connectors[p].dashed,
            });
          }
        }
      }
      continue;
    }

    // Standalone node declaration
    const standalone = parseNodeToken(line);
    if (standalone) {
      upsertNode(standalone);
    }
  }

  const nodes = Array.from(nodeMap.values());
  if (nodes.length < 2 || nodes.length > 26 || edges.length === 0) return null;

  return { direction, nodes, edges };
}

interface PositionedNode extends FlowNode {
  x: number;
  y: number;
  w: number;
  h: number;
  layer: number;
}

function layoutFlowchart(chart: ParsedFlowchart): {
  nodes: PositionedNode[];
  width: number;
  height: number;
} {
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const n of chart.nodes) {
    inDegree.set(n.id, 0);
    outgoing.set(n.id, []);
  }
  for (const e of chart.edges) {
    outgoing.get(e.from)?.push(e.to);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }

  // Assign topological layers via BFS with cycle protection
  const layerMap = new Map<string, number>();
  const queue: string[] = [];
  for (const n of chart.nodes) {
    if ((inDegree.get(n.id) ?? 0) === 0) {
      layerMap.set(n.id, 0);
      queue.push(n.id);
    }
  }
  if (queue.length === 0) {
    layerMap.set(chart.nodes[0].id, 0);
    queue.push(chart.nodes[0].id);
  }

  const maxLayer = chart.nodes.length;
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curLayer = layerMap.get(cur) ?? 0;
    for (const nxt of outgoing.get(cur) ?? []) {
      const existing = layerMap.get(nxt);
      const candidate = Math.min(maxLayer, curLayer + 1);
      if (existing === undefined || (candidate > existing && candidate <= maxLayer - 1)) {
        // Avoid infinite cycles by checking if nxt already reaches cur
        if (existing !== undefined && existing < curLayer) continue;
        layerMap.set(nxt, candidate);
        queue.push(nxt);
      }
    }
  }
  for (const n of chart.nodes) {
    if (!layerMap.has(n.id)) layerMap.set(n.id, 0);
  }

  const layers = new Map<number, FlowNode[]>();
  for (const n of chart.nodes) {
    const l = layerMap.get(n.id) ?? 0;
    const arr = layers.get(l) ?? [];
    arr.push(n);
    layers.set(l, arr);
  }

  const sortedLayerKeys = Array.from(layers.keys()).sort((a, b) => a - b);
  if (chart.direction === "RL" || chart.direction === "BT") {
    sortedLayerKeys.reverse();
  }

  const isHorizontal = chart.direction === "LR" || chart.direction === "RL";
  const padX = 24;
  const padY = 24;
  const gapMain = isHorizontal ? 68 : 54;
  const gapCross = isHorizontal ? 24 : 26;

  const measureNode = (n: FlowNode): { w: number; h: number } => {
    const chars = Math.min(34, Math.max(8, n.label.length));
    const w = Math.round(Math.min(220, Math.max(112, chars * 7.2 + 34)));
    const h = n.shape === "diamond" ? 50 : 40;
    return { w, h };
  };

  const positioned: PositionedNode[] = [];

  if (isHorizontal) {
    // Compute layer column widths and total heights
    const colWidths = sortedLayerKeys.map((k) =>
      Math.max(...(layers.get(k) ?? []).map((n) => measureNode(n).w))
    );
    const colHeights = sortedLayerKeys.map((k) => {
      const list = layers.get(k) ?? [];
      return list.reduce((sum, n) => sum + measureNode(n).h, 0) + Math.max(0, list.length - 1) * gapCross;
    });
    const maxColH = Math.max(60, ...colHeights);

    let cursorX = padX;
    sortedLayerKeys.forEach((k, idx) => {
      const list = layers.get(k) ?? [];
      const colW = colWidths[idx];
      let cursorY = padY + Math.round((maxColH - colHeights[idx]) / 2);
      for (const n of list) {
        const { w, h } = measureNode(n);
        positioned.push({
          ...n,
          x: cursorX + Math.round((colW - w) / 2),
          y: cursorY,
          w,
          h,
          layer: idx,
        });
        cursorY += h + gapCross;
      }
      cursorX += colW + gapMain;
    });

    return {
      nodes: positioned,
      width: Math.max(320, cursorX - gapMain + padX),
      height: Math.max(110, maxColH + padY * 2),
    };
  } else {
    const rowWidths = sortedLayerKeys.map((k) => {
      const list = layers.get(k) ?? [];
      return list.reduce((sum, n) => sum + measureNode(n).w, 0) + Math.max(0, list.length - 1) * gapCross;
    });
    const rowHeights = sortedLayerKeys.map((k) =>
      Math.max(...(layers.get(k) ?? []).map((n) => measureNode(n).h))
    );
    const maxRowW = Math.max(240, ...rowWidths);

    let cursorY = padY;
    sortedLayerKeys.forEach((k, idx) => {
      const list = layers.get(k) ?? [];
      const rowH = rowHeights[idx];
      let cursorX = padX + Math.round((maxRowW - rowWidths[idx]) / 2);
      for (const n of list) {
        const { w, h } = measureNode(n);
        positioned.push({
          ...n,
          x: cursorX,
          y: cursorY + Math.round((rowH - h) / 2),
          w,
          h,
          layer: idx,
        });
        cursorX += w + gapCross;
      }
      cursorY += rowH + gapMain;
    });

    return {
      nodes: positioned,
      width: Math.max(320, maxRowW + padX * 2),
      height: Math.max(140, cursorY - gapMain + padY),
    };
  }
}

export const MermaidDiagram: React.FC<{
  source: string;
  onCopy: (text: string) => Promise<boolean>;
}> = ({ source, onCopy }) => {
  const [viewMode, setViewMode] = useState<"diagram" | "code">("diagram");
  const [copied, setCopied] = useState(false);

  const parsed = useMemo(() => parseMermaidFlowchart(source), [source]);
  const layout = useMemo(() => (parsed ? layoutFlowchart(parsed) : null), [parsed]);

  if (!parsed || !layout) return null;

  const nodeById = new Map(layout.nodes.map((n) => [n.id, n]));
  const isHorizontal = parsed.direction === "LR" || parsed.direction === "RL";
  const markerId = `bldy-arrow-${parsed.nodes.length}-${parsed.edges.length}`;

  return (
    <div className="my-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--border)] bg-[var(--code-header)] text-[11px] text-[var(--ink-muted)]">
        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-secondary)]">
          <GitBranch className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
          <span>Visual Flow</span>
        </span>
        <div className="flex items-center gap-1.5">
          <div className="inline-flex items-center rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => setViewMode("diagram")}
              className={`px-2 py-0.5 rounded-[4px] cursor-pointer transition-colors ${
                viewMode === "diagram"
                  ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)] font-medium"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              Diagram
            </button>
            <button
              type="button"
              onClick={() => setViewMode("code")}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] cursor-pointer transition-colors ${
                viewMode === "code"
                  ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)] font-medium"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              <Code2 className="w-2.5 h-2.5" />
              <span>Source</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              void onCopy(source).then((ok) => {
                if (ok) {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }
              });
            }}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
          >
            {copied ? (
              <Check className="w-3 h-3 text-[var(--success)]" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      </div>

      {viewMode === "code" ? (
        <pre className="p-3.5 overflow-x-auto text-[12.5px] leading-relaxed font-mono text-[var(--ink)] bg-[var(--code-bg)] m-0">
          <code>{source}</code>
        </pre>
      ) : (
        <div className="p-3 overflow-x-auto bg-[var(--bg-canvas)]/55">
          <svg
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            role="img"
            aria-label="Flowchart diagram"
            className="block mx-auto max-w-full h-auto"
          >
            <defs>
              <marker
                id={markerId}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.2 L 8.8 5 L 0 8.8 z" fill="var(--ink-muted)" />
              </marker>
            </defs>

            {/* Edges */}
            {parsed.edges.map((edge, idx) => {
              const a = nodeById.get(edge.from);
              const b = nodeById.get(edge.to);
              if (!a || !b) return null;

              let x1: number;
              let y1: number;
              let x2: number;
              let y2: number;
              let pathD: string;

              if (isHorizontal) {
                const forward = a.x <= b.x;
                x1 = forward ? a.x + a.w : a.x;
                y1 = a.y + a.h / 2;
                x2 = forward ? b.x - 3 : b.x + b.w + 3;
                y2 = b.y + b.h / 2;
                const midX = (x1 + x2) / 2;
                pathD = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
              } else {
                const forward = a.y <= b.y;
                x1 = a.x + a.w / 2;
                y1 = forward ? a.y + a.h : a.y;
                x2 = b.x + b.w / 2;
                y2 = forward ? b.y - 3 : b.y + b.h + 3;
                const midY = (y1 + y2) / 2;
                pathD = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
              }

              const labelX = (x1 + x2) / 2;
              const labelY = (y1 + y2) / 2;

              return (
                <g key={idx}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke="var(--border-strong)"
                    strokeWidth={1.6}
                    strokeDasharray={edge.dashed ? "4 3" : undefined}
                    markerEnd={`url(#${markerId})`}
                  />
                  {edge.label && (
                    <g>
                      <rect
                        x={labelX - Math.min(80, edge.label.length * 3.4 + 10)}
                        y={labelY - 10}
                        width={Math.min(160, edge.label.length * 6.8 + 20)}
                        height={19}
                        rx={6}
                        fill="var(--bg-surface)"
                        stroke="var(--border)"
                        strokeWidth={1}
                      />
                      <text
                        x={labelX}
                        y={labelY + 3}
                        textAnchor="middle"
                        fontSize={10.5}
                        fill="var(--ink-secondary)"
                        fontFamily="var(--font-sans, system-ui, sans-serif)"
                      >
                        {edge.label.length > 22 ? `${edge.label.slice(0, 21)}...` : edge.label}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Nodes */}
            {layout.nodes.map((n, idx) => {
              const isStart = n.layer === 0;
              const isDiamond = n.shape === "diamond";
              const rx = n.shape === "pill" ? n.h / 2 : n.shape === "rect" ? 6 : 10;
              const fill = isStart ? "var(--accent-soft)" : "var(--bg-surface)";
              const stroke = isStart ? "var(--accent-ring)" : "var(--border-strong)";
              const textFill = isStart ? "var(--accent-ink)" : "var(--ink)";
              const displayLabel = n.label.length > 30 ? `${n.label.slice(0, 29)}...` : n.label;

              return (
                <g key={`${n.id}-${idx}`}>
                  {isDiamond ? (
                    <polygon
                      points={`${n.x + n.w / 2},${n.y} ${n.x + n.w},${n.y + n.h / 2} ${n.x + n.w / 2},${n.y + n.h} ${n.x},${n.y + n.h / 2}`}
                      fill="var(--warning-soft)"
                      stroke="var(--warning)"
                      strokeWidth={1.3}
                    />
                  ) : (
                    <rect
                      x={n.x}
                      y={n.y}
                      width={n.w}
                      height={n.h}
                      rx={rx}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={1.3}
                    />
                  )}
                  <text
                    x={n.x + n.w / 2}
                    y={n.y + n.h / 2 + 4}
                    textAnchor="middle"
                    fontSize={12}
                    fontWeight={isStart ? 600 : 500}
                    fill={isDiamond ? "var(--ink)" : textFill}
                    fontFamily="var(--font-sans, system-ui, sans-serif)"
                  >
                    {displayLabel}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
};
