/// What to do with one person. Their face always stays clear.
public struct PersonDecision: Equatable, Sendable {
    public let blurred: Set<BodyPart>
    /// Whether "hold to reveal" may be offered.
    public let canReveal: Bool
}

public enum PictureDecision: Equatable, Sendable {
    /// One decision per person, in the order given. Nothing blurred means show it.
    case people([PersonDecision])
    /// Sexual content. The picture is not shown at all and cannot be revealed.
    case remove
}

/// The rules from RULES.md, section 2.
public struct Rules: Sendable {
    public let viewer: Viewer
    public let level: Level

    public init(viewer: Viewer, level: Level) {
        self.viewer = viewer
        self.level = level
    }

    public func decide(people: [Person], isSexual: Bool) -> PictureDecision {
        isSexual ? .remove : .people(people.map(decide))
    }

    public func decide(_ person: Person) -> PersonDecision {
        PersonDecision(blurred: blurredParts(of: person), canReveal: person.dress != .nude)
    }

    private func blurredParts(of person: Person) -> Set<BodyPart> {
        let seen = Set(person.parts.keys)
        // Regular leaves clothes alone, except where tight ones show a woman's chest or hips to a man.
        let uncovered = Set(person.parts.filter { $0.value == .bare || $0.value == .unknown }.keys)
        let notLoose = Set(person.parts.filter { $0.value != .loose }.keys)

        // For every viewer at every level.
        var blurred: Set<BodyPart> = []
        if person.dress == .nude {
            blurred = notLoose.intersection(Self.private)
        }
        if person.age == .child {
            return person.dress == .clothed ? [] : notLoose.intersection(Self.private)
        }
        if person.kind == .simpleCartoon && level == .regular { return blurred }
        if person.sex != .man && [.bare, .unknown].contains(person.parts[.chest]) { blurred.insert(.chest) }

        // Unsure: apply the rules for both, so the stricter one wins.
        if person.sex != .woman { blurred.formUnion(rulesForMan(seen: seen, notLoose: notLoose, uncovered: uncovered)) }
        if person.sex != .man { blurred.formUnion(rulesForWoman(seen: seen, notLoose: notLoose, uncovered: uncovered)) }
        return blurred
    }

    private static let `private`: Set<BodyPart> = [.chest, .belly, .back, .navelToKnee, .navelAndKnees]

    private func rulesForMan(seen: Set<BodyPart>, notLoose: Set<BodyPart>, uncovered: Set<BodyPart>) -> Set<BodyPart> {
        switch (viewer, level) {
        case (_, .regular): return uncovered.intersection([.navelToKnee])
        case (.man, .strict): return notLoose.intersection([.navelToKnee, .navelAndKnees])
        case (.woman, .strict): return seen
        }
    }

    private func rulesForWoman(seen: Set<BodyPart>, notLoose: Set<BodyPart>, uncovered: Set<BodyPart>) -> Set<BodyPart> {
        switch (viewer, level) {
        case (.man, .regular):
            return uncovered.subtracting([.hands]).union(notLoose.intersection([.chest, .navelToKnee]))
        case (.man, .strict): return seen
        case (.woman, .regular): return uncovered.intersection([.navelToKnee])
        case (.woman, .strict): return notLoose.intersection(Self.private)
        }
    }
}
