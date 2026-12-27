import Foundation
import Vision
import AppKit
// 祝福底图上方文字块的最低位置（标题 → 英文飘带 → 中文小字）：从最上面一行往下串，行距超过 130px 就停（下面的是画面里的杂字）。
// 用法：swiftc -O scripts/greeting/text-bottom.swift -o /tmp/tb && /tmp/tb a.jpg ... → 文件名 \t 底边 y（像素） \t 串进来的文字
for path in CommandLine.arguments.dropFirst() {
  guard let img = NSImage(contentsOfFile: path), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { print("\(path)\tERR"); continue }
  let h = CGFloat(cg.height)
  let req = VNRecognizeTextRequest()
  req.recognitionLevel = .accurate
  req.recognitionLanguages = ["zh-Hans", "en-US"]
  try? VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
  var boxes: [(top: CGFloat, bot: CGFloat, t: String)] = []
  for o in (req.results ?? []) {
    guard let c = o.topCandidates(1).first, c.confidence >= 0.3 else { continue }
    let top = (1 - o.boundingBox.maxY) * h, bot = (1 - o.boundingBox.minY) * h
    if top < h * 0.6 { boxes.append((top, bot, c.string)) }
  }
  boxes.sort { $0.top < $1.top }
  var bottom: CGFloat = 0; var used: [String] = []
  for b in boxes {
    if bottom > 0 && b.top - bottom > 130 { break }
    bottom = max(bottom, b.bot); used.append(b.t)
  }
  print("\((path as NSString).lastPathComponent)\t\(Int(bottom))\t\(used.joined(separator: " | "))")
}
