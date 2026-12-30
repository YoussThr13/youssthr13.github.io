public struct Region: Equatable, Sendable {
    public var x, y, width, height: Double

    public init(x: Double, y: Double, width: Double, height: Double) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }

    func contains(_ px: Double, _ py: Double) -> Bool {
        px >= x && px < x + width && py >= y && py < y + height
    }

    /// The oval that fits inside the region: a face without the hair at its corners.
    func ovalContains(_ px: Double, _ py: Double) -> Bool {
        guard width > 0, height > 0 else { return false }
        let dx = (px - x - width / 2) / (width / 2)
        let dy = (py - y - height / 2) / (height / 2)
        return dx * dx + dy * dy <= 1
    }
}

/// Where the blur is drawn. Faces and hands are cut out last, so blur from the same
/// person, or from someone standing next to them, never covers them.
public struct BlurMask: Sendable {
    public enum Area: Sendable {
        case regions([Region])
        /// The detector found a problem but could not outline it.
        case wholePicture
    }

    public let area: Area
    public let faces: [Region]
    public let hands: [Region]

    public init(area: Area, faces: [Region], hands: [Region] = []) {
        self.area = area
        self.faces = faces
        self.hands = hands
    }

    public func isBlurred(x: Double, y: Double) -> Bool {
        if (faces + hands).contains(where: { $0.ovalContains(x, y) }) { return false }
        switch area {
        case .wholePicture: return true
        case .regions(let regions): return regions.contains { $0.contains(x, y) }
        }
    }
}
