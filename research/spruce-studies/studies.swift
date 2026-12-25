let design = CommandLine.arguments[2]
func draw(_ points: [(CGFloat,CGFloat)]) {
  let line = CGMutablePath()
  line.addLines(between: points.map { CGPoint(x:$0.0,y:$0.1) })
  markPath.addPath(line, transform:transform)
}
switch design {
case "Mirror":
  let original = markPath
  markPath = CGMutablePath()
  markPath.addPath(original, transform:CGAffineTransform(a:-1,b:0,c:0,d:1,tx:iconRect.width,ty:0))
case "Switchback":
  let s = CGMutablePath()
  s.move(to:CGPoint(x:21.5,y:10))
  s.addLine(to:CGPoint(x:16,y:4.5))
  s.addLine(to:CGPoint(x:9.4,y:11.1))
  s.addQuadCurve(to:CGPoint(x:10.3,y:13.4),control:CGPoint(x:7.25,y:13.4))
  s.addLine(to:CGPoint(x:19.5,y:13.4))
  s.addLine(to:CGPoint(x:25.7,y:20.4))
  s.addQuadCurve(to:CGPoint(x:24.5,y:23.2),control:CGPoint(x:28.2,y:23.2))
  s.addLine(to:CGPoint(x:5.5,y:23.2))
  s.addLine(to:CGPoint(x:11,y:17.7))
  markPath.addPath(s, transform:transform)
  draw([(16,23.2),(16,27.3)])
case "Canopy":
  for (y,w) in [(5.0,4.6),(10.1,7.1),(15.2,9.6)] {
    draw([(16-w,y+w*0.88),(16,y),(16+w,y+w*0.88)])
  }
  draw([(16,20.3),(16,27)])
case "Storybook":
  draw([(11,10),(16,5),(21,10)])
  draw([(8.4,17.4),(16,9.8),(23.6,17.4)])
  draw([(16,15.6),(16,26.5)])
  draw([(5.7,18.6),(16,23),(26.3,18.6)])
  draw([(5.7,22.1),(16,26.5),(26.3,22.1)])
case "Woodcut":
  draw([(16,5),(22.3,12.8),(19,12.8),(25,19.7),(21.3,19.7),(25.4,24),(6.6,24),(10.7,19.7),(7,19.7),(13,12.8),(9.7,12.8),(16,5)])
  draw([(15.1,24),(15.1,27),(16.9,27),(16.9,24)])
default: fatalError()
}
