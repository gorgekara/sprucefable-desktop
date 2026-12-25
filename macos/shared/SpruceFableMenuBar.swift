import AppKit
import QuartzCore
import SwiftUI

// MARK: - API Models

struct MenuBarSummaryResponse: Decodable {
  let generatedAt: String
  let serverPort: Int
  let standalone: Bool
  let activeProviderId: String
  let activeProjectsCount: Int
  let unreadCount: Int
  let providers: [MenuBarProviderStatus]
  let usage: MenuBarUsageSummary
  let runningThreads: [MenuBarThreadItem]
  let pinnedThreads: [MenuBarThreadItem]
  let recentThreads: [MenuBarThreadItem]
  let runningAutomations: [MenuBarAutomationRun]
  let scheduledAutomationsCount: Int
}

struct MenuBarProviderStatus: Decodable, Identifiable {
  let providerId: String
  let providerName: String
  let installed: Bool
  let authenticated: Bool
  let accountEmail: String?
  let planName: String?
  let quotaGroups: [MenuBarQuotaGroup]

  var id: String { providerId }
}

struct MenuBarQuotaGroup: Decodable, Identifiable {
  let name: String
  let buckets: [MenuBarQuotaBucket]

  var id: String { name }
}

struct MenuBarQuotaBucket: Decodable, Identifiable {
  let id: String
  let name: String
  let window: String
  let remainingFraction: Double
  let resetTime: String?
}

struct MenuBarUsageSummary: Decodable {
  let today: MenuBarUsageToday
  let week: MenuBarUsageWeek
}

struct MenuBarUsageToday: Decodable {
  let totalTokens: Int
  let cachedReadTokens: Int
  let cacheHitRatePct: Double
  let estimatedApiValueUsd: Double
  let estimatedCacheSavingsUsd: Double
  let assistantTurns: Int
  let totalToolCalls: Int
  let currentStreakDays: Int
}

struct MenuBarUsageWeek: Decodable {
  let totalTokens: Int
  let cachedReadTokens: Int
  let cacheHitRatePct: Double
  let estimatedApiValueUsd: Double
  let estimatedCacheSavingsUsd: Double
  let assistantTurns: Int
  let dailyPoints: [MenuBarDailyPoint]
}

struct MenuBarDailyPoint: Decodable, Identifiable {
  let label: String
  let totalTokens: Int
  let turns: Int

  var id: String { label }
}

struct MenuBarThreadItem: Decodable, Identifiable {
  let id: String
  let projectId: String
  let projectName: String
  let title: String
  let providerId: String
  let model: String?
  let isRunning: Bool
  let hasUnread: Bool
  let pinned: Bool
  let updatedAt: String
}

struct MenuBarAutomationRun: Decodable, Identifiable {
  let runId: String
  let taskId: String
  let taskName: String
  let projectId: String
  let projectName: String
  let threadId: String?
  let status: String
  let startedAt: String

  var id: String { runId }
}

struct MenuBarQuotaRowItem: Identifiable {
  let id: String
  let label: String
  let windowTag: String
  let fraction: Double
  let resetLabel: String?
}

// MARK: - Formatting Helpers

private enum MenuBarFormatter {
  private static let isoWithFrac: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
  }()

  private static let isoBasic: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    return f
  }()

  static func parseDate(_ raw: String?) -> Date? {
    guard let raw, !raw.isEmpty else { return nil }
    return isoWithFrac.date(from: raw) ?? isoBasic.date(from: raw)
  }

  static func compactTokens(_ count: Int) -> String {
    let n = Double(max(0, count))
    if n >= 1_000_000_000 {
      return String(format: "%.1fB", n / 1_000_000_000)
    }
    if n >= 1_000_000 {
      return String(format: n >= 10_000_000 ? "%.0fM" : "%.1fM", n / 1_000_000)
    }
    if n >= 1_000 {
      return String(format: n >= 100_000 ? "%.0fK" : "%.1fK", n / 1_000)
    }
    return "\(Int(n))"
  }

  static func compactUsd(_ amount: Double) -> String {
    if amount <= 0 { return "$0.00" }
    if amount < 0.01 { return "<$0.01" }
    if amount >= 100 { return String(format: "$%.0f", amount) }
    return String(format: "$%.2f", amount)
  }

  static func relativePast(_ raw: String?) -> String {
    guard let date = parseDate(raw) else { return "" }
    let delta = max(0, Int(Date().timeIntervalSince(date)))
    if delta < 45 { return "now" }
    if delta < 3600 { return "\(delta / 60)m" }
    if delta < 86400 { return "\(delta / 3600)h" }
    return "\(delta / 86400)d"
  }

  static func relativeReset(_ raw: String?) -> String? {
    guard let date = parseDate(raw) else { return nil }
    let delta = Int(date.timeIntervalSinceNow)
    if delta <= 0 { return "soon" }
    if delta < 3600 {
      return "\(max(1, delta / 60))m"
    }
    if delta < 86400 {
      let h = delta / 3600
      let m = (delta % 3600) / 60
      return m >= 5 ? "\(h)h \(m)m" : "\(h)h"
    }
    let d = delta / 86400
    let h = (delta % 86400) / 3600
    return h >= 2 ? "\(d)d \(h)h" : "\(d)d"
  }

  static func shortGroupName(_ groupName: String, providerName: String) -> String {
    let lower = groupName.lowercased()
    if lower.contains("gemini") { return "Gemini" }
    if lower.contains("claude") { return "Claude / GPT" }
    if lower.contains("codex") || lower.contains("chatgpt") { return "Codex" }
    if !groupName.isEmpty { return groupName }
    return providerName
  }

  static func shortWindow(_ window: String, bucketName: String) -> String {
    let lower = window.lowercased()
    if lower == "weekly" || lower == "7d" { return "7d" }
    if lower == "5h" || lower == "5hr" { return "5h" }
    if lower == "daily" || lower == "24h" || lower == "1d" { return "24h" }
    if !window.isEmpty { return window }
    return bucketName.lowercased().contains("week") ? "7d" : "5h"
  }

  static func shortModel(_ raw: String?) -> String? {
    guard let raw, !raw.isEmpty else { return nil }
    if raw.count <= 20 { return raw }
    return String(raw.prefix(19)) + "…"
  }
}

// MARK: - Bespoke S-Spire Vector Icon (Matches SpruceFable Brand Geometry)

enum SpruceFableVectorMark {
  static func makeSpirePath(in rect: CGRect) -> CGPath {
    let scale = min(rect.width, rect.height) / 32.0
    let dx = rect.minX + (rect.width - 32.0 * scale) * 0.5
    let dy = rect.minY + (rect.height - 32.0 * scale) * 0.5
    let t = CGAffineTransform(translationX: dx + 32.0 * scale, y: dy).scaledBy(x: -scale, y: scale)

    let spire = CGMutablePath()
    spire.move(to: CGPoint(x: 8.600, y: 12.300))
    spire.addLine(to: CGPoint(x: 16.000, y: 4.900))
    spire.addLine(to: CGPoint(x: 23.259, y: 12.159))
    spire.addArc(
      center: CGPoint(x: 21.668, y: 13.750),
      radius: 2.250,
      startAngle: -45.0 * .pi / 180.0,
      endAngle: 90.0 * .pi / 180.0,
      clockwise: false
    )
    spire.addLine(to: CGPoint(x: 10.332, y: 16.000))
    spire.addArc(
      center: CGPoint(x: 10.332, y: 18.250),
      radius: 2.250,
      startAngle: -90.0 * .pi / 180.0,
      endAngle: 135.0 * .pi / 180.0,
      clockwise: true
    )
    spire.addLine(to: CGPoint(x: 16.000, y: 27.100))
    spire.addLine(to: CGPoint(x: 23.400, y: 19.700))

    let out = CGMutablePath()
    out.addPath(spire, transform: t)
    return out
  }

  static func makeChevronsPath(in rect: CGRect) -> CGPath {
    let scale = min(rect.width, rect.height) / 32.0
    let dx = rect.minX + (rect.width - 32.0 * scale) * 0.5
    let dy = rect.minY + (rect.height - 32.0 * scale) * 0.5
    let t = CGAffineTransform(translationX: dx, y: dy).scaledBy(x: scale, y: scale)

    let combined = CGMutablePath()

    // Upper inner evergreen crown chevron
    let upper = CGMutablePath()
    upper.move(to: CGPoint(x: 12.350, y: 12.550))
    upper.addLine(to: CGPoint(x: 16.000, y: 8.900))
    upper.addLine(to: CGPoint(x: 19.650, y: 12.550))
    combined.addPath(upper, transform: t)

    // Lower inner open-folio chevron
    let lower = CGMutablePath()
    lower.move(to: CGPoint(x: 12.350, y: 19.450))
    lower.addLine(to: CGPoint(x: 16.000, y: 23.100))
    lower.addLine(to: CGPoint(x: 19.650, y: 19.450))
    combined.addPath(lower, transform: t)

    return combined
  }

  static func makeCGPath(in rect: CGRect) -> CGPath {
    let combined = CGMutablePath()
    combined.addPath(makeSpirePath(in: rect))
    combined.addPath(makeChevronsPath(in: rect))
    return combined
  }

  static func makeStatusBarTemplateImage(pointSize: CGFloat = 19.0) -> NSImage {
    let size = NSSize(width: pointSize, height: pointSize)
    let image = NSImage(size: size, flipped: true) { bounds in
      guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
      let drawRect = bounds.insetBy(dx: 0.2, dy: 0.2)
      let scale = drawRect.width / 32.0

      ctx.saveGState()
      ctx.setAllowsAntialiasing(true)
      ctx.setShouldAntialias(true)
      ctx.setStrokeColor(NSColor.black.cgColor)
      ctx.setLineCap(.round)
      ctx.setLineJoin(.round)

      // Outer S-Spire ribbon slightly bolder for crisp menu bar legibility
      ctx.addPath(makeSpirePath(in: drawRect))
      ctx.setLineWidth(1.95 * scale)
      ctx.strokePath()

      // Inner chevrons slightly finer so negative space stays clean at 18-19pt
      ctx.addPath(makeChevronsPath(in: drawRect))
      ctx.setLineWidth(1.50 * scale)
      ctx.strokePath()

      ctx.restoreGState()
      return true
    }
    image.isTemplate = true
    return image
  }
}

private struct SpruceFableSpireShape: Shape {
  func path(in rect: CGRect) -> Path {
    Path(SpruceFableVectorMark.makeSpirePath(in: rect))
  }
}

private struct SpruceFableChevronsShape: Shape {
  func path(in rect: CGRect) -> Path {
    Path(SpruceFableVectorMark.makeChevronsPath(in: rect))
  }
}

// MARK: - Observable State Store

@MainActor
final class MenuBarStore: ObservableObject {
  @Published var summary: MenuBarSummaryResponse?
  @Published var isLoading = false
  @Published var lastError: String?
  @Published var usageRange: UsageRange = .today
  @Published var threadTab: ThreadTab = .pinned
  @Published var unpinningThreadId: String?

  enum UsageRange: String, CaseIterable {
    case today = "24h"
    case week = "7d"
  }

  enum ThreadTab: String, CaseIterable {
    case pinned = "Pinned"
    case recent = "Recent"
  }

  private var hasAutoSelectedTab = false
  private var currentFetchTask: Task<Void, Never>?

  var serverURLProvider: (() -> URL)?
  var onStatusMetricsChanged: ((Int, Int, String) -> Void)?

  func refresh(force: Bool = false) {
    guard let baseURL = serverURLProvider?() else { return }
    currentFetchTask?.cancel()
    isLoading = true

    let tzMinutes = -TimeZone.current.secondsFromGMT() / 60
    var comps = URLComponents(url: baseURL.appendingPathComponent("api/menubar/summary"), resolvingAgainstBaseURL: false)
    var items = [URLQueryItem(name: "tzOffsetMin", value: String(tzMinutes))]
    if force {
      items.append(URLQueryItem(name: "refresh", value: "1"))
    }
    comps?.queryItems = items
    guard let url = comps?.url else {
      isLoading = false
      return
    }

    currentFetchTask = Task { [weak self] in
      var req = URLRequest(url: url)
      req.cachePolicy = .reloadIgnoringLocalCacheData
      req.timeoutInterval = force ? 6.0 : 3.5

      do {
        let (data, response) = try await URLSession.shared.data(for: req)
        guard !Task.isCancelled else { return }
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
          await MainActor.run {
            self?.isLoading = false
            self?.lastError = "Waiting for local engine..."
          }
          return
        }
        let decoded = try JSONDecoder().decode(MenuBarSummaryResponse.self, from: data)
        await MainActor.run {
          guard let self else { return }
          self.summary = decoded
          self.lastError = nil
          self.isLoading = false

          if !self.hasAutoSelectedTab {
            self.hasAutoSelectedTab = true
            self.threadTab = decoded.pinnedThreads.isEmpty ? .recent : .pinned
          } else if self.threadTab == .pinned && decoded.pinnedThreads.isEmpty && !decoded.recentThreads.isEmpty {
            // Keep Pinned selectable when user explicitly clicks it, only switch on first load
          }

          let activeCount = decoded.runningThreads.count + decoded.runningAutomations.count
          let tooltip = Self.buildTooltip(decoded)
          self.onStatusMetricsChanged?(activeCount, decoded.unreadCount, tooltip)
        }
      } catch {
        guard !Task.isCancelled else { return }
        await MainActor.run {
          self?.isLoading = false
          if self?.summary == nil {
            self?.lastError = "Starting SpruceFable engine..."
          }
        }
      }
    }
  }

  func unpinThread(_ thread: MenuBarThreadItem) {
    guard let baseURL = serverURLProvider?() else { return }
    unpinningThreadId = thread.id
    let url = baseURL.appendingPathComponent("api/threads/\(thread.id)")
    Task { [weak self] in
      var req = URLRequest(url: url)
      req.httpMethod = "PATCH"
      req.setValue("application/json", forHTTPHeaderField: "Content-Type")
      req.httpBody = try? JSONSerialization.data(withJSONObject: ["pinned": false])
      _ = try? await URLSession.shared.data(for: req)
      await MainActor.run {
        self?.unpinningThreadId = nil
        self?.refresh(force: false)
      }
    }
  }

  var quotaRows: [MenuBarQuotaRowItem] {
    guard let summary else { return [] }
    var rows: [MenuBarQuotaRowItem] = []
    for provider in summary.providers where provider.authenticated && !provider.quotaGroups.isEmpty {
      for group in provider.quotaGroups {
        let shortGroup = MenuBarFormatter.shortGroupName(group.name, providerName: provider.providerName)
        // Sort 5h before 7d/weekly so imminent limits appear first
        let sortedBuckets = group.buckets.sorted { a, b in
          let rankA = a.window.lowercased().contains("5h") ? 0 : 1
          let rankB = b.window.lowercased().contains("5h") ? 0 : 1
          return rankA < rankB
        }
        for bucket in sortedBuckets {
          let wTag = MenuBarFormatter.shortWindow(bucket.window, bucketName: bucket.name)
          rows.append(
            MenuBarQuotaRowItem(
              id: "\(provider.providerId):\(group.name):\(bucket.id)",
              label: shortGroup,
              windowTag: wTag,
              fraction: bucket.remainingFraction,
              resetLabel: MenuBarFormatter.relativeReset(bucket.resetTime)
            )
          )
        }
      }
    }
    // Keep the top 5 most informative quota bars so the popover stays crisp and balanced
    return Array(rows.prefix(5))
  }

  private static func buildTooltip(_ s: MenuBarSummaryResponse) -> String {
    var parts = ["SpruceFable"]
    let running = s.runningThreads.count + s.runningAutomations.count
    if running > 0 {
      parts.append("\(running) active")
    } else if s.unreadCount > 0 {
      parts.append("\(s.unreadCount) unread")
    } else {
      parts.append("Ready")
    }
    if s.usage.today.totalTokens > 0 {
      parts.append("\(MenuBarFormatter.compactTokens(s.usage.today.totalTokens)) today")
    }
    return parts.joined(separator: " · ")
  }
}

// MARK: - Native Frosted Glass Background

private struct VisualEffectBackdrop: NSViewRepresentable {
  let material: NSVisualEffectView.Material
  let blendingMode: NSVisualEffectView.BlendingMode

  func makeNSView(context: Context) -> NSVisualEffectView {
    let view = NSVisualEffectView()
    view.material = material
    view.blendingMode = blendingMode
    view.state = .active
    view.isEmphasized = true
    return view
  }

  func updateNSView(_ nsView: NSVisualEffectView, context: Context) {
    nsView.material = material
    nsView.blendingMode = blendingMode
  }
}

// MARK: - Popover Actions Delegate

struct MenuBarActions {
  let openMainWindow: () -> Void
  let newThread: () -> Void
  let openThread: (_ projectId: String, _ threadId: String) -> Void
  let openAnalytics: () -> Void
  let openAutomations: () -> Void
  let openCommandPalette: () -> Void
  let openSettings: () -> Void
  let quitApp: () -> Void
}

// MARK: - Custom SwiftUI Dropdown View

struct SpruceFableMenuBarView: View {
  @Environment(\.colorScheme) private var colorScheme
  @ObservedObject var store: MenuBarStore
  let actions: MenuBarActions

  @State private var pulseActive = false
  @State private var hoveredRowId: String?
  @State private var hoveredButtonId: String?

  private var emeraldInk: Color {
    colorScheme == .dark
      ? Color(red: 0.20, green: 0.84, blue: 0.48)
      : Color(red: 0.05, green: 0.56, blue: 0.28)
  }

  private var emeraldFill: Color {
    colorScheme == .dark
      ? Color(red: 0.14, green: 0.78, blue: 0.42)
      : Color(red: 0.06, green: 0.62, blue: 0.32)
  }

  private var blueInk: Color {
    colorScheme == .dark
      ? Color(red: 0.38, green: 0.64, blue: 1.00)
      : Color(red: 0.12, green: 0.42, blue: 0.86)
  }

  private var amberInk: Color {
    colorScheme == .dark
      ? Color(red: 0.96, green: 0.68, blue: 0.20)
      : Color(red: 0.76, green: 0.45, blue: 0.04)
  }

  private var coralInk: Color {
    colorScheme == .dark
      ? Color(red: 0.96, green: 0.36, blue: 0.36)
      : Color(red: 0.80, green: 0.16, blue: 0.16)
  }

  var body: some View {
    ZStack {
      VisualEffectBackdrop(material: .popover, blendingMode: .behindWindow)

      VStack(spacing: 0) {
        headerSection
        hairline

        if let summary = store.summary {
          ScrollView(.vertical, showsIndicators: false) {
            VStack(spacing: 12) {
              usageAndQuotaSection(summary)

              if !summary.runningThreads.isEmpty || !summary.runningAutomations.isEmpty {
                activeNowSection(summary)
              }

              threadsSection(summary)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
          }
          .frame(maxHeight: 452)
        } else {
          loadingPlaceholder
        }

        hairline
        footerSection
      }
    }
    .frame(width: 364)
    .frame(maxHeight: .infinity)
    .onAppear {
      withAnimation(.easeInOut(duration: 1.25).repeatForever(autoreverses: true)) {
        pulseActive = true
      }
    }
  }

  // MARK: Header

  private var headerSection: some View {
    HStack(spacing: 8) {
      HStack(spacing: 7) {
        ZStack {
          RoundedRectangle(cornerRadius: 6, style: .continuous)
            .fill(Color.primary.opacity(0.08))
            .frame(width: 24, height: 24)
          ZStack {
            SpruceFableSpireShape()
              .stroke(
                Color.primary,
                style: StrokeStyle(lineWidth: 1.15, lineCap: .round, lineJoin: .round)
              )
            SpruceFableChevronsShape()
              .stroke(
                Color.primary.opacity(0.88),
                style: StrokeStyle(lineWidth: 0.92, lineCap: .round, lineJoin: .round)
              )
          }
          .frame(width: 17, height: 17)
        }

        Text("SpruceFable")
          .font(.system(size: 13.5, weight: .semibold))
          .foregroundColor(.primary)

        statusBadge
      }

      Spacer(minLength: 4)

      HStack(spacing: 3) {
        iconButton(
          id: "refresh",
          systemName: "arrow.clockwise",
          help: "Refresh quotas and usage",
          spinning: store.isLoading
        ) {
          performLightHaptic()
          store.refresh(force: true)
        }

        iconButton(
          id: "new-thread",
          systemName: "square.and.pencil",
          help: "New Thread (⌘N)"
        ) {
          performLightHaptic()
          actions.newThread()
        }

        iconButton(
          id: "open-window",
          systemName: "arrow.up.forward.app",
          help: "Show SpruceFable"
        ) {
          performLightHaptic()
          actions.openMainWindow()
        }
      }
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 11)
  }

  @ViewBuilder
  private var statusBadge: some View {
    if let s = store.summary {
      let runningCount = s.runningThreads.count + s.runningAutomations.count
      if runningCount > 0 {
        HStack(spacing: 4) {
          Circle()
            .fill(emeraldFill)
            .frame(width: 6, height: 6)
            .opacity(pulseActive ? 1.0 : 0.35)
          Text("\(runningCount) active")
            .font(.system(size: 10.5, weight: .semibold))
            .foregroundColor(emeraldInk)
        }
        .padding(.horizontal, 7)
        .padding(.vertical, 2.5)
        .background(
          Capsule().fill(emeraldFill.opacity(colorScheme == .dark ? 0.15 : 0.13))
        )
      } else if s.unreadCount > 0 {
        HStack(spacing: 4) {
          Circle()
            .fill(blueInk)
            .frame(width: 6, height: 6)
          Text("\(s.unreadCount) unread")
            .font(.system(size: 10.5, weight: .semibold))
            .foregroundColor(blueInk)
        }
        .padding(.horizontal, 7)
        .padding(.vertical, 2.5)
        .background(
          Capsule().fill(blueInk.opacity(0.14))
        )
      } else {
        Text("Ready")
          .font(.system(size: 10.5, weight: .medium))
          .foregroundColor(.secondary)
          .padding(.horizontal, 7)
          .padding(.vertical, 2.5)
          .background(Capsule().fill(Color.primary.opacity(0.06)))
      }
    }
  }

  // MARK: Usage & Quota

  private func usageAndQuotaSection(_ summary: MenuBarSummaryResponse) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 6) {
        Text("USAGE & QUOTA")
          .font(.system(size: 10, weight: .semibold))
          .tracking(0.6)
          .foregroundColor(.secondary)

        Spacer()

        // Compact 24h / 7d segmented pill
        HStack(spacing: 1) {
          ForEach(MenuBarStore.UsageRange.allCases, id: \.self) { range in
            let selected = store.usageRange == range
            Button {
              performLightHaptic()
              withAnimation(.easeOut(duration: 0.16)) {
                store.usageRange = range
              }
            } label: {
              Text(range.rawValue)
                .font(.system(size: 10, weight: selected ? .semibold : .medium))
                .foregroundColor(selected ? .primary : .secondary)
                .padding(.horizontal, 7)
                .padding(.vertical, 2.5)
                .background(
                  Capsule().fill(selected ? Color.primary.opacity(0.12) : Color.clear)
                )
            }
            .buttonStyle(.plain)
          }
        }
        .padding(2)
        .background(Capsule().fill(Color.primary.opacity(0.05)))

        Button {
          performLightHaptic()
          actions.openAnalytics()
        } label: {
          HStack(spacing: 2) {
            Text("Analytics")
              .font(.system(size: 10.5, weight: .medium))
            Image(systemName: "arrow.up.right")
              .font(.system(size: 9, weight: .semibold))
          }
          .foregroundColor(hoveredButtonId == "analytics-link" ? .primary : .secondary)
        }
        .buttonStyle(.plain)
        .onHover { hoveredButtonId = $0 ? "analytics-link" : (hoveredButtonId == "analytics-link" ? nil : hoveredButtonId) }
      }

      // Unified subtle frosted card for metrics + sparkline + live quota bars
      VStack(spacing: 10) {
        usageMetricStrip(summary.usage)

        let rows = store.quotaRows
        if !rows.isEmpty {
          Rectangle()
            .fill(Color.primary.opacity(0.07))
            .frame(height: 0.5)

          VStack(spacing: 7) {
            ForEach(rows) { row in
              quotaBarRow(row)
            }
          }
        }
      }
      .padding(11)
      .background(
        RoundedRectangle(cornerRadius: 10, style: .continuous)
          .fill(Color.primary.opacity(0.045))
          .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
              .strokeBorder(Color.primary.opacity(0.08), lineWidth: 0.5)
          )
      )
    }
  }

  private func usageMetricStrip(_ usage: MenuBarUsageSummary) -> some View {
    let tokens = store.usageRange == .today ? usage.today.totalTokens : usage.week.totalTokens
    let cachePct = store.usageRange == .today ? usage.today.cacheHitRatePct : usage.week.cacheHitRatePct
    let valueUsd = store.usageRange == .today ? usage.today.estimatedApiValueUsd : usage.week.estimatedApiValueUsd
    let savedUsd = store.usageRange == .today ? usage.today.estimatedCacheSavingsUsd : usage.week.estimatedCacheSavingsUsd
    let turns = store.usageRange == .today ? usage.today.assistantTurns : usage.week.assistantTurns

    return HStack(alignment: .center, spacing: 10) {
      VStack(alignment: .leading, spacing: 2) {
        Text(MenuBarFormatter.compactTokens(tokens))
          .font(.system(size: 16, weight: .semibold))
          .monospacedDigit()
          .foregroundColor(.primary)
        Text(cachePct > 0 ? "\(Int(round(cachePct)))% cached" : "tokens")
          .font(.system(size: 10, weight: .medium))
          .foregroundColor(.secondary)
      }
      .frame(maxWidth: .infinity, alignment: .leading)

      VStack(alignment: .leading, spacing: 2) {
        Text(MenuBarFormatter.compactUsd(valueUsd))
          .font(.system(size: 16, weight: .semibold))
          .monospacedDigit()
          .foregroundColor(.primary)
        Text(savedUsd >= 0.01 ? "+\(MenuBarFormatter.compactUsd(savedUsd)) saved" : "\(turns) turns")
          .font(.system(size: 10, weight: .semibold))
          .foregroundColor(savedUsd >= 0.01 ? emeraldInk : .secondary)
      }
      .frame(maxWidth: .infinity, alignment: .leading)

      // 7-day token activity mini sparkline
      VStack(alignment: .trailing, spacing: 3) {
        miniSparkline(points: usage.week.dailyPoints)
          .frame(width: 68, height: 22)
        Text("\(turns) \(turns == 1 ? "turn" : "turns")")
          .font(.system(size: 10, weight: .medium))
          .monospacedDigit()
          .foregroundColor(.secondary)
      }
    }
  }

  private func miniSparkline(points: [MenuBarDailyPoint]) -> some View {
    let maxVal = max(1, points.map(\.totalTokens).max() ?? 1)
    return HStack(alignment: .bottom, spacing: 3.5) {
      ForEach(Array(points.enumerated()), id: \.offset) { idx, pt in
        let isLatest = idx == points.count - 1
        let ratio = pt.totalTokens > 0 ? max(0.18, CGFloat(pt.totalTokens) / CGFloat(maxVal)) : 0.10
        Capsule(style: .continuous)
          .fill(
            isLatest
              ? Color.primary.opacity(0.85)
              : (pt.totalTokens > 0 ? Color.primary.opacity(0.32) : Color.primary.opacity(0.10))
          )
          .frame(maxWidth: .infinity)
          .frame(height: max(2.5, 22.0 * ratio))
      }
    }
  }

  private func quotaBarRow(_ row: MenuBarQuotaRowItem) -> some View {
    let pct = Int(round(row.fraction * 100.0))
    let tint = quotaTintColor(row.fraction)

    return HStack(spacing: 8) {
      HStack(spacing: 4) {
        Text(row.label)
          .font(.system(size: 11, weight: .medium))
          .foregroundColor(.primary)
          .lineLimit(1)
        Text(row.windowTag)
          .font(.system(size: 9.5, weight: .semibold))
          .foregroundColor(.secondary)
          .padding(.horizontal, 4.5)
          .padding(.vertical, 1)
          .background(Capsule().fill(Color.primary.opacity(0.07)))
      }
      .frame(width: 116, alignment: .leading)

      GeometryReader { geo in
        ZStack(alignment: .leading) {
          Capsule(style: .continuous)
            .fill(Color.primary.opacity(0.09))
          Capsule(style: .continuous)
            .fill(
              LinearGradient(
                colors: [tint.opacity(0.82), tint],
                startPoint: .leading,
                endPoint: .trailing
              )
            )
            .frame(width: max(row.fraction > 0 ? 4 : 0, geo.size.width * CGFloat(row.fraction)))
            .animation(.spring(response: 0.35, dampingFraction: 0.82), value: row.fraction)
        }
      }
      .frame(height: 5.5)

      HStack(spacing: 4) {
        Text("\(pct)%")
          .font(.system(size: 11, weight: .semibold))
          .monospacedDigit()
          .foregroundColor(row.fraction <= 0.20 ? tint : .primary)
          .frame(width: 34, alignment: .trailing)

        Text(row.resetLabel ?? "")
          .font(.system(size: 9.5, weight: .regular))
          .monospacedDigit()
          .foregroundColor(.secondary)
          .lineLimit(1)
          .frame(width: 42, alignment: .trailing)
      }
      .frame(width: 80, alignment: .trailing)
    }
  }

  private func quotaTintColor(_ fraction: Double) -> Color {
    if fraction <= 0.15 {
      return coralInk
    }
    if fraction <= 0.38 {
      return amberInk
    }
    return emeraldFill
  }

  // MARK: Active Now

  private func activeNowSection(_ summary: MenuBarSummaryResponse) -> some View {
    VStack(alignment: .leading, spacing: 5) {
      HStack(spacing: 5) {
        Circle()
          .fill(emeraldFill)
          .frame(width: 6, height: 6)
          .opacity(pulseActive ? 1.0 : 0.3)
        Text("ACTIVE NOW")
          .font(.system(size: 10, weight: .semibold))
          .tracking(0.6)
          .foregroundColor(.secondary)
        Spacer()
      }

      VStack(spacing: 2) {
        ForEach(summary.runningThreads) { thread in
          threadRow(thread, showUnpin: false, highlightLive: true)
        }
        ForEach(summary.runningAutomations) { run in
          automationRow(run)
        }
      }
    }
  }

  private func automationRow(_ run: MenuBarAutomationRun) -> some View {
    let rowKey = "auto:\(run.runId)"
    let isHovered = hoveredRowId == rowKey

    return Button {
      performLightHaptic()
      if let tid = run.threadId {
        actions.openThread(run.projectId, tid)
      } else {
        actions.openAutomations()
      }
    } label: {
      HStack(spacing: 9) {
        Image(systemName: "bolt.fill")
          .font(.system(size: 10.5, weight: .semibold))
          .foregroundColor(Color(red: 0.96, green: 0.68, blue: 0.22))
          .frame(width: 14)

        VStack(alignment: .leading, spacing: 1) {
          Text(run.taskName)
            .font(.system(size: 12, weight: .medium))
            .foregroundColor(.primary)
            .lineLimit(1)
          Text("\(run.projectName) · \(run.status.capitalized)")
            .font(.system(size: 10.5))
            .foregroundColor(.secondary)
            .lineLimit(1)
        }

        Spacer(minLength: 4)

        Image(systemName: "chevron.right")
          .font(.system(size: 10, weight: .semibold))
          .foregroundColor(.secondary.opacity(isHovered ? 0.9 : 0.35))
      }
      .padding(.horizontal, 9)
      .padding(.vertical, 6.5)
      .background(
        RoundedRectangle(cornerRadius: 8, style: .continuous)
          .fill(isHovered ? Color.primary.opacity(0.08) : Color(red: 0.96, green: 0.68, blue: 0.22).opacity(0.08))
      )
    }
    .buttonStyle(.plain)
    .onHover { hoveredRowId = $0 ? rowKey : (hoveredRowId == rowKey ? nil : hoveredRowId) }
  }

  // MARK: Pinned & Recent Threads

  private func threadsSection(_ summary: MenuBarSummaryResponse) -> some View {
    let activeIds = Set(summary.runningThreads.map(\.id))
    let rawList = store.threadTab == .pinned ? summary.pinnedThreads : summary.recentThreads
    // Avoid duplicating threads already highlighted in ACTIVE NOW unless every item is currently active
    let deduped = rawList.filter { !activeIds.contains($0.id) }
    let list = deduped.isEmpty ? rawList : deduped

    return VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 6) {
        HStack(spacing: 2) {
          tabPill(
            tab: .pinned,
            count: summary.pinnedThreads.count
          )
          tabPill(
            tab: .recent,
            count: nil
          )
        }
        .padding(2)
        .background(Capsule().fill(Color.primary.opacity(0.05)))

        Spacer()

        Text("\(summary.activeProjectsCount) \(summary.activeProjectsCount == 1 ? "project" : "projects")")
          .font(.system(size: 10.5))
          .foregroundColor(.secondary)
      }

      if list.isEmpty {
        VStack(spacing: 4) {
          Image(systemName: store.threadTab == .pinned ? "pin" : "bubble.left.and.bubble.right")
            .font(.system(size: 15))
            .foregroundColor(.secondary.opacity(0.65))
          Text(store.threadTab == .pinned ? "No pinned threads yet" : "No threads yet")
            .font(.system(size: 12, weight: .medium))
            .foregroundColor(.secondary)
          Text(
            store.threadTab == .pinned
              ? "Pin important threads in SpruceFable to keep them one click away."
              : "Start a new thread to begin coding with your experts."
          )
          .font(.system(size: 10.5))
          .foregroundColor(.secondary.opacity(0.8))
          .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 16)
        .padding(.horizontal, 12)
        .background(
          RoundedRectangle(cornerRadius: 9, style: .continuous)
            .fill(Color.primary.opacity(0.03))
        )
      } else {
        VStack(spacing: 2) {
          ForEach(list) { thread in
            threadRow(thread, showUnpin: store.threadTab == .pinned, highlightLive: false)
          }
        }
      }
    }
  }

  private func tabPill(tab: MenuBarStore.ThreadTab, count: Int?) -> some View {
    let selected = store.threadTab == tab
    return Button {
      performLightHaptic()
      withAnimation(.easeOut(duration: 0.15)) {
        store.threadTab = tab
      }
    } label: {
      HStack(spacing: 4) {
        if tab == .pinned {
          Image(systemName: "pin.fill")
            .font(.system(size: 8.5, weight: .semibold))
        }
        Text(tab.rawValue)
          .font(.system(size: 11, weight: selected ? .semibold : .medium))
        if let count, count > 0 {
          Text("\(count)")
            .font(.system(size: 9.5, weight: .semibold))
            .monospacedDigit()
            .foregroundColor(selected ? .primary.opacity(0.8) : .secondary)
        }
      }
      .foregroundColor(selected ? .primary : .secondary)
      .padding(.horizontal, 9)
      .padding(.vertical, 3.5)
      .background(
        Capsule().fill(selected ? Color.primary.opacity(0.12) : Color.clear)
      )
    }
    .buttonStyle(.plain)
  }

  private func threadRow(_ thread: MenuBarThreadItem, showUnpin: Bool, highlightLive: Bool) -> some View {
    let rowKey = "\(highlightLive ? "live" : "list"):\(thread.id)"
    let isHovered = hoveredRowId == rowKey

    return HStack(spacing: 4) {
      Button {
        performLightHaptic()
        actions.openThread(thread.projectId, thread.id)
      } label: {
        HStack(spacing: 9) {
          threadLeadingIcon(thread)
            .frame(width: 14)

          VStack(alignment: .leading, spacing: 1.5) {
            Text(thread.title)
              .font(.system(size: 12, weight: thread.hasUnread || thread.isRunning ? .semibold : .medium))
              .foregroundColor(.primary)
              .lineLimit(1)

            HStack(spacing: 4) {
              Text(thread.projectName)
                .lineLimit(1)
              if let model = MenuBarFormatter.shortModel(thread.model) {
                Text("·")
                Text(model)
                  .lineLimit(1)
              }
            }
            .font(.system(size: 10.5))
            .foregroundColor(.secondary)
          }

          Spacer(minLength: 4)

          if thread.isRunning {
            Text("Working")
              .font(.system(size: 10, weight: .semibold))
              .foregroundColor(emeraldInk)
          } else {
            Text(MenuBarFormatter.relativePast(thread.updatedAt))
              .font(.system(size: 10.5))
              .monospacedDigit()
              .foregroundColor(.secondary)
          }
        }
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)

      if showUnpin && isHovered {
        Button {
          performLightHaptic()
          store.unpinThread(thread)
        } label: {
          Image(systemName: "pin.slash")
            .font(.system(size: 10, weight: .medium))
            .foregroundColor(.secondary)
            .frame(width: 20, height: 20)
            .background(Circle().fill(Color.primary.opacity(0.08)))
        }
        .buttonStyle(.plain)
        .help("Unpin thread")
        .disabled(store.unpinningThreadId == thread.id)
      } else {
        Image(systemName: "chevron.right")
          .font(.system(size: 9.5, weight: .semibold))
          .foregroundColor(.secondary.opacity(isHovered ? 0.85 : 0.25))
          .frame(width: 12)
      }
    }
    .padding(.horizontal, 9)
    .padding(.vertical, 6.5)
    .background(
      RoundedRectangle(cornerRadius: 8, style: .continuous)
        .fill(
          isHovered
            ? Color.primary.opacity(0.085)
            : (highlightLive ? emeraldFill.opacity(colorScheme == .dark ? 0.10 : 0.11) : Color.clear)
        )
    )
    .onHover { hoveredRowId = $0 ? rowKey : (hoveredRowId == rowKey ? nil : hoveredRowId) }
  }

  @ViewBuilder
  private func threadLeadingIcon(_ thread: MenuBarThreadItem) -> some View {
    if thread.isRunning {
      Circle()
        .fill(emeraldFill)
        .frame(width: 7, height: 7)
        .opacity(pulseActive ? 1.0 : 0.35)
    } else if thread.hasUnread {
      Circle()
        .fill(blueInk)
        .frame(width: 7, height: 7)
    } else if thread.pinned {
      Image(systemName: "pin.fill")
        .font(.system(size: 9.5, weight: .semibold))
        .foregroundColor(.secondary.opacity(0.75))
    } else {
      Image(systemName: "text.bubble")
        .font(.system(size: 10.5, weight: .medium))
        .foregroundColor(.secondary.opacity(0.65))
    }
  }

  // MARK: Loading Placeholder

  private var loadingPlaceholder: some View {
    VStack(spacing: 10) {
      ProgressView()
        .controlSize(.small)
      Text(store.lastError ?? "Loading workspace overview...")
        .font(.system(size: 12))
        .foregroundColor(.secondary)
    }
    .frame(maxWidth: .infinity)
    .padding(.vertical, 44)
  }

  // MARK: Footer

  private var footerSection: some View {
    HStack(spacing: 4) {
      footerActionButton(
        id: "cmd-k",
        icon: "command",
        title: "Search"
      ) {
        performLightHaptic()
        actions.openCommandPalette()
      }

      footerActionButton(
        id: "automations",
        icon: "clock.arrow.2.circlepath",
        title: automationsLabel
      ) {
        performLightHaptic()
        actions.openAutomations()
      }

      footerActionButton(
        id: "settings",
        icon: "gearshape",
        title: nil,
        help: "Settings (⌘,)"
      ) {
        performLightHaptic()
        actions.openSettings()
      }

      Spacer(minLength: 4)

      Button {
        actions.quitApp()
      } label: {
        HStack(spacing: 4) {
          Image(systemName: "power")
            .font(.system(size: 10.5, weight: .medium))
          Text("Quit")
            .font(.system(size: 11, weight: .medium))
        }
        .foregroundColor(hoveredButtonId == "quit" ? Color(red: 0.94, green: 0.36, blue: 0.36) : .secondary)
        .padding(.horizontal, 8)
        .padding(.vertical, 4.5)
        .background(
          RoundedRectangle(cornerRadius: 6, style: .continuous)
            .fill(hoveredButtonId == "quit" ? Color(red: 0.94, green: 0.36, blue: 0.36).opacity(0.12) : Color.clear)
        )
      }
      .buttonStyle(.plain)
      .onHover { hoveredButtonId = $0 ? "quit" : (hoveredButtonId == "quit" ? nil : hoveredButtonId) }
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
  }

  private var automationsLabel: String {
    let count = store.summary?.scheduledAutomationsCount ?? 0
    return count > 0 ? "Tasks (\(count))" : "Tasks"
  }

  private func footerActionButton(
    id: String,
    icon: String,
    title: String?,
    help: String? = nil,
    action: @escaping () -> Void
  ) -> some View {
    let isHovered = hoveredButtonId == id
    return Button(action: action) {
      HStack(spacing: 4) {
        Image(systemName: icon)
          .font(.system(size: 10.5, weight: .medium))
        if let title {
          Text(title)
            .font(.system(size: 11, weight: .medium))
        }
      }
      .foregroundColor(isHovered ? .primary : .secondary)
      .padding(.horizontal, title == nil ? 7 : 8)
      .padding(.vertical, 4.5)
      .background(
        RoundedRectangle(cornerRadius: 6, style: .continuous)
          .fill(isHovered ? Color.primary.opacity(0.085) : Color.clear)
      )
    }
    .buttonStyle(.plain)
    .help(help ?? title ?? "")
    .onHover { hoveredButtonId = $0 ? id : (hoveredButtonId == id ? nil : hoveredButtonId) }
  }

  private func iconButton(
    id: String,
    systemName: String,
    help: String,
    spinning: Bool = false,
    action: @escaping () -> Void
  ) -> some View {
    let isHovered = hoveredButtonId == id
    return Button(action: action) {
      Image(systemName: systemName)
        .font(.system(size: 11.5, weight: .medium))
        .foregroundColor(isHovered ? .primary : .secondary)
        .rotationEffect(.degrees(spinning ? 360 : 0))
        .animation(spinning ? .linear(duration: 0.85).repeatForever(autoreverses: false) : .default, value: spinning)
        .frame(width: 24, height: 24)
        .background(
          RoundedRectangle(cornerRadius: 6, style: .continuous)
            .fill(isHovered ? Color.primary.opacity(0.09) : Color.clear)
        )
    }
    .buttonStyle(.plain)
    .help(help)
    .onHover { hoveredButtonId = $0 ? id : (hoveredButtonId == id ? nil : hoveredButtonId) }
  }

  private var hairline: some View {
    Rectangle()
      .fill(Color.primary.opacity(0.08))
      .frame(height: 0.5)
  }

  private func performLightHaptic() {
    NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
  }
}

// MARK: - Status Item + Popover Controller

private final class MenuBarPanel: NSPanel {
  override var canBecomeKey: Bool { true }
}

@MainActor
final class SpruceFableMenuBarController: NSObject, NSWindowDelegate {
  private let statusItem: NSStatusItem
  private let panel = MenuBarPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel],
                                   backing: .buffered, defer: false)
  private let surface = NSView()
  private var anchorX: CGFloat = 0
  private var transitionID = 0
  private let store = MenuBarStore()
  private let actions: MenuBarActions

  private var statusDotLayer: CAShapeLayer?
  private var pollTimer: Timer?
  private var globalClickMonitor: Any?
  private var localEventMonitor: Any?
  private var currentActiveCount = 0

  init(serverURLProvider: @escaping () -> URL, actions: MenuBarActions) {
    self.actions = actions
    self.statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    super.init()

    store.serverURLProvider = serverURLProvider
    store.onStatusMetricsChanged = { [weak self] activeCount, unreadCount, tooltip in
      self?.updateStatusButtonAppearance(activeCount: activeCount, unreadCount: unreadCount, tooltip: tooltip)
    }

    configureStatusButton()
    configurePopover()
    startPolling()
  }

  func invalidate() {
    pollTimer?.invalidate()
    pollTimer = nil
    removeEventMonitors()
    panel.orderOut(nil)
    NSStatusBar.system.removeStatusItem(statusItem)
  }

  func triggerImmediateRefresh() {
    store.refresh(force: false)
  }

  func closePopover() {
    guard panel.isVisible, !panel.ignoresMouseEvents else { return }
    removeEventMonitors()
    panel.ignoresMouseEvents = true
    animatePanel(opening: false)
  }

  func windowDidResignKey(_ notification: Notification) {
    closePopover()
  }

  private func configureStatusButton() {
    guard let button = statusItem.button else { return }
    button.image = SpruceFableVectorMark.makeStatusBarTemplateImage(pointSize: 19.0)
    button.imagePosition = .imageLeading
    button.toolTip = "SpruceFable"
    button.target = self
    button.action = #selector(handleStatusBarClick(_:))
    button.sendAction(on: [.leftMouseUp, .rightMouseUp])
    button.wantsLayer = true

    // Crisp ambient indicator dot layered cleanly on top-right of the template icon
    let dot = CAShapeLayer()
    dot.frame = CGRect(x: 19, y: 3, width: 5.5, height: 5.5)
    dot.path = CGPath(ellipseIn: CGRect(x: 0, y: 0, width: 5.5, height: 5.5), transform: nil)
    dot.fillColor = NSColor.clear.cgColor
    dot.isHidden = true
    button.layer?.addSublayer(dot)
    statusDotLayer = dot
  }

  private func configurePopover() {
    panel.delegate = self
    panel.level = .popUpMenu
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.hidesOnDeactivate = false
    panel.animationBehavior = .none
    panel.collectionBehavior = [.transient, .moveToActiveSpace, .fullScreenAuxiliary]

    let wrappedActions = MenuBarActions(
      openMainWindow: { [weak self] in
        self?.closePopover()
        self?.actions.openMainWindow()
      },
      newThread: { [weak self] in
        self?.closePopover()
        self?.actions.newThread()
      },
      openThread: { [weak self] projectId, threadId in
        self?.closePopover()
        self?.actions.openThread(projectId, threadId)
      },
      openAnalytics: { [weak self] in
        self?.closePopover()
        self?.actions.openAnalytics()
      },
      openAutomations: { [weak self] in
        self?.closePopover()
        self?.actions.openAutomations()
      },
      openCommandPalette: { [weak self] in
        self?.closePopover()
        self?.actions.openCommandPalette()
      },
      openSettings: { [weak self] in
        self?.closePopover()
        self?.actions.openSettings()
      },
      quitApp: { [weak self] in
        self?.closePopover()
        self?.actions.quitApp()
      }
    )

    let host = NSHostingView(rootView: SpruceFableMenuBarView(store: store, actions: wrappedActions))
    host.sizingOptions = []
    surface.wantsLayer = true
    surface.layer?.cornerRadius = 18
    surface.layer?.cornerCurve = .continuous
    surface.layer?.masksToBounds = true
    surface.frame = panel.contentView?.bounds ?? .zero
    surface.autoresizingMask = [.width, .height]
    panel.contentView?.addSubview(surface)
    host.frame = surface.bounds
    host.autoresizingMask = [.width, .height]
    surface.addSubview(host)
  }

  // A transparent panel lets the material and its contents move as one surface.
  private func showPanel(from button: NSStatusBarButton) {
    guard let window = button.window, let screen = window.screen else { return }
    let icon = window.convertToScreen(button.convert(button.bounds, to: nil))
    let bounds = screen.visibleFrame.insetBy(dx: 6, dy: 6)
    let size = NSSize(width: 364, height: min(544, bounds.height))
    let x = min(max(icon.midX - size.width / 2, bounds.minX), bounds.maxX - size.width)
    let top = min(icon.minY - 4, bounds.maxY)
    panel.setFrame(NSRect(x: x.rounded(), y: top - size.height, width: size.width, height: size.height), display: false)
    anchorX = min(max(icon.midX - panel.frame.minX, 0), size.width)
    panel.ignoresMouseEvents = false
    panel.contentView?.layoutSubtreeIfNeeded()
    animatePanel(opening: true)
    panel.makeKeyAndOrderFront(nil)
    installEventMonitors()
  }

  private func animatePanel(opening: Bool) {
    transitionID += 1
    let id = transitionID
    let layer = surface.layer
    let previous = layer?.animation(forKey: "reveal") == nil ? nil : layer?.presentation()
    let startScale = previous?.transform.m11 ?? (opening ? 0.36 : 1)
    let startOpacity = previous?.opacity ?? (opening ? 0 : 1)
    layer?.removeAnimation(forKey: "reveal")
    guard let layer, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else {
      if !opening { panel.orderOut(nil) }
      return
    }

    // Keep the point below the status icon fixed even near a screen edge.
    let dx = anchorX - surface.bounds.midX
    let dy = surface.bounds.midY * (layer.isGeometryFlipped ? -1 : 1)
    func transform(_ scale: CGFloat) -> NSValue {
      var t = CATransform3DMakeScale(scale, scale, 1)
      t.m41 = dx * (1 - scale)
      t.m42 = dy * (1 - scale)
      return NSValue(caTransform3D: t)
    }
    let scale = CAKeyframeAnimation(keyPath: "transform")
    scale.values = opening
      ? [transform(startScale), transform(0.91), transform(1.008), transform(1)]
      : [transform(startScale), transform(0.36)]
    scale.keyTimes = opening ? [0, 0.4, 0.75, 1] : [0, 1]
    scale.timingFunctions = opening
      ? [CAMediaTimingFunction(controlPoints: 0.22, 0.48, 0.48, 0.85),
         CAMediaTimingFunction(name: .easeOut), CAMediaTimingFunction(name: .easeInEaseOut)]
      : [CAMediaTimingFunction(name: .easeIn)]
    scale.duration = opening ? 0.24 : 0.145
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = startOpacity
    fade.toValue = opening ? 1 : 0
    fade.duration = opening ? 0.095 : scale.duration
    fade.timingFunction = CAMediaTimingFunction(name: opening ? .easeOut : .easeIn)
    let group = CAAnimationGroup()
    group.animations = [scale, fade]
    group.duration = scale.duration
    group.fillMode = .forwards
    group.isRemovedOnCompletion = false
    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self] in
      guard let self, self.transitionID == id else { return }
      if !opening { self.panel.orderOut(nil) }
      self.surface.layer?.removeAnimation(forKey: "reveal")
    }
    layer.add(group, forKey: "reveal")
    CATransaction.commit()
  }

  private func startPolling() {
    store.refresh(force: false)
    rescheduleTimer(interval: 15.0)
  }

  private func rescheduleTimer(interval: TimeInterval) {
    pollTimer?.invalidate()
    pollTimer = Timer.scheduledTimer(withTimeInterval: interval, repeats: true) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.store.refresh(force: false)
      }
    }
  }

  private func updateStatusButtonAppearance(activeCount: Int, unreadCount: Int, tooltip: String) {
    guard let button = statusItem.button else { return }
    button.toolTip = tooltip

    if activeCount > 0 {
      let attrs: [NSAttributedString.Key: Any] = [
        .font: NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .semibold),
      ]
      button.attributedTitle = NSAttributedString(string: " \(activeCount)", attributes: attrs)
    } else {
      button.attributedTitle = NSAttributedString(string: "")
    }

    if let dot = statusDotLayer {
      let yPos = max(2.0, (button.bounds.height - 18.0) * 0.5 - 0.5)
      dot.frame = CGRect(x: 19.0, y: yPos, width: 5.5, height: 5.5)
      dot.removeAnimation(forKey: "pulse")
      if activeCount > 0 {
        dot.isHidden = false
        dot.fillColor = NSColor(srgbRed: 0.13, green: 0.77, blue: 0.37, alpha: 1.0).cgColor
        let anim = CABasicAnimation(keyPath: "opacity")
        anim.fromValue = 1.0
        anim.toValue = 0.28
        anim.duration = 1.15
        anim.autoreverses = true
        anim.repeatCount = .infinity
        anim.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        dot.add(anim, forKey: "pulse")
      } else if unreadCount > 0 {
        dot.isHidden = false
        dot.opacity = 1.0
        dot.fillColor = NSColor(srgbRed: 0.23, green: 0.51, blue: 0.96, alpha: 1.0).cgColor
      } else {
        dot.isHidden = true
      }
    }

    let wasActive = currentActiveCount > 0
    let isNowActive = activeCount > 0
    currentActiveCount = activeCount
    if wasActive != isNowActive {
      rescheduleTimer(interval: isNowActive ? 5.0 : 18.0)
    }
  }

  @objc private func handleStatusBarClick(_ sender: Any?) {
    guard let button = statusItem.button else { return }
    if let event = NSApp.currentEvent, event.type == .rightMouseUp {
      closePopover()
      showRightClickMenu(for: button)
      return
    }

    NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
    if panel.isVisible && !panel.ignoresMouseEvents {
      closePopover()
    } else {
      store.refresh(force: false)
      showPanel(from: button)
    }
  }

  private func showRightClickMenu(for button: NSStatusBarButton) {
    let menu = NSMenu()
    menu.addItem(withTitle: "Open SpruceFable", action: #selector(menuOpenMain), keyEquivalent: "").target = self
    menu.addItem(withTitle: "New Thread", action: #selector(menuNewThread), keyEquivalent: "").target = self
    menu.addItem(withTitle: "Usage & Analytics", action: #selector(menuAnalytics), keyEquivalent: "").target = self
    menu.addItem(.separator())
    menu.addItem(withTitle: "Refresh Now", action: #selector(menuRefresh), keyEquivalent: "").target = self
    menu.addItem(withTitle: "Settings...", action: #selector(menuSettings), keyEquivalent: "").target = self
    menu.addItem(.separator())
    menu.addItem(withTitle: "Quit SpruceFable", action: #selector(menuQuit), keyEquivalent: "").target = self
    menu.popUp(positioning: nil, at: NSPoint(x: 0, y: button.bounds.height + 4), in: button)
  }

  @objc private func menuOpenMain() { actions.openMainWindow() }
  @objc private func menuNewThread() { actions.newThread() }
  @objc private func menuAnalytics() { actions.openAnalytics() }
  @objc private func menuRefresh() { store.refresh(force: true) }
  @objc private func menuSettings() { actions.openSettings() }
  @objc private func menuQuit() { actions.quitApp() }

  private func installEventMonitors() {
    removeEventMonitors()
    globalClickMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.closePopover()
      }
    }
    localEventMonitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .leftMouseDown, .rightMouseDown]) { [weak self] event in
      if event.type != .keyDown {
        if event.window !== self?.panel && event.window !== self?.statusItem.button?.window {
          self?.closePopover()
        }
        return event
      }
      if event.keyCode == 53, self?.panel.isVisible == true {
        self?.closePopover()
        return nil
      }
      return event
    }
  }

  private func removeEventMonitors() {
    if let m = globalClickMonitor {
      NSEvent.removeMonitor(m)
      globalClickMonitor = nil
    }
    if let m = localEventMonitor {
      NSEvent.removeMonitor(m)
      localEventMonitor = nil
    }
  }

}
