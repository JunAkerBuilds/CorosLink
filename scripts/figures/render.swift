import AppKit
import SceneKit

// Renders the Strength screens' muscle figures from the phone app's MuscleFigure.usdz, built the way
// CorosLinkFaces/Views/Training/MuscleFigureScene.swift builds it (same mesh names, camera and lights), skeleton
// included. Writes PNGs; scripts/figures/render.sh turns them into the strips in public/img.
//   swift render.swift <MuscleFigure.usdz> <out dir>

let args = CommandLine.arguments
let usdz = URL(fileURLWithPath: args[1]), out = args[2]

func hex(_ v: UInt32) -> NSColor {
    NSColor(srgbRed: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: 1)
}

// The page's own colours: the hero's load scale, light to hammered (strength.css, .sg-wo-key: copper, as the torso
// close up is, rather than the bright scale the lights blow out to yellow) and the muscle states (globals.css).
let load: [UInt32] = [0x4c3224, 0x643a26, 0x80462a, 0xa0552a, 0xc4622a]
struct Look { let bones: UInt32; let idle: UInt32 }
let looks: [String: Look] = ["dark": Look(bones: 0x4c555c, idle: 0x2c3237), "light": Look(bones: 0xd2d8dc, idle: 0xbcc4ca)]
struct Figure {
    let name: String
    let colours: (String) -> [String: UInt32]
    let frames: Int
    let size: CGSize
    /// The camera for a close up; nil fits the whole figure, turned any way, to the frame.
    var eye: SCNVector3? = nil, target: SCNVector3? = nil
}
let figures: [Figure] = [
    // A session's figure, head to thighs close up: chest the most, then lats and shoulders (the sample's label says so).
    Figure(name: "upper", colours: { _ in [
        "chest": load[4], "lats": load[3], "shoulders": load[3], "triceps": load[2], "upperBack": load[2],
        "traps": load[1], "biceps": load[1], "forearms": load[1], "abs": load[0], "obliques": load[0],
    ] }, frames: 12, size: CGSize(width: 1056, height: 1200), eye: SCNVector3(0, 1.44, 2.75), target: SCNVector3(0, 1.28, 0)),
    // Muscles right now: mint ready, violet recovering, amber overdue (as in the sample).
    Figure(name: "turn", colours: { look in
        let (ready, recovering, overdue): (UInt32, UInt32, UInt32) = (0x12a981, 0x7565ea, 0xd9951a)
        var c: [String: UInt32] = [:]
        for m in ["chest", "shoulders", "triceps", "forearms", "abs", "obliques", "traps", "lowerBack", "glutes", "abductors",
                  "quads", "hamstrings", "adductors"] { c[m] = ready }
        for m in ["biceps", "lats", "upperBack"] { c[m] = recovering }
        c["calves"] = overdue
        return c
    }, frames: 12, size: CGSize(width: 600, height: 1500)),
    // The next workout's push muscles, the torso close up.
    Figure(name: "push", colours: { _ in ["chest": load[3], "shoulders": load[3], "triceps": load[3]] },
           frames: 1, size: CGSize(width: 1320, height: 1500), eye: SCNVector3(0, 1.36, 2.3), target: SCNVector3(0, 1.2, 0)),
]

guard let source = try? SCNScene(url: usdz) else { fatalError("can't read \(usdz.path)") }
var meshes: [(String, SCNGeometry, SCNMatrix4)] = []
source.rootNode.enumerateHierarchy { node, _ in
    if let g = node.geometry { meshes.append((node.name ?? "idle", g, node.worldTransform)) }
}
guard meshes.contains(where: { $0.0 == "bones" }) else { fatalError("no bones mesh in \(usdz.path)") }

// The figure's extent: its middle across (it turns about that), its height, and how far it reaches from the middle
// at any turn (a hand held out). From the muscles, as MuscleFigureScene.swift centres it: SceneKit also reads
// "bones" points that no face draws, which pull its box off the figure.
var points: [SIMD3<Float>] = []
for (name, g, transform) in meshes where name != "bones" {
    guard let src = g.sources(for: .vertex).first else { continue }
    let m = simd_float4x4(transform)
    src.data.withUnsafeBytes { (p: UnsafeRawBufferPointer) in
        for i in 0..<src.vectorCount {
            let at = i * src.dataStride + src.dataOffset
            let v = SIMD4<Float>(p.load(fromByteOffset: at, as: Float.self), p.load(fromByteOffset: at + 4, as: Float.self),
                                 p.load(fromByteOffset: at + 8, as: Float.self), 1)
            let w = m * v
            points.append(SIMD3(w.x, w.y, w.z))
        }
    }
}
let low = points.reduce(SIMD3<Float>(repeating: .infinity)) { simd_min($0, $1) }
let high = points.reduce(SIMD3<Float>(repeating: -.infinity)) { simd_max($0, $1) }
let middle = (low + high) / 2
// The fingers' bones reach a little past the muscles' tendons; the camera's margin (below) leaves room for them.
let reach = points.reduce(Float(0)) { max($0, simd_length(SIMD2($1.x - middle.x, $1.z - middle.z))) }
print("figure: x", low.x, high.x, "y", low.y, high.y, "reach", reach)

let device = MTLCreateSystemDefaultDevice()
for figure in figures {
    for (lookName, look) in looks {
        let colours = figure.colours(lookName)
        let scene = SCNScene()
        scene.background.contents = NSColor.clear
        let body = SCNNode()
        body.pivot = SCNMatrix4MakeTranslation(CGFloat(middle.x), 0, CGFloat(middle.z))
        scene.rootNode.addChildNode(body)
        for (name, g, transform) in meshes {
            let geometry = g.copy() as? SCNGeometry ?? g
            let m = SCNMaterial()
            m.lightingModel = .physicallyBased
            m.metalness.contents = 0.0
            if let v = colours[name] {
                let c = hex(v)
                m.diffuse.contents = c
                m.roughness.contents = 0.34
                m.emission.contents = c.withAlphaComponent(0.06)
            } else if name == "bones" {
                m.diffuse.contents = hex(look.bones)
                m.roughness.contents = 0.45
            } else {
                m.diffuse.contents = hex(look.idle)
                m.roughness.contents = 0.32
            }
            geometry.materials = [m]
            let n = SCNNode(geometry: geometry)
            n.transform = transform
            body.addChildNode(n)
        }
        let camera = SCNCamera()
        camera.fieldOfView = 24
        camera.zNear = 0.1
        camera.zFar = 20
        let cameraNode = SCNNode()
        cameraNode.camera = camera
        if let eye = figure.eye, let target = figure.target {
            cameraNode.position = eye
            cameraNode.look(at: target)
        } else {
            // Tall enough for the figure and wide enough for its reach, with room for a hand that comes nearer the camera.
            let aspect = Float(figure.size.width / figure.size.height)
            let seen = max(1.85, 2 * reach / aspect) * 1.1
            let distance = seen / 2 / tan(Float(camera.fieldOfView) / 2 * .pi / 180)
            let y: Float = 1.85 / 2
            cameraNode.position = SCNVector3(0, CGFloat(y), CGFloat(distance))
            cameraNode.look(at: SCNVector3(0, CGFloat(y), 0))
        }
        scene.rootNode.addChildNode(cameraNode)
        func light(_ type: SCNLight.LightType, _ intensity: CGFloat, _ position: SCNVector3?) {
            let l = SCNLight(); l.type = type; l.intensity = intensity
            let node = SCNNode(); node.light = l
            if let position { node.position = position; node.look(at: SCNVector3(0, 1.0, 0)) }
            scene.rootNode.addChildNode(node)
        }
        light(.ambient, 260, nil)
        light(.directional, 900, SCNVector3(1.6, 2.6, 3.2))
        light(.directional, 380, SCNVector3(-2.2, 1.2, 1.6))
        light(.directional, 700, SCNVector3(0.4, 1.8, -3.0))

        let renderer = SCNRenderer(device: device, options: nil)
        renderer.scene = scene
        renderer.pointOfView = cameraNode
        for i in 0..<figure.frames {
            // A full turn, starting facing the camera.
            body.eulerAngles = SCNVector3(0, CGFloat(Double(i) / Double(figure.frames) * 2 * .pi), 0)
            let image = renderer.snapshot(atTime: 0, with: figure.size, antialiasingMode: .multisampling4X)
            guard let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
                  let png = rep.representation(using: .png, properties: [:]) else { fatalError("snapshot failed") }
            try! png.write(to: URL(fileURLWithPath: String(format: "%@/%@-%@-%02d.png", out, figure.name, lookName, i)))
        }
    }
    print("rendered", figure.name)
}
