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

// Match the whole window so UIKit can reserve the bar beside the content.
// Fold coordinates are relative to the content inside the safe area.
final class DomainsWindowView: ExpoView {
  let onWindowChange = EventDispatcher()
  private var last: NSDictionary?
  private var bar: UILayoutGuide?
  private var barEdge: UIRectEdge = []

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

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard window != nil, !bounds.isEmpty else { return }
    let content = bounds.inset(by: safeAreaInsets)
    var edge: UIRectEdge = []
    var fold = CGRect.zero
    var frame = CGRect.zero
    #if compiler(>=6.4)
    if #available(iOS 27.1, *) {
      let rtl = effectiveUserInterfaceLayoutDirection == .rightToLeft
      switch traitCollection.verticalBarEdge {
      case .leading: edge = rtl ? .right : .left
      case .trailing: edge = rtl ? .left : .right
      default: break
      }
      if edge != barEdge {
        barEdge = edge
        if edge.isEmpty {
          bar = nil
        } else if #available(iOS 27.2, *) {
          bar = layoutGuide(for: .bar(onEdge: edge))
        } else {
          bar = layoutGuide(for: .bar(onEdge: edge, extent: 64))
        }
        setNeedsLayout()
      }
      if let bar, !bar.layoutFrame.isEmpty {
        let visible = bar.layoutFrame.intersection(bounds)
        if !visible.isNull { frame = visible }
      }
      if let region = reservedRegions(kind: .division).first(where: { $0.isActive }) {
        let visible = content.intersection(region.frame)
        if !visible.isNull {
          fold = visible.offsetBy(dx: -content.minX, dy: -content.minY)
        }
      }
    }
    #endif
    let payload: [String: Any] = [
      "regular": traitCollection.horizontalSizeClass == .regular,
      "edge": edge == .left ? "left" : edge == .right ? "right" : "none",
      "width": content.width, "height": content.height,
      "x": fold.minX, "y": fold.minY, "foldWidth": fold.width, "foldHeight": fold.height,
      "barX": frame.minX, "barY": frame.minY, "barWidth": frame.width, "barHeight": frame.height
    ]
    if let last, last.isEqual(to: payload) { return }
    last = payload as NSDictionary
    onWindowChange(payload)
  }
}
