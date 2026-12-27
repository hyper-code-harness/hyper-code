import SwiftUI
import PhotosUI
import UniformTypeIdentifiers
import MarkdownUI

private enum ChatItem: Identifiable {
    case event(MobileEvent)
    case tools([MobileEvent])
    var id: String {
        switch self { case .event(let event): "event-\(event.idx)"; case .tools(let tools): "tools-\(tools.first?.idx ?? -1)" }
    }
}

struct NativeChatView: View {
    @EnvironmentObject private var servers: ServerProfileStore
    let agent: AgentSummary
    let baseURL: URL
    let profileID: String?
    let targetMessageIdx: Int?
    let onRead: () -> Void
    let onNextUnread: (() -> Void)?
    /// iPad only: whether the chat list is open beside the chat.
    let chatsVisible: Binding<Bool>?
    /// iPad only: the chat was archived or deleted; there is no screen to go back from.
    let onRemoved: (() -> Void)?
    @StateObject private var store = ChatStore()
    @StateObject private var canvasEvents = CanvasEventBridge()
    @State private var draft = ""
    @State private var composerResetID = UUID()
    @State private var attachments: [PendingAttachment] = []
    @State private var selectedTool: MobileEvent?
    @State private var selectedToolGroup: ToolGroupSelection?
    @FocusState private var focused: Bool

    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @State private var swipeTranslation: CGFloat = 0
    @State private var showingDeleteConfirmation = false
    @State private var actionMessage: String?
    @State private var actionInFlight = false
    @State private var showingModelPicker = false
    @State private var currentModel: String
    @State private var showingInjectEditor = false
    @State private var showingFiles = false
    @State private var canvasSheet: CanvasSheetTarget?
    @State private var canvasVisible = false
    @State private var canvasDismissed = false
    @State private var canvasExpanded = false
    @State private var regularWidth: CGFloat = 0
    @State private var injectText = ""
    @State private var injectEvery = 1
    @State private var highlightedEventIdx: Int?
    @State private var targetRevision = 0
    @State private var targetEventIdx: Int?

    init(agent: AgentSummary, baseURL: URL, profileID: String? = nil, targetMessageIdx: Int? = nil, onRead: @escaping () -> Void, onNextUnread: (() -> Void)? = nil, chatsVisible: Binding<Bool>? = nil, onRemoved: (() -> Void)? = nil) {
        self.agent = agent
        self.baseURL = baseURL
        self.profileID = profileID
        self.targetMessageIdx = targetMessageIdx
        self.onRead = onRead
        self.onNextUnread = onNextUnread
        self.chatsVisible = chatsVisible
        self.onRemoved = onRemoved
        _currentModel = State(initialValue: agent.model)
    }

    private var items: [ChatItem] {
        var result: [ChatItem] = [], tools: [MobileEvent] = []
        func flush() { if !tools.isEmpty { result.append(.tools(tools)); tools.removeAll() } }
        for event in store.events {
            if event.type == "tool_call" || event.type == "tool_result" { tools.append(event) }
            else { flush(); result.append(.event(event)) }
        }
        flush(); return result
    }

    private var timelineRows: [ChatTimelineRow] {
        var rows = items.map { item -> ChatTimelineRow in
            switch item {
            case .event(let event): return .init(id: item.id, kind: .event(event))
            case .tools(let tools): return .init(id: item.id, kind: .tools(tools))
            }
        }
        if let pending = store.pendingUserEvent { rows.append(.init(id: "pending-user", kind: .pending(pending))) }
        if let partial = store.partial { rows.append(.init(id: "live-assistant", kind: .partial(partial))) }
        return rows
    }

    private var chatSurface: some View {
        VStack(spacing: 0) {
            // iPhone has the navigation bar for this; iPad hides that bar and draws its own header.
            if horizontalSizeClass == .regular {
                chatHeader
                Divider()
            }
            ZStack {
            DotGridBackground()
            VStack(spacing: 0) {
            if let error = store.error { ErrorBanner(message: error) }
            ChatTimelineView(
                rows: timelineRows,
                hasOlder: store.hasOlder,
                isLoadingOlder: store.isLoadingOlder,
                loadOlder: { await store.loadOlder(baseURL: baseURL, agentID: agent.id) },
                targetRowID: targetEventIdx.map { "event-\($0)" },
                targetRevision: targetRevision,
                dismissKeyboard: { focused = false }
            ) { row in
                Group {
                    switch row.kind {
                    case .event(let event) where event.canvas != nil:
                        if let canvas = event.canvas { CanvasChip(canvas: canvas, isOpen: horizontalSizeClass == .regular && canvasShown && canvasEvents.activeTabID == canvas.itemId) { openCanvas(canvas.itemId) } }
                    case .event(let event), .pending(let event): EventBubble(event: event, agentID: agent.id, baseURL: baseURL, workspacePath: agent.workspaceDir)
                    case .tools(let tools): ToolTray(events: tools) { selectedToolGroup = ToolGroupSelection(events: tools) }
                    case .partial(let partial): LiveAssistantBubble(partial: partial, agentID: agent.id, baseURL: baseURL, workspacePath: agent.workspaceDir)
                    }
                }
                .frame(maxWidth: 720)
                .padding(.horizontal, 20)
                .padding(.vertical, 5)
                .background {
                    if case .event(let event) = row.kind, event.idx == highlightedEventIdx {
                        RoundedRectangle(cornerRadius: 14).fill(Color.orange.opacity(0.18))
                    }
                }
                .overlay {
                    if case .event(let event) = row.kind, event.idx == highlightedEventIdx {
                        RoundedRectangle(cornerRadius: 14).stroke(Color.orange.opacity(0.75), lineWidth: 2)
                    }
                }
            }
            .scrollDismissesKeyboard(.immediately)
                AttachmentComposer(initialText: draft, baseURL: baseURL, attachments: $attachments, focused: $focused, resetID: composerResetID, sending: store.isSending, running: store.isRunning, injectText: injectText, injectEvery: injectEvery, textChanged: saveDraft, send: send, stop: stopAction)
                    .frame(maxWidth: 744)
                    .frame(maxWidth: .infinity)
            }
        }
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle(horizontalSizeClass == .compact ? agent.title : "").navigationBarTitleDisplayMode(.inline)
        .offset(x: swipeTranslation)
        .simultaneousGesture(
            DragGesture(minimumDistance: 18)
                .onChanged { value in
                    let horizontal = abs(value.translation.width) > abs(value.translation.height) * 1.5
                    guard horizontal else { return }
                    if value.startLocation.x < 32, value.translation.width > 0 {
                        swipeTranslation = min(90, value.translation.width * 0.35)
                    } else if value.translation.width < 0, onNextUnread != nil {
                        swipeTranslation = max(-110, value.translation.width * 0.35)
                    }
                }
                .onEnded { value in
                    let goBack = value.startLocation.x < 32 && (value.translation.width > 90 || value.predictedEndTranslation.width > 180)
                    let goNext = onNextUnread != nil && (value.translation.width < -55 || value.predictedEndTranslation.width < -110) && abs(value.translation.width) > abs(value.translation.height)
                    if goNext {
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                        withAnimation(.easeOut(duration: 0.12)) { swipeTranslation = -UIScreen.main.bounds.width * 0.28 }
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { swipeTranslation = 0; onNextUnread?() }
                    } else {
                        withAnimation(.snappy(duration: 0.2)) { swipeTranslation = 0 }
                        if goBack { if let chatsVisible { chatsVisible.wrappedValue = true } else { dismiss() } }
                    }
                }
        )
        .toolbar { chatToolbar }
        .toolbar(horizontalSizeClass == .regular ? .hidden : .visible, for: .navigationBar)
        .task {
            let resolvedProfileID = profileID ?? MobileStateCache.fallbackProfileID(for: baseURL)
            draft = MobileStateCache.shared.draft(profileID: resolvedProfileID, agentID: agent.id)
            canvasDismissed = MobileStateCache.shared.isCanvasHidden(profileID: resolvedProfileID, agentID: agent.id)
            await store.start(baseURL: baseURL, agentID: agent.id, profileID: resolvedProfileID, aroundMessageIdx: targetMessageIdx)
            if let target = store.historyAnchorID {
                targetEventIdx = target
                highlightedEventIdx = target
                targetRevision += 1
                Task { @MainActor in
                    try? await Task.sleep(for: .seconds(3))
                    if highlightedEventIdx == target { highlightedEventIdx = nil }
                }
            }
            canvasEvents.start(baseURL: baseURL, agentID: agent.id)
        }
        .onDisappear { MobileStateCache.shared.flush(); store.stopPolling(); canvasEvents.stop(); onRead() }
        .onChange(of: canvasEvents.tabs.isEmpty) { _, isEmpty in
            if isEmpty { canvasVisible = false; canvasExpanded = false }
            else if !canvasDismissed { canvasVisible = true }
        }
        .sheet(item: $selectedToolGroup) { group in ToolListSheet(events: group.events) { event in selectedToolGroup = nil; DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { selectedTool = event } } }
        .sheet(item: $selectedTool) { event in ToolDetailSheet(baseURL: baseURL, agentID: agent.id, event: event) }
        .sheet(isPresented: $showingModelPicker) { ModelPickerSheet(baseURL: baseURL, agentID: agent.id, selection: $currentModel) }
        .sheet(isPresented: $showingInjectEditor) { InjectEditorSheet(baseURL: baseURL, agentID: agent.id, text: $injectText, every: $injectEvery) }
        .fullScreenCover(isPresented: $showingFiles) { FileBrowserView(baseURL: baseURL, workspacePath: agent.workspaceDir) }
        .sheet(item: $canvasSheet) { target in
            AgentCanvasView(baseURL: baseURL, agentID: agent.id, events: canvasEvents, initialItemID: target.itemID)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .presentationContentInteraction(.scrolls)
        }
        .alert("Delete this chat?", isPresented: $showingDeleteConfirmation) {
            Button("Cancel", role: .cancel) {}
            Button("Delete", role: .destructive) { deleteChat() }
        } message: { Text("The transcript and attachments will be permanently removed.") }
        .alert("Chat", isPresented: Binding(get: { actionMessage != nil }, set: { if !$0 { actionMessage = nil } })) {
            Button("OK") { actionMessage = nil }
        } message: { Text(actionMessage ?? "") }
    }
    private var chatHeader: some View {
        HStack(spacing: 10) {
            if !canvasShown, let chatsVisible {
                Button { chatsVisible.wrappedValue.toggle() } label: { HeaderIcon("sidebar.left") }
                    .buttonStyle(.plain)
                    .accessibilityLabel(chatsVisible.wrappedValue ? "Hide chats" : "Show chats")
            }
            chatTitle
            AgentActivityStatus(running: store.isRunning)
            Spacer(minLength: 0)
            Button(action: toggleCanvas) { canvasButtonLabel.frame(minWidth: 34, minHeight: 34).contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .foregroundStyle(canvasShown ? AnyShapeStyle(.tint) : AnyShapeStyle(.primary))
                .accessibilityLabel(canvasShown ? "Hide Canvas" : "Canvas, \(canvasEvents.tabs.count) open")
            Menu { chatActions
            } label: {
                HeaderIcon("ellipsis").foregroundStyle(Color.primary)
            }
            .accessibilityLabel("Chat actions")
        }
        .padding(.horizontal, 14)
        .frame(height: 44)
        .background(.bar)
    }


    var body: some View {
        Group {
            if horizontalSizeClass == .regular {
                GeometryReader { proxy in
                    let chatWidth = canvasShown ? min(470, max(360, proxy.size.width * 0.38)) : proxy.size.width
                    HStack(spacing: 0) {
                        if canvasShown {
                            AgentCanvasSurface(baseURL: baseURL, agentID: agent.id, events: canvasEvents, chatsVisible: chatsVisible, expanded: canvasExpanded, onToggleExpanded: { setCanvasExpanded(!canvasExpanded) }, onClose: { setCanvasVisible(false) })
                                .frame(width: canvasExpanded ? proxy.size.width : max(0, proxy.size.width - chatWidth - 1))
                            Divider()
                        }
                        // Full screen pushes the chat past the edge instead of removing it: the scroll position and the draft stay.
                        chatSurface.frame(width: chatWidth).accessibilityHidden(canvasExpanded)
                    }
                    .frame(width: proxy.size.width, alignment: .leading)
                    .clipped()
                    .onChange(of: proxy.size.width, initial: true) { _, width in regularWidth = width }
                }
            } else {
                chatSurface
            }
        }
    }






    private func compactTitle(showsServer: Bool) -> some View {
        HStack(spacing: 6) {
            Text(agent.title).font(.headline).lineLimit(1)
            if showsServer {
                Text(servers.selectedProfile.name).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
    }

    /// One line; the server name gives way to a long chat title.
    private var chatTitle: some View {
        ViewThatFits(in: .horizontal) {
            compactTitle(showsServer: true)
            compactTitle(showsServer: false)
        }
    }

    private var canvasButtonLabel: some View {
        HStack(spacing: 4) {
            Image(systemName: "rectangle.on.rectangle")
            if !canvasEvents.tabs.isEmpty { Text("\(canvasEvents.tabs.count)").font(.subheadline.weight(.medium)).monospacedDigit() }
        }
        .font(HeaderIcon.font)
    }

    @ViewBuilder private var chatActions: some View {
        Button { showingModelPicker = true } label: { Label("Change model", systemImage: "cpu") }
        Button { showingInjectEditor = true } label: { Label("Prompt inject", systemImage: "text.badge.plus") }
        Button { showingFiles = true } label: { Label("Browse files", systemImage: "folder") }
        Button { compact() } label: { Label("Compact context", systemImage: "arrow.trianglehead.2.clockwise.rotate.90") }.disabled(store.isRunning || actionInFlight)
        Divider()
        Button { archiveChat() } label: { Label("Archive chat", systemImage: "archivebox") }.disabled(actionInFlight)
        Button(role: .destructive) { showingDeleteConfirmation = true } label: { Label("Delete chat", systemImage: "trash") }.disabled(actionInFlight)
    }

    @ToolbarContentBuilder private var chatToolbar: some ToolbarContent {
        ToolbarItem(placement: .principal) {
            if horizontalSizeClass == .compact {
                chatTitle
            }
        }
        ToolbarItem(placement: .topBarTrailing) {
            if horizontalSizeClass == .compact && !(canvasEvents.tabs.isEmpty && canvasEvents.closedTabs.isEmpty) {
                Button { focused = false; canvasSheet = CanvasSheetTarget(itemID: nil) } label: {
                    canvasButtonLabel.foregroundStyle(Color.primary)
                }
                .accessibilityLabel("Canvas, \(canvasEvents.tabs.count) open")
            }
        }
        ToolbarItem(placement: .topBarTrailing) {
            if horizontalSizeClass == .compact {
                Menu { chatActions
                } label: { HeaderIcon("ellipsis").foregroundStyle(Color.primary) }
                    .accessibilityLabel("Chat actions")
            }
        }
    }

    /// Beside the chat when both fit; next to an open chat list on a narrow iPad only full screen.
    private var canvasShown: Bool {
        canvasVisible && !canvasEvents.tabs.isEmpty && (canvasExpanded || canvasFitsBeside)
    }
    private var canvasFitsBeside: Bool { regularWidth >= 700 }

    private func toggleCanvas() {
        if canvasShown { setCanvasVisible(false) }
        else if canvasEvents.tabs.isEmpty { focused = false; canvasSheet = CanvasSheetTarget(itemID: nil) }
        else { setCanvasVisible(true) }
    }

    private func setCanvasVisible(_ visible: Bool) {
        canvasDismissed = !visible
        MobileStateCache.shared.updateCanvasHidden(!visible, profileID: profileID ?? MobileStateCache.fallbackProfileID(for: baseURL), agentID: agent.id)
        withAnimation(.snappy(duration: 0.2)) { canvasVisible = visible }
        if visible, !canvasFitsBeside, chatsVisible?.wrappedValue == true, regularWidth + 300 >= 700 {
            // Folding the chat list frees enough room for both.
            focused = false
            chatsVisible?.wrappedValue = false
        } else {
            setCanvasExpanded(visible && !canvasFitsBeside)
        }
    }

    private func setCanvasExpanded(_ expanded: Bool) {
        if expanded { focused = false; chatsVisible?.wrappedValue = false }
        withAnimation(.snappy(duration: 0.2)) { canvasExpanded = expanded }
    }

    /// A chip in the chat: a sheet over the chat on iPhone, the side panel on iPad.
    private func openCanvas(_ itemID: Int) {
        focused = false
        guard horizontalSizeClass == .regular else { canvasSheet = CanvasSheetTarget(itemID: itemID); return }
        Task {
            guard await canvasEvents.open(itemID, sharing: true, baseURL: baseURL, agentID: agent.id) else { actionMessage = "This Canvas page is no longer available."; return }
            setCanvasVisible(true)
        }
    }
    private var stopAction: () -> Void { { stop() } }
    private var modelDisplayName: String { currentModel.split(separator: ":", maxSplits: 1).last.map(String.init) ?? currentModel }
    private func saveDraft(_ value: String) {
        MobileStateCache.shared.updateDraft(value, profileID: profileID ?? MobileStateCache.fallbackProfileID(for: baseURL), agentID: agent.id)
    }
    private func send(_ value: String) {
        targetEventIdx = nil
        let selected = attachments
        guard !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !selected.isEmpty else { return }
        // Clear and recreate the native text field before awaiting the network.
        // This also cancels any pending keyboard-dictation composition that could
        // otherwise write its final transcript back after Send was tapped.
        focused = false
        draft = ""
        saveDraft("")
        attachments = []
        composerResetID = UUID()
        Task {
            let sent = await store.send(value, attachments: selected, baseURL: baseURL, agentID: agent.id)
            if !sent {
                draft = value
                saveDraft(value)
                attachments = selected
                composerResetID = UUID()
            }
        }
    }
    private func stop() { Task { await store.stop(baseURL: baseURL, agentID: agent.id) } }
    private func compact() {
        actionInFlight = true
        Task {
            do { let result = try await APIClient(baseURL: baseURL).compact(agentID: agent.id); actionMessage = result.status == "not_needed" ? "Context is already compact." : "Context compacted." }
            catch { actionMessage = error.localizedDescription }
            actionInFlight = false
        }
    }
    private func archiveChat() {
        actionInFlight = true
        Task {
            do {
                _ = try await APIClient(baseURL: baseURL).archiveAgent(agentID: agent.id)
                onRead()
                close()
            } catch { actionMessage = error.localizedDescription }
            actionInFlight = false
        }
    }
    private func close() { if let onRemoved { onRemoved() } else { dismiss() } }
    private func deleteChat() {
        actionInFlight = true
        Task {
            do { _ = try await APIClient(baseURL: baseURL).deleteAgent(agentID: agent.id); store.stopPolling(); onRead(); close() }
            catch { actionMessage = error.localizedDescription }
            actionInFlight = false
        }
    }
}

private struct AgentActivityStatus: View {
    let running: Bool
    @State private var pulse = false
    var body: some View {
        HStack(spacing: 5) {
            if running {
                HStack(spacing: 2) {
                    ForEach(0..<3, id: \.self) { index in
                        Circle().fill(Color.secondary).frame(width: 3.5, height: 3.5)
                            .scaleEffect(pulse ? 1 : 0.55).opacity(pulse ? 0.9 : 0.35)
                            .animation(.easeInOut(duration: 0.65).repeatForever().delay(Double(index) * 0.14), value: pulse)
                    }
                }
                Text("Thinking").font(.caption2).foregroundStyle(.secondary)
            }
        }.frame(height: 12).onAppear { pulse = true }
    }
}


struct DotGridBackground: View {
    @Environment(\.colorScheme) private var colorScheme
    var body: some View {
        Canvas { context, size in
            let color = colorScheme == .dark ? Color.white.opacity(0.045) : Color.black.opacity(0.035)
            var path = Path()
            var y: CGFloat = 8
            while y < size.height {
                var x: CGFloat = 8
                while x < size.width {
                    path.addEllipse(in: CGRect(x: x - 1, y: y - 1, width: 2, height: 2))
                    x += 16
                }
                y += 16
            }
            context.fill(path, with: .color(color))
        }
        .background(Color(.systemGroupedBackground))
        .ignoresSafeArea()
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

private struct ToolGroupSelection: Identifiable {
    let id = UUID()
    let events: [MobileEvent]
}

private struct ToolTray: View {
    let events: [MobileEvent]
    let open: () -> Void
    private var calls: [MobileEvent] { events.filter { $0.type == "tool_call" } }
    private var errors: Int { events.filter(\.isError).count }
    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Image(systemName: "terminal").font(.caption.weight(.semibold))
                Text("Ran \(calls.count) \(calls.count == 1 ? "command" : "commands")")
                    .font(.subheadline.weight(.medium))
                if errors > 0 { Text("\(errors)").font(.caption2.bold()).foregroundStyle(.white).padding(.horizontal, 6).background(.red, in: Capsule()) }
                Spacer(minLength: 8)
                Image(systemName: "chevron.right").font(.caption.weight(.semibold))
            }
            .foregroundStyle(.secondary)
            .contentShape(Rectangle())
            .padding(.vertical, 4)
        }
        .buttonStyle(.plain)
        .accessibilityHint("Show command list")
    }
}

private struct ToolListSheet: View {
    let events: [MobileEvent]
    let select: (MobileEvent) -> Void
    @Environment(\.dismiss) private var dismiss
    private var calls: [MobileEvent] { events.filter { $0.type == "tool_call" } }
    var body: some View {
        NavigationStack {
            List(calls) { event in
                Button { select(event) } label: {
                    HStack(spacing: 12) {
                        Image(systemName: icon(event.name)).font(.body.weight(.medium)).frame(width: 24)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(event.preview ?? displayName(event.name))
                                .font(.callout.weight(.medium)).foregroundStyle(.primary).lineLimit(1)
                            Text(displayName(event.name))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if event.isError { Image(systemName: "exclamationmark.circle.fill").foregroundStyle(.red) }
                        Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
                    }.contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
            .navigationTitle("Ran \(calls.count) \(calls.count == 1 ? "command" : "commands")")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button { dismiss() } label: { Image(systemName: "xmark") } } }
        }
        .presentationDetents([.medium, .large])
    }
    private func displayName(_ name: String?) -> String {
        switch name { case "read": "File read"; case "write": "File write"; case "edit": "File edit"; case "grep": "Text search"; case "find": "File search"; case "bash": "Shell command"; case "eval": "Code evaluation"; default: name ?? "Tool" }
    }
    private func icon(_ name: String?) -> String {
        switch name { case "read": "doc.text"; case "write", "edit": "square.and.pencil"; case "grep", "find": "magnifyingglass"; case "bash": "terminal"; case "eval": "chevron.left.forwardslash.chevron.right"; default: "wrench.and.screwdriver" }
    }
}

private struct ToolDetailSheet: View {
    let baseURL: URL, agentID: String, event: MobileEvent
    @State private var detail: ToolDetail?
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            Group {
                if let detail {
                    ScrollView { VStack(alignment: .leading, spacing: 18) { section("Arguments", detail.args, detail.argsTruncated); section(detail.isError ? "Error" : "Result", detail.result, detail.resultTruncated) }.padding() }
                } else if let error { ContentUnavailableView("Couldn’t load tool", systemImage: "exclamationmark.triangle", description: Text(error)) }
                else { ProgressView("Loading tool…") }
            }
            .navigationTitle(event.name ?? "Tool").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }.presentationDetents([.medium, .large]).task { do { detail = try await APIClient(baseURL: baseURL).toolDetail(agentID: agentID, eventIndex: event.idx) } catch { self.error = error.localizedDescription } }
    }
    private func section(_ title: String, _ text: String, _ truncated: Bool) -> some View {
        VStack(alignment: .leading, spacing: 7) { HStack { Text(title).font(.headline); if truncated { Text("truncated").font(.caption2).foregroundStyle(.orange) } }; ScrollView(.horizontal, showsIndicators: true) { Text(text.isEmpty ? "—" : text).font(.system(.caption, design: .monospaced)).textSelection(.enabled).fixedSize(horizontal: true, vertical: false).padding(12) }.frame(maxWidth: .infinity, alignment: .leading).background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12)) }
    }
}

private struct LiveAssistantBubble: View {
    let partial: PartialAssistant
    let agentID: String
    let baseURL: URL
    let workspacePath: String
    var body: some View {
        HStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 8) {
                NativeMessageText(text: partial.text, baseURL: baseURL, workspacePath: workspacePath)
                HStack(spacing: 5) { ProgressView().controlSize(.mini); Text("Responding…").font(.caption2).foregroundStyle(.secondary) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 7)
            .textSelection(.enabled)
            Spacer(minLength: 0)
        }
    }
}

/// A bubble as wide as its content, at most three quarters of the column, at the trailing edge.
private struct TrailingBubbleLayout: Layout {
    private func bubble(_ width: CGFloat?) -> ProposedViewSize { .init(width: width.map { max(min($0, 260), $0 * 0.75) }, height: nil) }
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let child = subviews.first else { return .zero }
        let size = child.sizeThatFits(bubble(proposal.width))
        return CGSize(width: proposal.width ?? size.width, height: size.height)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: CGPoint(x: bounds.maxX, y: bounds.minY), anchor: .topTrailing, proposal: bubble(bounds.width))
    }
}

private struct EventBubble: View {
    let event: MobileEvent
    let agentID: String
    let baseURL: URL
    let workspacePath: String
    @State private var preview: ImagePreview?
    @State private var htmlHeight: CGFloat = 1
    @Environment(\.colorScheme) private var colorScheme
    private var isUser: Bool { event.type == "user" }
    private var imageAttachments: [EventAttachment] { event.attachments.filter { $0.contentType?.hasPrefix("image/") == true && $0.id != nil } }
    private var otherAttachments: [EventAttachment] { event.attachments.filter { $0.contentType?.hasPrefix("image/") != true } }

    var body: some View {
        if isUser { TrailingBubbleLayout { row } } else { row }
    }

    private var row: some View {
        HStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 7) {
                if isUser, let author = event.author {
                    Text(author.name)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(userTextColor.opacity(0.9))
                }
                if !isUser, let html = event.html, html.contains("<svg") || html.contains("<img") {
                    InlineHTMLView(html: html, height: $htmlHeight).frame(height: htmlHeight)
                } else if let text = event.text, !text.isEmpty {
                    NativeMessageText(text: text, foreground: isUser ? userTextColor : nil, baseURL: baseURL, workspacePath: workspacePath, mentions: event.mentions ?? [], fillsWidth: !isUser)
                }
                if !imageAttachments.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 7) {
                            ForEach(Array(imageAttachments.enumerated()), id: \.offset) { _, attachment in
                                if let url = attachmentURL(attachment) {
                                    Button { preview = ImagePreview(url: url, name: attachment.name ?? "Photo") } label: {
                                        AuthenticatedRemoteImage(url: url) { image, failed in
                                            if let image { Image(uiImage: image).resizable().scaledToFill() }
                                            else if failed { Image(systemName: "photo.badge.exclamationmark").foregroundStyle(.secondary) }
                                            else { ProgressView() }
                                        }
                                        .frame(width: 112, height: 84).background(Color.primary.opacity(0.06)).clipShape(RoundedRectangle(cornerRadius: 11))
                                    }.buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    .frame(maxWidth: CGFloat(imageAttachments.count) * 119 - 7)
                }
                ForEach(Array(otherAttachments.enumerated()), id: \.offset) { _, attachment in Label(attachment.name ?? "Attachment", systemImage: "paperclip").font(.caption) }
            }
            .frame(maxWidth: isUser ? nil : .infinity, alignment: .leading)
            .padding(.horizontal, isUser ? 12 : 0).padding(.vertical, isUser ? 9 : 7)
            .background(isUser ? userBubbleColor : Color.clear, in: RoundedRectangle(cornerRadius: 17, style: .continuous))
            .foregroundStyle(isUser ? userTextColor : (event.type == "error" ? Color.red : Color.primary)).textSelection(.enabled)
            if isUser, let author = event.author {
                AuthorAvatar(author: author)
            }
            if !isUser { Spacer(minLength: 0) }
        }
        .sheet(item: $preview) { item in ImagePreviewSheet(item: item) }
    }

    private var userBubbleColor: Color {
        colorScheme == .dark
            ? Color(red: 0.10, green: 0.22, blue: 0.38)
            : Color(red: 0.76, green: 0.87, blue: 1.0)
    }

    private var userTextColor: Color {
        colorScheme == .dark ? .white : Color(red: 0.04, green: 0.08, blue: 0.14)
    }

    private func attachmentURL(_ attachment: EventAttachment) -> URL? {
        guard let id = attachment.id else { return nil }
        return baseURL.appending(path: "attachments/\(agentID)/\(id)")
    }
}

private struct AuthorAvatar: View {
    let author: EventAuthor

    var body: some View {
        Group {
            if let value = author.picture, let url = URL(string: value), url.scheme == "https" {
                AuthenticatedRemoteImage(url: url) { image, failed in
                    if let image {
                        Image(uiImage: image).resizable().scaledToFill()
                    } else {
                        initials
                    }
                }
            } else {
                initials
            }
        }
        .frame(width: 32, height: 32)
        .clipShape(Circle())
        .accessibilityLabel(author.name)
    }

    private var initials: some View {
        Text(author.initials)
            .font(.caption2.weight(.bold))
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(hue: Double(author.hue) / 360, saturation: 0.58, brightness: 0.72))
    }
}

private struct ImagePreview: Identifiable { let id = UUID(); let url: URL; let name: String }
private struct ImagePreviewSheet: View {
    let item: ImagePreview
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            ZoomableRemoteImage(url: item.url).background(.black).ignoresSafeArea(edges: .bottom)
                .navigationTitle(item.name).navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}
private struct ZoomableRemoteImage: View {
    let url: URL
    @State private var scale: CGFloat = 1
    var body: some View {
        AuthenticatedRemoteImage(url: url) { image, failed in
            if let image { Image(uiImage: image).resizable().scaledToFit().scaleEffect(scale).gesture(MagnifyGesture().onChanged { scale = max(1, min(5, $0.magnification)) }) }
            else if failed { ContentUnavailableView("Couldn’t load image", systemImage: "photo.badge.exclamationmark") }
            else { ProgressView().tint(.white) }
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}


private func linkifiedMarkdown(_ source: String) -> String {
    guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return source }
    let fullRange = NSRange(source.startIndex..<source.endIndex, in: source)
    let protectedPatterns = [
        #"(?ms)^\s*(```|~~~)[^\n]*\n.*?^\s*\1\s*$"#,
        #"`+[^`\n]*`+"#,
        #"!?\[[^\]\n]*\]\([^\n)]*\)"#,
        #"<https?://[^>]+>"#,
        #"(?i)(?:href|src)\s*=\s*[\"'][^\"']+[\"']"#,
    ]
    let protectedRanges = protectedPatterns.flatMap { pattern -> [NSRange] in
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
        return regex.matches(in: source, range: fullRange).map(\.range)
    }
    var replacements: [(NSRange, String)] = []
    detector.enumerateMatches(in: source, range: fullRange) { match, _, _ in
        guard let match, let url = match.url,
              let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
              !protectedRanges.contains(where: { NSIntersectionRange($0, match.range).length > 0 }),
              let range = Range(match.range, in: source) else { return }
        let label = String(source[range])
        replacements.append((match.range, "[\(label)](<\(url.absoluteString)>)"))
    }
    guard !replacements.isEmpty else { return source }
    let result = NSMutableString(string: source)
    for (range, replacement) in replacements.reversed() { result.replaceCharacters(in: range, with: replacement) }
    return result as String
}


private struct AgentCanvasWebView: View {
    let baseURL: URL
    let agentID: String
    let revision: UUID
    /// One tab by id: the page follows its own changes, so it is not reloaded on every Canvas revision.
    var itemID: Int? = nil
    @Binding var command: WebNavigationCommand?
    @Binding var isLoading: Bool
    @Binding var canGoBack: Bool
    @Binding var canGoForward: Bool

    private var urlString: String {
        let page = baseURL.appending(path: "canvas/\(agentID)/mobile").absoluteString + "?presentation=sidebar"
        if let itemID { return "\(page)&item=\(itemID)" }
        return "\(page)&nativeRevision=\(revision.uuidString)"
    }

    var body: some View {
        HyperWebView(urlString: urlString, authenticatedBaseURL: baseURL, command: command, isLoading: $isLoading, canGoBack: $canGoBack, canGoForward: $canGoForward)
    }
}

private struct AgentCanvasSurface: View {
    let baseURL: URL
    let agentID: String
    @ObservedObject var events: CanvasEventBridge
    let chatsVisible: Binding<Bool>?
    let expanded: Bool
    let onToggleExpanded: () -> Void
    let onClose: () -> Void
    @State private var isLoading = true
    @State private var canGoBack = false
    @State private var canGoForward = false
    @State private var command: WebNavigationCommand?

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                if let chatsVisible {
                    canvasControl("sidebar.left", label: chatsVisible.wrappedValue ? "Hide chats" : "Show chats") { chatsVisible.wrappedValue.toggle() }
                }
                canvasControl("chevron.left", label: "Previous Canvas", disabled: !events.canSelectPrevious) {
                    events.selectPrevious(baseURL: baseURL, agentID: agentID)
                }
                canvasControl("chevron.right", label: "Next Canvas", disabled: !events.canSelectNext) {
                    events.selectNext(baseURL: baseURL, agentID: agentID)
                }
                Text(events.tabs.first { $0.id == events.activeTabID }?.title ?? "Canvas").font(.subheadline.weight(.medium)).lineLimit(1)
                Spacer(minLength: 0)
                if isLoading { ProgressView().controlSize(.small) }
                canvasControl(expanded ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right", label: expanded ? "Exit full screen" : "Full screen", action: onToggleExpanded)
                canvasControl("xmark", label: "Close Canvas", action: onClose)
            }
            .padding(.horizontal, 10)
            .frame(height: 44)
            .background(.bar)
            Divider()
            AgentCanvasWebView(baseURL: baseURL, agentID: agentID, revision: events.revision, command: $command, isLoading: $isLoading, canGoBack: $canGoBack, canGoForward: $canGoForward)
        }
        .background(Color(.systemBackground))
    }
    private func canvasControl(_ systemName: String, label: String, disabled: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HeaderIcon(systemName)
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .opacity(disabled ? 0.35 : 1)
        .accessibilityLabel(label)
    }


}


/// One size and weight for every icon in the chat and Canvas headers.
private struct HeaderIcon: View {
    static let font = Font.system(size: 17, weight: .medium)
    let name: String
    init(_ name: String) { self.name = name }
    var body: some View {
        Image(systemName: name).font(Self.font).frame(width: 36, height: 36).contentShape(Rectangle())
    }
}

private struct CanvasSheetTarget: Identifiable {
    let id = UUID()
    /// Tab to open at once; nil starts from the list.
    let itemID: Int?
}

/// "The agent showed this on the Canvas": one line in the chat that opens the page.
private struct CanvasChip: View {
    let canvas: EventCanvas
    /// This page is on the panel beside the chat right now.
    let isOpen: Bool
    let open: () -> Void
    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: CanvasTab.icon(for: canvas.kind))
                    .font(.system(size: 18, weight: .medium)).foregroundStyle(.tint)
                    .frame(width: 42, height: 42)
                    .background(.tint.opacity(0.12), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(canvas.title).font(.subheadline.weight(.semibold)).lineLimit(2).multilineTextAlignment(.leading)
                    Text(CanvasTab.typeName(for: canvas.kind) + (isOpen ? " · Open" : ""))
                        .font(.caption).foregroundStyle(isOpen ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                }
                Spacer(minLength: 8)
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
            }
            .padding(.leading, 8).padding(.trailing, 14).padding(.vertical, 8)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(isOpen ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.primary.opacity(0.08)), lineWidth: isOpen ? 1.5 : 0.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .frame(maxWidth: 380)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityLabel("Canvas: \(canvas.title)")
        .accessibilityAddTraits(isOpen ? .isSelected : [])
    }
}

/// The Canvas on iPhone: a list of pages and one page at a time, in a sheet over the chat.
private struct AgentCanvasView: View {
    let baseURL: URL
    let agentID: String
    @ObservedObject var events: CanvasEventBridge
    let initialItemID: Int?
    @Environment(\.dismiss) private var dismiss
    @State private var path: [Int]

    init(baseURL: URL, agentID: String, events: CanvasEventBridge, initialItemID: Int?) {
        self.baseURL = baseURL
        self.agentID = agentID
        self.events = events
        self.initialItemID = initialItemID
        _path = State(initialValue: initialItemID.map { [$0] } ?? [])
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if !events.tabs.isEmpty { Section("Open") { rows(events.tabs) } }
                if !events.closedTabs.isEmpty { Section("Recently closed") { rows(events.closedTabs) } }
            }
            .overlay { if events.tabs.isEmpty && events.closedTabs.isEmpty { ContentUnavailableView("Canvas is empty", systemImage: "rectangle.on.rectangle") } }
            .navigationTitle("Canvas")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .navigationDestination(for: Int.self) { itemID in
                AgentCanvasPage(baseURL: baseURL, agentID: agentID, events: events, itemID: itemID) { dismiss() }
            }
        }
    }

    private func rows(_ tabs: [CanvasTab]) -> some View {
        ForEach(tabs) { tab in
            NavigationLink(value: tab.id) { Label(tab.title, systemImage: tab.icon).lineLimit(2) }
        }
    }
}

private struct AgentCanvasPage: View {
    let baseURL: URL
    let agentID: String
    @ObservedObject var events: CanvasEventBridge
    let itemID: Int
    let onDone: () -> Void
    @State private var isReady = false
    @State private var failed = false
    @State private var isLoading = true
    @State private var canGoBack = false
    @State private var canGoForward = false
    @State private var command: WebNavigationCommand?

    private var title: String { (events.tabs + events.closedTabs).first { $0.id == itemID }?.title ?? "Canvas" }

    var body: some View {
        Group {
            if failed {
                ContentUnavailableView("Page unavailable", systemImage: "rectangle.on.rectangle.slash", description: Text("It was removed from the Canvas or the server did not answer."))
            } else if isReady {
                AgentCanvasWebView(baseURL: baseURL, agentID: agentID, revision: events.revision, itemID: events.opensTabsByID ? itemID : nil, command: $command, isLoading: $isLoading, canGoBack: $canGoBack, canGoForward: $canGoForward)
                    .ignoresSafeArea(edges: .bottom)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if isReady && isLoading { ProgressView().controlSize(.small) }
                else if isReady { Button { command = .init(action: .reload) } label: { Image(systemName: "arrow.clockwise") }.accessibilityLabel("Reload") }
                Button("Done", action: onDone)
            }
        }
        .task {
            guard !isReady else { return }
            if await events.open(itemID, sharing: false, baseURL: baseURL, agentID: agentID) { isReady = true } else { failed = true }
        }
    }
}


private struct LocalFilePreview: Identifiable {
    let path: String
    var id: String { path }
    var title: String { URL(fileURLWithPath: path).lastPathComponent }
}

private struct LocalFilePreviewSheet: View {
    let file: LocalFilePreview
    let baseURL: URL
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @State private var isLoading = true
    @State private var canGoBack = false
    @State private var canGoForward = false
    @State private var command: WebNavigationCommand?

    private var urlString: String {
        let encoded = file.path.split(separator: "/").map {
            String($0).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? String($0)
        }.joined(separator: "/")
        return baseURL.appending(path: "files/embed/\(encoded)").absoluteString
    }

    var body: some View {
        NavigationStack {
            HyperWebView(urlString: urlString, authenticatedBaseURL: baseURL, command: command, isLoading: $isLoading, canGoBack: $canGoBack, canGoForward: $canGoForward)
                .navigationTitle(file.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                    ToolbarItemGroup(placement: .bottomBar) {
                        Button { command = .init(action: .back) } label: { Image(systemName: "chevron.backward") }.disabled(!canGoBack)
                        Button { command = .init(action: .forward) } label: { Image(systemName: "chevron.forward") }.disabled(!canGoForward)
                        Spacer()
                        if isLoading { ProgressView().controlSize(.small) }
                        Button { command = .init(action: .reload) } label: { Image(systemName: "arrow.clockwise") }
                    }
                }
        }
        .clipShape(RoundedRectangle(cornerRadius: horizontalSizeClass == .regular ? 20 : 0, style: .continuous))
        .shadow(color: .black.opacity(horizontalSizeClass == .regular ? 0.22 : 0), radius: 24)
        .padding(horizontalSizeClass == .regular ? 18 : 0)
        .background(Color.black.opacity(horizontalSizeClass == .regular ? 0.16 : 0).ignoresSafeArea())
    }
}

private func localFilePreview(for url: URL, baseURL: URL, workspacePath: String) -> LocalFilePreview? {
    let path: String?
    if url.isFileURL {
        path = url.standardizedFileURL.path
    } else if url.scheme == nil {
        let raw = url.path.removingPercentEncoding ?? url.path
        path = raw.hasPrefix("/") ? raw : URL(fileURLWithPath: workspacePath, isDirectory: true).appendingPathComponent(raw).standardized.path
    } else if ["http", "https"].contains(url.scheme?.lowercased() ?? ""), url.host == baseURL.host {
        if url.path == "/files/raw" {
            path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "path" })?.value
        } else if let prefix = ["/files/absolute/", "/files/embed/"].first(where: { url.path.hasPrefix($0) }) {
            path = "/" + String(url.path.dropFirst(prefix.count)).removingPercentEncoding!
        } else {
            path = nil
        }
    } else {
        path = nil
    }
    guard let path else { return nil }
    return LocalFilePreview(path: path)
}


private func mentionLinkedMarkdown(_ source: String, known: Set<String>) -> String {
    let fullRange = NSRange(source.startIndex..<source.endIndex, in: source)
    let protectedPatterns = [
        #"(?ms)^\s*(```|~~~)[^\n]*\n.*?^\s*\1\s*$"#,
        #"`+[^`\n]*`+"#,
        #"!?\[[^\]\n]*\]\([^\n)]*\)"#,
        #"<[^>]+>"#,
        #"(?i)(?:href|src)\s*=\s*[\"'][^\"']+[\"']"#,
    ]
    let protectedRanges = protectedPatterns.flatMap { pattern -> [NSRange] in
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
        return regex.matches(in: source, range: fullRange).map(\.range)
    }
    guard let regex = try? NSRegularExpression(pattern: #"(^|[^\w@.\/-])@([a-z0-9][a-z0-9-]{0,63})(?![\w-])"#, options: [.caseInsensitive]) else { return source }
    var replacements: [(NSRange, String)] = []
    for match in regex.matches(in: source, range: fullRange) {
        let idRange = match.range(at: 2)
        let atRange = NSRange(location: idRange.location - 1, length: idRange.length + 1)
        guard !protectedRanges.contains(where: { NSIntersectionRange($0, atRange).length > 0 }),
              let range = Range(idRange, in: source) else { continue }
        let id = String(source[range])
        guard known.contains(id.lowercased()) else { continue }
        replacements.append((atRange, "[@\(id)](hyper-mention://\(id))"))
    }
    guard !replacements.isEmpty else { return source }
    let result = NSMutableString(string: source)
    for (range, replacement) in replacements.reversed() { result.replaceCharacters(in: range, with: replacement) }
    return result as String
}


private struct NativeMessageText: View {
    let text: String
    var foreground: Color? = nil
    var baseURL: URL? = nil
    var workspacePath: String = ""
    var mentions: [String] = []
    var fillsWidth = true
    @State private var localFile: LocalFilePreview?

    var body: some View {
        Markdown(
            linkifiedMarkdown(mentionLinkedMarkdown(text, known: Set(mentions.map { $0.lowercased() }))),
            baseURL: workspacePath.isEmpty ? nil : URL(fileURLWithPath: workspacePath, isDirectory: true),
            imageBaseURL: workspacePath.isEmpty ? nil : URL(fileURLWithPath: workspacePath, isDirectory: true)
        )
            .markdownTheme(.hyperChat)
            .markdownImageProvider(HyperMarkdownImageProvider(baseURL: baseURL ?? URL(string: "https://invalid.local")!, workspacePath: workspacePath))
            .markdownTextStyle { ForegroundColor(foreground ?? .primary) }
            .textSelection(.enabled)
            .frame(maxWidth: fillsWidth ? .infinity : nil, alignment: .leading)
            .environment(\.openURL, OpenURLAction { url in
                if url.scheme == "hyper-mention" { return .handled }
                guard let baseURL, let file = localFilePreview(for: url, baseURL: baseURL, workspacePath: workspacePath) else { return .systemAction }
                localFile = file
                return .handled
            })
            .fullScreenCover(item: $localFile) { file in
                if let baseURL { LocalFilePreviewSheet(file: file, baseURL: baseURL) }
            }
    }
}
private struct ErrorBanner: View { let message: String; var body: some View { Label(message, systemImage: "exclamationmark.triangle.fill").font(.caption).foregroundStyle(.white).frame(maxWidth: .infinity).padding(8).background(.red) } }
