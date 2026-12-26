import ExpoModulesCore
import UIKit

public final class DomainsWindowModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DomainsWindow")
    View(DomainsWindowView.self) {
      Events("onWindowChange")
    }
  }
}

// The view fills the safe content area. Report its own coordinates, never
// the screen dimensions, so split-screen windows and rotations stay aligned.
final class DomainsWindowView: ExpoView {
  let onWindowChange = EventDispatcher()
  private var last: NSDictionary?

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    if #available(iOS 17.0, *) {
      registerForTraitChanges([UITraitHorizontalSizeClass.self]) {
        (view: DomainsWindowView, _) in view.setNeedsLayout()
      }
    }
    #if compiler(>=6.4)
    if #available(iOS 27.1, *) {
      registerForTraitChanges(UITraitCollection.systemTraitsAffectingVerticalBarEdge) {
        (view: DomainsWindowView, _) in view.setNeedsLayout()
      }
    }
    #endif
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    last = nil
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard window != nil, !bounds.isEmpty else { return }
    var edge = "none"
    var fold = CGRect.zero
    #if compiler(>=6.4)
    if #available(iOS 27.1, *) {
      let rtl = effectiveUserInterfaceLayoutDirection == .rightToLeft
      switch traitCollection.verticalBarEdge {
      case .leading: edge = rtl ? "right" : "left"
      case .trailing: edge = rtl ? "left" : "right"
      default: break
      }
      if let region = reservedRegions(kind: .division).first(where: { $0.isActive }) {
        let visible = bounds.intersection(region.frame)
        if !visible.isNull { fold = visible }
      }
    }
    #endif
    let payload: [String: Any] = [
      "regular": traitCollection.horizontalSizeClass == .regular,
      "edge": edge, "width": bounds.width, "height": bounds.height,
      "x": fold.minX, "y": fold.minY, "foldWidth": fold.width, "foldHeight": fold.height
    ]
    if let last, last.isEqual(to: payload) { return }
    last = payload as NSDictionary
    onWindowChange(payload)
  }
}
