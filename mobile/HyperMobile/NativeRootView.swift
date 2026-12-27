import SwiftUI
import AuthenticationServices

private enum PhoneNavigationMode: String, Hashable {
    case recent
    case projects
}

struct NativeRootView: View {
    @EnvironmentObject private var servers: ServerProfileStore
    @EnvironmentObject private var sessions: MultiServerSessionCoordinator
    @StateObject private var store = AgentListStore()
    @StateObject private var discovery = HyperMeshDiscovery.shared
    @StateObject private var mentionStore = MentionInboxStore()
    @State private var showingSettings = false
    @State private var showingServers = false
    @State private var showingHealth = false
    @State private var showingWeb = false
    @State private var showingNewAgent = false
    @State private var createdAgentToOpen: AgentSummary?
    @State private var showingMentions = false
    @State private var mentionDestination: MentionChatDestination?
    @State private var query = ""
    @State private var navigationMode = PhoneNavigationMode.recent
    @State private var expandedProjectIDs: Set<String> = []
    @State private var newAgentProjectID = ""
    @State private var needsLogin = false
    @State private var loginPassword = ""
    @State private var loginError: String?
    @State private var isLoggingIn = false
    @State private var sso = MobileSSO()
    @State private var authUser: APIClient.AuthUser?
    @State private var showingLogoutConfirmation = false

    @State private var pendingDelete: AgentSummary?
    private var baseURL: URL? { servers.selectedURL }
    private var selectedWorkspace: ServerWorkspaceSnapshot { sessions.workspace(for: servers.selectedID) }
    private var projectSections: [(id: String, title: String, agents: [AgentSummary])] {
        let grouped = Dictionary(grouping: filtered) { $0.projectId ?? "" }
        var sections = selectedWorkspace.projects.map { project in
            (id: project.id, title: project.title, agents: grouped[project.id] ?? [])
        }
        if !(grouped[""] ?? []).isEmpty || sections.isEmpty {
            sections.append((id: "", title: "Misc", agents: grouped[""] ?? []))
        }
        return sections
    }
    /// The server owns the order: pinned first, then by last message.
    private var filtered: [AgentSummary] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return selectedWorkspace.agents.filter {
            q.isEmpty || $0.title.lowercased().contains(q) || $0.id.lowercased().contains(q) || $0.workspaceDir.lowercased().contains(q)
        }
    }

    var body: some View {
        NavigationStack {
            ZStack {
                Color(.systemBackground).ignoresSafeArea()
                if selectedWorkspace.isLoading && selectedWorkspace.agents.isEmpty {
                    ProgressView("Connecting…")
                } else if let error = selectedWorkspace.error, selectedWorkspace.agents.isEmpty {
                    ContentUnavailableView("Can’t connect", systemImage: "wifi.exclamationmark", description: Text(error))
                } else {
                    VStack(spacing: 0) {
                        Picker("Navigation", selection: $navigationMode) {
                            Text("Recent").tag(PhoneNavigationMode.recent)
                            Text("Projects").tag(PhoneNavigationMode.projects)
                        }
                        .pickerStyle(.segmented)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)

                        List {
                            if navigationMode == .recent {
                                ForEach(filtered) { agent in
                                    agentRow(agent)
                                }
                            } else {
                                ForEach(projectSections, id: \.id) { section in
                                    Section {
                                        DisclosureGroup(isExpanded: Binding(
                                            get: { expandedProjectIDs.contains(section.id) },
                                            set: { expanded in
                                                if expanded { expandedProjectIDs.insert(section.id) }
                                                else { expandedProjectIDs.remove(section.id) }
                                            }
                                        )) {
                                            Button {
                                                newAgentProjectID = section.id
                                                showingNewAgent = true
                                            } label: {
                                                Label("New agent", systemImage: "plus.circle")
                                            }
                                            .buttonStyle(.plain)
                                            .foregroundStyle(.tint)

                                            ForEach(section.agents) { agent in
                                                agentRow(agent)
                                            }
                                            if section.agents.isEmpty {
                                                Text("No chats").foregroundStyle(.secondary)
                                            }
                                        } label: {
                                            HStack {
                                                Text(section.title).font(.headline)
                                                Spacer()
                                                Text("\(section.agents.count)").foregroundStyle(.secondary)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        .listStyle(.plain)
                        .scrollContentBackground(.hidden)
                        .refreshable { await refreshSelected() }
                    }
                }
            }
            .navigationTitle("Chats · \(servers.selectedProfile.name)")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search chats")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    ServerSwitcherMenu { showingServers = true }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    MentionInboxButton(unread: mentionStore.unread) { showingMentions = true }
                }

                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        if let baseURL {
                            NavigationLink { NewsReaderView(baseURL: baseURL) } label: { Label("News", systemImage: "newspaper") }
                        }
                        Button("Open Hyper", systemImage: "safari") { showingWeb = true }
                        Button("Health Sync", systemImage: "heart.text.square") { showingHealth = true }
                        Divider()
                        Button("Manage servers", systemImage: "server.rack") { showingServers = true }
                        Button("Connection", systemImage: "gearshape") { showingSettings = true }
                        if let authUser { Text(authUser.name) }
                        Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) { showingLogoutConfirmation = true }
                    } label: { Image(systemName: "ellipsis.circle") }
                    .accessibilityLabel("More")
                }
                ToolbarItem(placement: .primaryAction) {
                    Button { newAgentProjectID = ""; showingNewAgent = true } label: { Image(systemName: "square.and.pencil") }
                        .accessibilityLabel("New chat")
                }
            }
            .navigationDestination(for: AgentSummary.self) { agent in
                if let baseURL {
                    NativeChatView(agent: agent, baseURL: baseURL, profileID: servers.selectedID, onRead: { Task { await refreshSelected() } }, onNextUnread: { openNextUnread(after: agent.id) })
                        .id(agent.id)
                }
            }
        }
        .task { sessions.activate(profiles: servers.profiles, serverStore: servers); switchServer() }
        .task(id: servers.selectedID) { if let baseURL { await mentionStore.monitor(baseURL: baseURL) } }
        .onChange(of: servers.profiles) { _, profiles in sessions.activate(profiles: profiles, serverStore: servers) }
        .onChange(of: selectedWorkspace.agents) { _, agents in store.agents = agents }
        .onChange(of: selectedWorkspace.error) { _, error in store.error = error }
        .onChange(of: query) { _, value in MobileStateCache.shared.updateListState(profileID: servers.selectedID, folder: nil, query: value) }
        .onChange(of: createdAgentToOpen?.id) { _, value in MobileStateCache.shared.updateSelection(profileID: servers.selectedID, agentID: value) }
        .onDisappear { store.stopRefreshing() }
        .onChange(of: servers.selectedID) { _, _ in needsLogin = false; switchServer() }
        .onChange(of: servers.auth(for: servers.selectedID).status) { _, _ in needsLogin = shouldRequireLogin }
        .navigationDestination(item: $createdAgentToOpen) { agent in
            if let baseURL { NativeChatView(agent: agent, baseURL: baseURL, profileID: servers.selectedID, onRead: { Task { await refreshSelected() } }, onNextUnread: { openNextUnread(after: agent.id) }).id(agent.id) }
        }
        .navigationDestination(item: $mentionDestination) { destination in
            NativeChatView(agent: destination.agent, baseURL: servers.selectedURL!, profileID: servers.selectedID, targetMessageIdx: destination.messageIdx, onRead: { Task { await refreshSelected(); await mentionStore.load(baseURL: servers.selectedURL!, showLoading: false) } }, onNextUnread: { openNextUnread(after: destination.agent.id) })
                .id(destination.id)
        }
        .sheet(isPresented: $showingMentions) { if let baseURL { MentionInboxView(store: mentionStore, baseURL: baseURL, select: openMention) } }

        .sheet(isPresented: $showingNewAgent) { if let baseURL { NewAgentView(baseURL: baseURL, initialProjectID: newAgentProjectID) { created in showingNewAgent = false; openCreatedAgent(created) } } }
        .sheet(isPresented: $showingHealth) { if let healthURL = servers.trustedHealthURL { HealthSyncView(baseURL: healthURL, serverName: servers.trustedHealthProfile.name) } }
        .sheet(isPresented: $showingSettings) { ServerProfilesView() }
        .sheet(isPresented: $showingServers) { ServerProfilesView() }
        .sheet(isPresented: $showingWeb) { NavigationStack { HyperWebViewScreen(urlString: servers.selectedProfile.url) } }
        .sheet(isPresented: $needsLogin) {
            NativeLoginView(password: $loginPassword, error: loginError, isLoading: isLoggingIn, sso: { signInWithSSO() }) { login() }
        }
        .confirmationDialog("Sign out of Hyper?", isPresented: $showingLogoutConfirmation, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) { logout() }
            Button("Cancel", role: .cancel) { }
        }

        .alert("Delete this chat?", isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } })) {
            Button("Cancel", role: .cancel) { pendingDelete = nil }
            Button("Delete", role: .destructive) { if let agent = pendingDelete { delete(agent) }; pendingDelete = nil }
        } message: { Text("The transcript and attachments will be permanently removed.") }
    }

    @ViewBuilder private func agentRow(_ agent: AgentSummary) -> some View {
        ZStack {
            AgentRow(agent: agent)
            NavigationLink(value: agent) { EmptyView() }.opacity(0)
        }
        .listRowSeparator(.visible)
        .listRowSeparatorTint(Color.primary.opacity(0.12))
        .alignmentGuide(.listRowSeparatorLeading) { _ in 50 }
        .listRowInsets(EdgeInsets(top: 1, leading: 16, bottom: 1, trailing: 16))
        .listRowSpacing(0)
        .agentRowActions(agent, pin: { pin(agent, !agent.pinned) }, archive: { archive(agent) }, delete: { pendingDelete = agent })
    }

    private func openMention(_ mention: MobileMention) {
        guard let baseURL else { return }
        showingMentions = false
        Task {
            var agent = selectedWorkspace.agents.first { $0.id == mention.agentId }
            if agent == nil { agent = try? await APIClient(baseURL: baseURL).agent(id: mention.agentId).summary }
            guard let agent else { return }
            mentionDestination = MentionChatDestination(mentionID: mention.id, agent: agent, messageIdx: mention.messageIdx)
        }
    }


    private func openNextUnread(after currentID: String) {
        Task {
            await refreshSelected()
            let unread = filtered.filter { $0.unread > 0 && $0.id != currentID }
            guard let next = unread.first else { UINotificationFeedbackGenerator().notificationOccurred(.warning); return }
            createdAgentToOpen = next
        }
    }

    private func openCreatedAgent(_ created: CreatedAgent) {
        Task {
            await refreshSelected()
            if let agent = store.agents.first(where: { $0.id == created.id }) { createdAgentToOpen = agent }
        }
    }

    private func refreshSelected() async {
        await sessions.refresh(profile: servers.selectedProfile, serverStore: servers)
        let snapshot = sessions.workspace(for: servers.selectedID)
        store.agents = snapshot.agents
        store.error = snapshot.error
        authUser = authUserFromSnapshot()
        needsLogin = shouldRequireLogin
    }
    private func login() {
        guard let baseURL, !loginPassword.isEmpty else { return }
        isLoggingIn = true; loginError = nil
        Task { do { try await APIClient(baseURL: baseURL).login(password: loginPassword); loginPassword = ""; needsLogin = false; sessions.resume(profile: servers.selectedProfile, serverStore: servers); await refreshSelected() } catch { loginError = error.localizedDescription }; isLoggingIn = false }
    }
    private func signInWithSSO() { guard let baseURL else { return }; isLoggingIn = true; loginError = nil; Task { do { try await sso.signIn(baseURL: baseURL); needsLogin = false; sessions.resume(profile: servers.selectedProfile, serverStore: servers); await refreshSelected() } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin { } catch { loginError = error.localizedDescription }; isLoggingIn = false } }
    private func logout() { guard let baseURL else { return }; let profileID = servers.selectedID; Task { do { try await APIClient(baseURL: baseURL).logout(); ServerSessionPool.shared.clear(baseURL: baseURL); servers.markSignedOut(profileID); sessions.remove(profileID: profileID); sessions.activate(profiles: servers.profiles, serverStore: servers); store.stopRefreshing(); store.agents = []; authUser = nil; loginPassword = ""; loginError = nil; needsLogin = true } catch { loginError = error.localizedDescription } } }
    private func switchServer() { store.stopRefreshing(); let cached = MobileStateCache.shared.server(servers.selectedID); let snapshot = sessions.workspace(for: servers.selectedID); query = cached.query; createdAgentToOpen = cached.selectedAgentID.flatMap { id in snapshot.agents.first { $0.id == id } }; loginPassword = ""; loginError = nil; store.agents = snapshot.agents; store.error = snapshot.error; authUser = authUserFromSnapshot(); needsLogin = shouldRequireLogin; sessions.resume(profile: servers.selectedProfile, serverStore: servers, refreshImmediately: false); Task { await sessions.refresh(profile: servers.selectedProfile, serverStore: servers, showLoading: snapshot.agents.isEmpty) } }
    private var shouldRequireLogin: Bool {
        servers.auth(for: servers.selectedID).status == .signInRequired && discovery.reachability(for: baseURL) != .noAccess
    }

    private func authUserFromSnapshot() -> APIClient.AuthUser? { let auth = servers.auth(for: servers.selectedID); guard auth.status == .authenticated else { return nil }; return APIClient.AuthUser(id: auth.userID, name: auth.userName ?? "Signed in", email: auth.userEmail, role: auth.role ?? "user") }
    private func pin(_ agent: AgentSummary, _ pinned: Bool) { guard let baseURL else { return }; Task { await store.setPinned(agent, pinned: pinned, baseURL: baseURL); await refreshSelected() } }
    private func archive(_ agent: AgentSummary) { guard let baseURL else { return }; Task { do { _ = try await APIClient(baseURL: baseURL).archiveAgent(agentID: agent.id); await refreshSelected() } catch { store.error = error.localizedDescription } } }
    private func delete(_ agent: AgentSummary) { guard let baseURL else { return }; Task { do { _ = try await APIClient(baseURL: baseURL).deleteAgent(agentID: agent.id); await refreshSelected() } catch { store.error = error.localizedDescription } } }
}

struct AgentRow: View {
    let agent: AgentSummary
    private var folder: String { URL(fileURLWithPath: agent.workspaceDir).lastPathComponent }
    private var place: String { agent.projectTitle ?? (folder.isEmpty ? "No workspace" : folder) }
    private var isUnread: Bool { agent.unread > 0 || (agent.mentions ?? 0) > 0 }
    private var initial: String { String(agent.title.first { $0.isLetter || $0.isNumber } ?? "#").uppercased() }

    /// "Project · start of the last message"; only the project on servers without previews.
    private var detail: Text {
        let project = Text(place).fontWeight(.medium)
        guard let preview = agent.preview else { return project }
        return project + Text(" · " + (preview.role == "user" ? "You: " : "") + preview.text)
    }

    private var time: String {
        guard agent.updatedAt > 0 else { return "" }
        let date = Date(timeIntervalSince1970: agent.updatedAt / 1000)
        if Calendar.current.isDateInToday(date) { return date.formatted(date: .omitted, time: .shortened) }
        if Date().timeIntervalSince(date) < 6 * 86_400 { return date.formatted(.dateTime.weekday(.abbreviated)) }
        return date.formatted(.dateTime.day().month(.abbreviated))
    }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            ZStack {
                Circle().fill(ProjectColor.color(for: agent.id).gradient).frame(width: 38, height: 38)
                if agent.isRunning {
                    TimelineView(.animation(minimumInterval: 0.35)) { timeline in
                        let phase = Int(timeline.date.timeIntervalSinceReferenceDate * 3) % 3
                        HStack(spacing: 3) { ForEach(0..<3, id: \.self) { index in Circle().fill(.white).frame(width: 5, height: 5).opacity(index == phase ? 1 : 0.45) } }
                    }
                    .accessibilityLabel("Running")
                } else {
                    Text(initial).font(.headline.weight(.semibold)).foregroundStyle(.white)
                }
            }
            .padding(.top, 2)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    Text(agent.title).font(.callout.weight(isUnread ? .bold : .medium)).lineLimit(1)
                    Spacer(minLength: 4)
                    if agent.pinned { Image(systemName: "pin.fill").font(.caption2).foregroundStyle(.secondary).accessibilityLabel("Pinned") }
                    Text(time).font(.caption).foregroundStyle(isUnread ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary)).lineLimit(1).fixedSize()
                }
                HStack(alignment: .top, spacing: 6) {
                    detail.font(.caption).foregroundStyle(isUnread ? .primary : .secondary).lineLimit(2)
                    Spacer(minLength: 0)
                    if let mentions = agent.mentions, mentions > 0 {
                        Label("\(mentions)", systemImage: "at")
                            .labelStyle(.titleAndIcon)
                            .font(.caption2.bold()).foregroundStyle(.white)
                            .padding(.horizontal, 6).frame(minHeight: 18).background(.orange, in: Capsule())
                            .accessibilityLabel("\(mentions) unread mentions")
                    } else if agent.unread > 0 {
                        Circle().fill(.tint).frame(width: 9, height: 9).padding(.top, 4).accessibilityLabel("Unread")
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }
}

private enum ProjectColor {
    static let palette: [Color] = [.blue, .indigo, .purple, .pink, .orange, .teal, .cyan, .mint, .brown]
    static func color(for workspace: String) -> Color {
        var hash: UInt64 = 1469598103934665603
        for byte in workspace.utf8 { hash = (hash ^ UInt64(byte)) &* 1099511628211 }
        return palette[Int(hash % UInt64(palette.count))]
    }
}

struct NativeLoginView: View {
    @Binding var password: String; let error: String?; let isLoading: Bool; var sso: (() -> Void)? = nil; let submit: () -> Void; @FocusState private var focused: Bool
    var body: some View { VStack(spacing: 18) { Spacer(); Image(systemName: "lock.shield.fill").font(.system(size: 46)).foregroundStyle(.indigo); Text("Sign in").font(.title2.bold()); if let sso { Button("Sign in with Hypermesh", action: sso).buttonStyle(.borderedProminent).controlSize(.large).disabled(isLoading); Text("or").font(.caption).foregroundStyle(.secondary) }; SecureField("Password", text: $password).onSubmit(submit).focused($focused).padding(14).background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14)); if let error { Text(error).font(.caption).foregroundStyle(.red) }; Button("Sign in with password", action: submit).buttonStyle(.bordered).controlSize(.large).disabled(password.isEmpty || isLoading); Spacer() }.padding(24).background(DotLoginBackground()).task { if sso == nil { focused = true } } }
}
struct DotLoginBackground: View { var body: some View { Color(.systemGroupedBackground).overlay(Canvas { context, size in var path = Path(); for y in stride(from: 8.0, to: size.height, by: 16) { for x in stride(from: 8.0, to: size.width, by: 16) { path.addEllipse(in: .init(x: x-1, y: y-1, width: 2, height: 2)) } }; context.fill(path, with: .color(.secondary.opacity(0.13))) }).ignoresSafeArea() } }
struct NativeSettingsView: View { @Binding var serverURL: String; let connected: () -> Void; @State private var draft: String; @Environment(\.dismiss) private var dismiss; init(serverURL: Binding<String>, connected: @escaping () -> Void) { _serverURL = serverURL; self.connected = connected; _draft = State(initialValue: serverURL.wrappedValue) }; var body: some View { NavigationStack { Form { TextField("Server", text: $draft).textInputAutocapitalization(.never).autocorrectionDisabled(); Button("Connect") { serverURL = draft; connected(); dismiss() } }.navigationTitle("Connection").toolbar { Button("Cancel") { dismiss() } } } } }

extension View {
    /// Swipes and the long-press menu of a chat row, the same on iPhone and iPad.
    func agentRowActions(_ agent: AgentSummary, pin: @escaping () -> Void, archive: @escaping () -> Void, delete: @escaping () -> Void) -> some View {
        let pinLabel = Label(agent.pinned ? "Unpin" : "Pin", systemImage: agent.pinned ? "pin.slash" : "pin")
        return self
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                Button(role: .destructive, action: delete) { Label("Delete", systemImage: "trash") }
                Button(action: archive) { Label("Archive", systemImage: "archivebox") }.tint(.orange)
            }
            .swipeActions(edge: .leading) { Button(action: pin) { pinLabel }.tint(.orange) }
            .contextMenu {
                Button(action: pin) { pinLabel }
                Button(action: archive) { Label("Archive", systemImage: "archivebox") }
                Divider()
                Button(role: .destructive, action: delete) { Label("Delete", systemImage: "trash") }
            }
    }
}
