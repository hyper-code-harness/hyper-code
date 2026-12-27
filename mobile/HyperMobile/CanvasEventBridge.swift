import Foundation

struct CanvasTab: Identifiable, Equatable {
    let id: Int
    let title: String
    var kind: String = ""

    var icon: String { Self.icon(for: kind) }

    static func typeName(for kind: String) -> String {
        switch kind {
        case "file": "File"
        case "url": "Website"
        case "browser.live": "Live browser"
        case "svg.drawing", "excalidraw.board", "wireframer.design": "Drawing"
        default: "Page"
        }
    }

    static func icon(for kind: String) -> String {
        switch kind {
        case "file": "doc.text"
        case "url", "browser.live": "globe"
        case "svg.drawing", "excalidraw.board", "wireframer.design": "scribble.variable"
        default: "rectangle.on.rectangle"
        }
    }
}

/// GET canvas/:id/state. `tabs` is missing on servers older than the phone Canvas.
private struct CanvasStateResponse: Decodable {
    struct Tab: Decodable { let id: Int; let title: String; let kind: String }
    let activeItemId: Int?
    let rev: String
    let tabs: [Tab]?
    let closed: [Tab]?
}

@MainActor
final class CanvasEventBridge: ObservableObject {
    @Published private(set) var revision = UUID()
    @Published private(set) var tabs: [CanvasTab] = []
    @Published private(set) var closedTabs: [CanvasTab] = []
    @Published private(set) var activeTabID: Int?
    /// The server can draw one tab by id without switching the tab shared with the computer.
    @Published private(set) var opensTabsByID = false

    private var pollingTask: Task<Void, Never>?
    private var lastRevision: String?

    var canSelectPrevious: Bool {
        guard let activeTabID, let index = tabs.firstIndex(where: { $0.id == activeTabID }) else { return false }
        return index > 0
    }

    var canSelectNext: Bool {
        guard let activeTabID, let index = tabs.firstIndex(where: { $0.id == activeTabID }) else { return false }
        return index + 1 < tabs.count
    }

    func start(baseURL: URL, agentID: String) {
        stop()
        pollingTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                await self.check(baseURL: baseURL, agentID: agentID)
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }

    func stop() {
        pollingTask?.cancel()
        pollingTask = nil
        lastRevision = nil
    }

    func selectPrevious(baseURL: URL, agentID: String) {
        guard let activeTabID, let index = tabs.firstIndex(where: { $0.id == activeTabID }), index > 0 else { return }
        select(tabs[index - 1].id, baseURL: baseURL, agentID: agentID)
    }

    func selectNext(baseURL: URL, agentID: String) {
        guard let activeTabID, let index = tabs.firstIndex(where: { $0.id == activeTabID }), index + 1 < tabs.count else { return }
        select(tabs[index + 1].id, baseURL: baseURL, agentID: agentID)
    }

    private func select(_ itemID: Int, baseURL: URL, agentID: String) {
        Task { await open(itemID, sharing: true, baseURL: baseURL, agentID: agentID) }
    }

    /// Makes a tab ready to be shown, bringing it back when it was closed. `sharing` also makes it the active
    /// tab on every screen (iPad side panel); a phone leaves the computer's tab alone.
    @discardableResult
    func open(_ itemID: Int, sharing: Bool, baseURL: URL, agentID: String) async -> Bool {
        let isOpen = tabs.contains { $0.id == itemID }
        if isOpen && !sharing && opensTabsByID { return true }
        var body: [String: Int] = isOpen ? ["activeItemId": itemID] : ["reopenItemId": itemID]
        if !sharing && opensTabsByID { body["item"] = itemID }
        var request = URLRequest(url: baseURL.appending(path: "canvas/\(agentID)"))
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (_, response) = try? await ServerSessionPool.shared.data(for: request, baseURL: baseURL),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return false }
        await check(baseURL: baseURL, agentID: agentID)
        return true
    }

    private func check(baseURL: URL, agentID: String) async {
        var request = URLRequest(url: baseURL.appending(path: "canvas/\(agentID)/state"))
        request.timeoutInterval = 10
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let (data, response) = try? await ServerSessionPool.shared.data(for: request, baseURL: baseURL),
           (response as? HTTPURLResponse)?.statusCode == 200,
           let state = try? JSONDecoder().decode(CanvasStateResponse.self, from: data),
           let open = state.tabs {
            let closed = (state.closed ?? []).map { CanvasTab(id: $0.id, title: $0.title, kind: $0.kind) }
            if !opensTabsByID { opensTabsByID = true }
            if closedTabs != closed { closedTabs = closed }
            apply(tabs: open.map { CanvasTab(id: $0.id, title: $0.title, kind: $0.kind) }, active: state.activeItemId, rev: state.rev)
            return
        }
        await checkPanel(baseURL: baseURL, agentID: agentID)
    }

    private func apply(tabs newTabs: [CanvasTab], active: Int?, rev: String) {
        if tabs != newTabs { tabs = newTabs }
        if activeTabID != active { activeTabID = active }
        defer { lastRevision = rev }
        guard let lastRevision, lastRevision != rev else { return }
        revision = UUID()
    }

    /// Older servers: the tabs are read from the panel's markup.
    private func checkPanel(baseURL: URL, agentID: String) async {
        var request = URLRequest(url: baseURL.appending(path: "canvas/\(agentID)/panel"))
        request.timeoutInterval = 10
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("text/html", forHTTPHeaderField: "Accept")
        guard let (data, response) = try? await ServerSessionPool.shared.data(for: request, baseURL: baseURL),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let html = String(data: data, encoding: .utf8),
              let current = html.firstMatch(of: /data-canvas-rev="([^"]+)"/)?.1 else { return }
        let active = html.firstMatch(of: /data-canvas-item="([0-9]+)"/).flatMap { Int(String($0.1)) }
        apply(tabs: Self.parseTabs(from: html), active: active, rev: String(current))
    }

    /// Reads the stable Canvas tab hooks emitted by both the legacy markup and the current w.tabs markup.
    /// Current tabs put `data-canvas-tab` and `title` on the same button and no longer emit
    /// `data-canvas-select`; keeping that old hook optional preserves compatibility with older servers.
    static func parseTabs(from html: String) -> [CanvasTab] {
        html.matches(of: /<button\b(?=[^>]*\bdata-canvas-tab="([0-9]+)")(?=[^>]*\btitle="([^"]*)")[^>]*>/).compactMap { match in
            guard let id = Int(match.1) else { return nil }
            return CanvasTab(id: id, title: String(match.2).split(separator: " · ").first.map(String.init) ?? "Canvas")
        }
    }

}
