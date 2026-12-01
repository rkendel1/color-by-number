// Decodes a photo (JPEG, HEIC, PNG...) to an upright PNG, applying its orientation, no larger than maxSide.
// usage: swift decode-photo.swift <in> <out.png> <maxSide>
import Foundation
import ImageIO
import UniformTypeIdentifiers

let a = CommandLine.arguments
guard a.count == 4, let maxSide = Int(a[3]),
      let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: a[1]) as CFURL, nil) else { FileHandle.standardError.write("cannot open\n".data(using: .utf8)!); exit(1) }
let opts: [CFString: Any] = [
  kCGImageSourceCreateThumbnailFromImageAlways: true,
  kCGImageSourceCreateThumbnailWithTransform: true,   // applies EXIF / HEIF orientation
  kCGImageSourceThumbnailMaxPixelSize: maxSide,
]
guard let img = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary),
      let dst = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[2]) as CFURL, UTType.png.identifier as CFString, 1, nil) else { exit(2) }
// Redraw into plain 8-bit sRGB RGBA: wide-gamut (Display P3), 16-bit and palette sources all become what a browser would show.
let w = img.width, h = img.height
guard let space = CGColorSpace(name: CGColorSpace.sRGB),
      let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { exit(4) }
ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
guard let flat = ctx.makeImage() else { exit(5) }
CGImageDestinationAddImage(dst, flat, nil)
exit(CGImageDestinationFinalize(dst) ? 0 : 3)
