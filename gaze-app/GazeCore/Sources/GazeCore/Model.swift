/// The person holding the phone.
public enum Viewer: CaseIterable, Sendable { case man, woman }

public enum Level: CaseIterable, Sendable { case regular, strict }

/// Every part the app is able to blur.
///
/// The face is deliberately missing. The app never blurs a face, at any level,
/// and leaving it out means no rule can ask for it. Do not add it.
public enum BodyPart: CaseIterable, Sendable {
    case hair, neck, chest, belly, back, arms, hands
    /// Between the navel and the knee, not counting either.
    case navelToKnee
    /// The navel and the knees themselves.
    case navelAndKnees
    case lowerLegs, feet
}

public enum Coverage: CaseIterable, Sendable {
    case bare, tight, loose
    /// The detector could not tell. Treated as not covered.
    case unknown
}

/// What the detector reports about one person in a picture.
public struct Person: Sendable {
    public enum Sex: CaseIterable, Sendable { case man, woman, unsure }
    public enum Age: CaseIterable, Sendable { case adult, child, unsure }
    public enum Dress: CaseIterable, Sendable {
        case clothed
        /// Underwear or swimwear.
        case undressed
        case nude
    }
    public enum Kind: CaseIterable, Sendable {
        /// Real, or drawn realistically, or made by AI.
        case real
        case simpleCartoon
    }

    public var sex: Sex
    public var age: Age
    public var dress: Dress
    public var kind: Kind
    /// Only parts that are visible in the picture.
    public var parts: [BodyPart: Coverage]

    public init(sex: Sex, age: Age = .adult, dress: Dress = .clothed,
                kind: Kind = .real, parts: [BodyPart: Coverage]) {
        self.sex = sex
        self.age = age
        self.dress = dress
        self.kind = kind
        self.parts = parts
    }
}
