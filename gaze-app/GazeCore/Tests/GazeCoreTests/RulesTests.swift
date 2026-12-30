import XCTest
@testable import GazeCore

final class RulesTests: XCTestCase {
    private func all(_ c: Coverage) -> [BodyPart: Coverage] {
        Dictionary(uniqueKeysWithValues: BodyPart.allCases.map { ($0, c) })
    }
    private func blurred(_ v: Viewer, _ l: Level, _ p: Person) -> Set<BodyPart> {
        Rules(viewer: v, level: l).decide(p).blurred
    }
    private let everything = Set(BodyPart.allCases)

    // MARK: Face

    func testFaceAndHandsAreNotSomethingTheRulesCanBlur() {
        XCTAssertFalse(BodyPart.allCases.contains { ["face", "hand", "hands"].contains("\($0)".lowercased()) })
    }

    func testFaceStaysClearWhateverIsBlurredAroundIt() {
        let face = Region(x: 40, y: 10, width: 20, height: 24)
        let body = Region(x: 0, y: 0, width: 100, height: 100)
        for area in [BlurMask.Area.regions([body]), .wholePicture] {
            let mask = BlurMask(area: area, faces: [face])
            XCTAssertFalse(mask.isBlurred(x: 50, y: 22))
            XCTAssertFalse(mask.isBlurred(x: 50, y: 11))
            XCTAssertTrue(mask.isBlurred(x: 40.5, y: 10.5), "corner of the box is hair, not face")
            XCTAssertTrue(mask.isBlurred(x: 50, y: 60))
        }
    }

    func testOnePersonsBlurDoesNotCoverAnothersFace() {
        let mask = BlurMask(area: .regions([Region(x: 0, y: 0, width: 50, height: 100)]),
                            faces: [Region(x: 5, y: 5, width: 10, height: 10),
                                    Region(x: 40, y: 40, width: 20, height: 20)])
        XCTAssertFalse(mask.isBlurred(x: 45, y: 50))
    }

    func testHandStaysClearOnABlurredArm() {
        let mask = BlurMask(area: .regions([Region(x: 0, y: 0, width: 100, height: 20)]), faces: [],
                            hands: [Region(x: 80, y: 0, width: 20, height: 20)])
        XCTAssertFalse(mask.isBlurred(x: 90, y: 10))
        XCTAssertTrue(mask.isBlurred(x: 50, y: 10))
    }

    // MARK: Man looking

    func testManSeesWomanRegular() {
        XCTAssertEqual(blurred(.man, .regular, Person(sex: .woman, parts: all(.loose))), [])
        XCTAssertEqual(blurred(.man, .regular, Person(sex: .woman, parts: all(.bare))), everything)
        XCTAssertEqual(blurred(.man, .regular, Person(sex: .woman, parts: [.hair: .bare, .arms: .loose])), [.hair])
    }

    func testRegularHidesClothesOnlyWhereTightOnesShowHerShape() {
        for v in Viewer.allCases { for sex in Person.Sex.allCases { for c in [Coverage.tight, .loose] {
            let shape: Set<BodyPart> = v == .man && sex != .man && c == .tight ? [.chest, .navelToKnee] : []
            XCTAssertEqual(blurred(v, .regular, Person(sex: sex, parts: all(c))), shape)
        } } }
        let lowNeckline: [BodyPart: Coverage] = [.hair: .bare, .neck: .bare, .chest: .bare, .belly: .tight, .navelToKnee: .loose]
        XCTAssertEqual(blurred(.man, .regular, Person(sex: .woman, parts: lowNeckline)), [.hair, .neck, .chest])
    }

    func testManSeesWomanStrictShowsOnlyFaceAndHands() {
        XCTAssertEqual(blurred(.man, .strict, Person(sex: .woman, parts: all(.loose))), everything)
    }

    func testManSeesMan() {
        XCTAssertEqual(blurred(.man, .regular, Person(sex: .man, parts: all(.bare))), [.navelToKnee])
        XCTAssertEqual(blurred(.man, .strict, Person(sex: .man, parts: all(.bare))), [.navelToKnee, .navelAndKnees])
        XCTAssertEqual(blurred(.man, .strict, Person(sex: .man, parts: all(.loose))), [])
    }

    // MARK: Woman looking

    func testWomanSeesMan() {
        XCTAssertEqual(blurred(.woman, .regular, Person(sex: .man, parts: all(.bare))), [.navelToKnee])
        XCTAssertEqual(blurred(.woman, .strict, Person(sex: .man, parts: all(.loose))), everything)
    }

    func testWomanSeesWoman() {
        XCTAssertEqual(blurred(.woman, .regular, Person(sex: .woman, parts: all(.bare))), [.chest, .navelToKnee])
        XCTAssertEqual(blurred(.woman, .regular, Person(sex: .woman, parts: [.chest: .bare])), [.chest])
        XCTAssertEqual(blurred(.woman, .strict, Person(sex: .woman, parts: all(.tight))),
                       [.chest, .belly, .back, .navelToKnee, .navelAndKnees])
    }

    // MARK: Children, cartoons, sexual content

    func testChildren() {
        XCTAssertEqual(blurred(.man, .strict, Person(sex: .woman, age: .child, parts: all(.bare))), [])
        XCTAssertTrue(blurred(.man, .regular, Person(sex: .man, age: .child, dress: .undressed, parts: all(.bare))).contains(.navelToKnee))
    }

    func testCartoons() {
        XCTAssertEqual(blurred(.man, .regular, Person(sex: .woman, kind: .simpleCartoon, parts: all(.bare))), [])
        XCTAssertEqual(blurred(.man, .strict, Person(sex: .woman, kind: .simpleCartoon, parts: all(.bare))), everything)
        XCTAssertTrue(blurred(.man, .regular, Person(sex: .woman, dress: .nude, kind: .simpleCartoon, parts: all(.bare))).contains(.chest))
    }

    func testSexualContentIsRemoved() {
        for v in Viewer.allCases { for l in Level.allCases {
            XCTAssertEqual(Rules(viewer: v, level: l).decide(people: [], isSexual: true), .remove)
        } }
    }

    // MARK: Rules that must hold for every combination

    func testEveryCombination() {
        for v in Viewer.allCases { for kind in Person.Kind.allCases { for dress in Person.Dress.allCases {
            for coverage in Coverage.allCases { for age in Person.Age.allCases { for sex in Person.Sex.allCases {
                let p = Person(sex: sex, age: age, dress: dress, kind: kind, parts: all(coverage))
                let regular = blurred(v, .regular, p), strict = blurred(v, .strict, p)
                let info = "\(v) \(p.sex) \(age) \(dress) \(kind) \(coverage)"
                XCTAssertTrue(regular.isSubset(of: strict), "strict must not show more: \(info)")

                for l in Level.allCases {
                    func other(_ change: (inout Person) -> Void) -> Set<BodyPart> {
                        var q = p; change(&q); return blurred(v, l, q)
                    }
                    let now = blurred(v, l, p)
                    if sex == .unsure {
                        XCTAssertTrue(now.isSuperset(of: other { $0.sex = .man }.union(other { $0.sex = .woman })), info)
                    }
                    if age == .unsure { XCTAssertEqual(now, other { $0.age = .adult }, info) }
                    if coverage == .unknown { XCTAssertTrue(now.isSuperset(of: other { $0.parts = self.all(.tight) }.union(other { $0.parts = self.all(.bare) })), info) }
                    if dress == .nude && coverage != .loose { XCTAssertTrue(now.contains(.navelToKnee), info) }
                    XCTAssertEqual(Rules(viewer: v, level: l).decide(p).canReveal, dress != .nude, info)
                }
            } } }
        } } }
    }
}
