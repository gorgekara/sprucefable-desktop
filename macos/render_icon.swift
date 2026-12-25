import AppKit
import CoreGraphics
import Foundation
import QuartzCore

guard CommandLine.arguments.count >= 2 else {
  fputs("Usage: render_icon.swift <output.png>\n", stderr)
  exit(1)
}

let outputPath = CommandLine.arguments[1]
let canvasSize: CGFloat = 1024
let colorSpace = CGColorSpaceCreateDeviceRGB()

guard let ctx = CGContext(
  data: nil,
  width: Int(canvasSize),
  height: Int(canvasSize),
  bitsPerComponent: 8,
  bytesPerRow: 0,
  space: colorSpace,
  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else {
  fputs("Failed to create CGContext\n", stderr)
  exit(1)
}

ctx.setAllowsAntialiasing(true)
ctx.setShouldAntialias(true)
ctx.interpolationQuality = .high

func cgColor(_ hex: UInt32, alpha: CGFloat = 1.0) -> CGColor {
  let r = CGFloat((hex >> 16) & 0xFF) / 255.0
  let g = CGFloat((hex >> 8) & 0xFF) / 255.0
  let b = CGFloat(hex & 0xFF) / 255.0
  return CGColor(colorSpace: colorSpace, components: [r, g, b, alpha])!
}

// Sized at 876x876 centered at (74, 74) inside 1024x1024 to match Codex/Antigravity's visual
// footprint on macOS 26 Tahoe Docks (accounting for dark-on-dark optical contraction).
let iconRect = CGRect(x: 74, y: 74, width: 876, height: 876)
let continuousRadius: CGFloat = 197.1

let rootLayer = CALayer()
rootLayer.frame = CGRect(x: 0, y: 0, width: canvasSize, height: canvasSize)
rootLayer.isGeometryFlipped = true

// 1. Subtle native macOS Dock drop shadow layer
let shadowLayer = CALayer()
shadowLayer.frame = iconRect
shadowLayer.backgroundColor = cgColor(0xECEFF4, alpha: 1.0)
shadowLayer.cornerRadius = continuousRadius
shadowLayer.cornerCurve = .continuous
shadowLayer.shadowColor = cgColor(0x000000, alpha: 1.0)
shadowLayer.shadowOpacity = 0.24
shadowLayer.shadowRadius = 14
shadowLayer.shadowOffset = CGSize(width: 0, height: 8)
rootLayer.addSublayer(shadowLayer)

// 2. Crisp pure white gradient surface with native continuous squircle mask
let surfaceLayer = CAGradientLayer()
surfaceLayer.frame = iconRect
surfaceLayer.cornerRadius = continuousRadius
surfaceLayer.cornerCurve = .continuous
surfaceLayer.masksToBounds = true
surfaceLayer.colors = [
  cgColor(0xFFFFFF, alpha: 1.0),
  cgColor(0xF7F8FA, alpha: 1.0),
  cgColor(0xECEFF4, alpha: 1.0),
]
surfaceLayer.locations = [0.0, 0.60, 1.0]
surfaceLayer.startPoint = CGPoint(x: 0.5, y: 0.0)
surfaceLayer.endPoint = CGPoint(x: 0.5, y: 1.0)
rootLayer.addSublayer(surfaceLayer)

// 3. Draw the mirrored SpruceFable S-Spire monoline emblem (exact G1-tangent arcs + 45-deg Swiss geometry)
let tileScale = iconRect.width / 32.0
let transform = CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: iconRect.width, ty: 0)
  .scaledBy(x: tileScale, y: tileScale)

let markPath = CGMutablePath()

// Path 1: Continuous 180-deg point-symmetric S-Spire ribbon (Spruce crown + open folio fold)
let spire = CGMutablePath()
spire.move(to: CGPoint(x: 8.600, y: 12.300))
spire.addLine(to: CGPoint(x: 16.000, y: 4.900))
spire.addLine(to: CGPoint(x: 23.259, y: 12.159))
// Upper-right 135-deg circular arc tangent to 45-deg slope and horizontal bridge (increasing angle = clockwise: false in y-down)
spire.addArc(
  center: CGPoint(x: 21.668, y: 13.750),
  radius: 2.250,
  startAngle: -45.0 * .pi / 180.0,
  endAngle: 90.0 * .pi / 180.0,
  clockwise: false
)
spire.addLine(to: CGPoint(x: 10.332, y: 16.000))
// Lower-left 135-deg circular arc tangent to horizontal bridge and 45-deg lower slope (decreasing angle = clockwise: true in y-down)
spire.addArc(
  center: CGPoint(x: 10.332, y: 18.250),
  radius: 2.250,
  startAngle: -90.0 * .pi / 180.0,
  endAngle: 135.0 * .pi / 180.0,
  clockwise: true
)
spire.addLine(to: CGPoint(x: 16.000, y: 27.100))
spire.addLine(to: CGPoint(x: 23.400, y: 19.700))
markPath.addPath(spire, transform: transform)

// Path 2: Inner upper evergreen crown chevron
let upperChevron = CGMutablePath()
upperChevron.move(to: CGPoint(x: 11.950, y: 12.750))
upperChevron.addLine(to: CGPoint(x: 16.000, y: 8.700))
upperChevron.addLine(to: CGPoint(x: 20.050, y: 12.750))
markPath.addPath(upperChevron, transform: transform)

// Path 3: Inner lower open-folio chevron (exact 180-deg mirror)
let lowerChevron = CGMutablePath()
lowerChevron.move(to: CGPoint(x: 11.950, y: 19.250))
lowerChevron.addLine(to: CGPoint(x: 16.000, y: 23.300))
lowerChevron.addLine(to: CGPoint(x: 20.050, y: 19.250))
markPath.addPath(lowerChevron, transform: transform)

let markLayer = CAShapeLayer()
markLayer.frame = surfaceLayer.bounds
markLayer.path = markPath
markLayer.fillColor = nil
markLayer.strokeColor = cgColor(0x111318, alpha: 1.0)
markLayer.lineWidth = 1.60 * tileScale
markLayer.lineCap = .round
markLayer.lineJoin = .round
surfaceLayer.addSublayer(markLayer)

// Crisp subtle perimeter border layered cleanly on top of the cropped weave
let rimLayer = CALayer()
rimLayer.frame = iconRect
rimLayer.cornerRadius = continuousRadius
rimLayer.cornerCurve = .continuous
rimLayer.borderColor = cgColor(0x000000, alpha: 0.09)
rimLayer.borderWidth = 2.5
rootLayer.addSublayer(rimLayer)

// Render CoreAnimation squircle, clipped zoomed weave, and shadow cleanly into CGContext
ctx.saveGState()
ctx.translateBy(x: 0, y: canvasSize)
ctx.scaleBy(x: 1, y: -1)
rootLayer.render(in: ctx)
ctx.restoreGState()

guard let cgImage = ctx.makeImage() else {
  fputs("Failed to make CGImage\n", stderr)
  exit(1)
}
let rep = NSBitmapImageRep(cgImage: cgImage)
guard let pngData = rep.representation(using: .png, properties: [:]) else {
  fputs("Failed to encode PNG\n", stderr)
  exit(1)
}
try pngData.write(to: URL(fileURLWithPath: outputPath))
