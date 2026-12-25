if design == "Woodcut" {
  let mask = CAShapeLayer()
  mask.frame = markLayer.bounds
  let shape = CGMutablePath(rect:mask.bounds,transform:nil)
  let cut = CGMutablePath()
  cut.move(to:CGPoint(x:26,y:13.5))
  cut.addLine(to:CGPoint(x:16,y:13.5))
  cut.addCurve(to:CGPoint(x:16,y:17.4),control1:CGPoint(x:12.4,y:13.5),control2:CGPoint(x:12.4,y:17.4))
  cut.addCurve(to:CGPoint(x:16,y:21.5),control1:CGPoint(x:19.6,y:17.4),control2:CGPoint(x:19.6,y:21.5))
  cut.addLine(to:CGPoint(x:4,y:21.5))
  shape.addPath(cut.copy(strokingWithWidth:1.65,lineCap:.round,lineJoin:.round,miterLimit:1),transform:transform)
  mask.path = shape
  mask.fillRule = .evenOdd
  markLayer.mask = mask
}
