import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

struct AttachmentComposer: View {
    let initialText: String
    let baseURL: URL
    @Binding var attachments: [PendingAttachment]
    var focused: FocusState<Bool>.Binding
    let resetID: UUID
    let sending: Bool, running: Bool
    let injectText: String
    let injectEvery: Int
    let textChanged: (String) -> Void
    let send: (String) -> Void
    let stop: () -> Void
    @State private var text: String
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var draftSaveTask: Task<Void, Never>?

    init(initialText: String, baseURL: URL, attachments: Binding<[PendingAttachment]>, focused: FocusState<Bool>.Binding, resetID: UUID, sending: Bool, running: Bool, injectText: String, injectEvery: Int, textChanged: @escaping (String) -> Void, send: @escaping (String) -> Void, stop: @escaping () -> Void) {
        self.initialText = initialText
        self.baseURL = baseURL
        _attachments = attachments
        self.focused = focused
        self.resetID = resetID
        self.sending = sending
        self.running = running
        self.injectText = injectText
        self.injectEvery = injectEvery
        self.textChanged = textChanged
        self.send = send
        self.stop = stop
        _text = State(initialValue: initialText)
    }
    @State private var showingFiles = false
    @State private var showingPhotos = false
    @State private var showingCamera = false
    @State private var importError: String?

    @State private var mentionPeople: [MentionPerson] = []
    @State private var mentionResults: [MentionPerson] = []
    @State private var mentionStart: String.Index?
    @State private var loadingMentionPeople = false
    private var canSend: Bool { (!text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty) && !sending }

    var body: some View {
        VStack(spacing: 7) {
            if !mentionResults.isEmpty {
                VStack(spacing: 0) {
                    ForEach(mentionResults) { person in
                        Button { insertMention(person) } label: {
                            HStack(spacing: 10) {
                                MentionAvatar(person: person)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(person.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                                    Text("@\(person.id)\(person.email.map { " · \($0)" } ?? "")")
                                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                }
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 12).padding(.vertical, 8)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        if person.id != mentionResults.last?.id { Divider().padding(.leading, 48) }
                    }
                }
                .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.primary.opacity(0.08)))
                .padding(.horizontal, 10)
                .accessibilityLabel("Mention someone")
            }

            if !attachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(attachments) { attachment in
                            HStack(spacing: 6) {
                                if attachment.isImage, let image = UIImage(data: attachment.data) { Image(uiImage: image).resizable().scaledToFill().frame(width: 32, height: 32).clipShape(RoundedRectangle(cornerRadius: 7)) }
                                else { Image(systemName: "doc.fill").foregroundStyle(.secondary) }
                                Text(attachment.name).font(.caption).lineLimit(1).frame(maxWidth: 120)
                                Button { attachments.removeAll { $0.id == attachment.id } } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }
                            }.padding(6).background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 11))
                        }
                    }.padding(.horizontal, 10)
                }
            }
            HStack(alignment: .bottom, spacing: 4) {
                Menu {
                    Button { showingCamera = true } label: { Label("Take photo", systemImage: "camera") }
                        .disabled(!UIImagePickerController.isSourceTypeAvailable(.camera))
                    Button { showingPhotos = true } label: { Label("Photo library", systemImage: "photo.on.rectangle") }
                    Button { showingFiles = true } label: { Label("Choose file", systemImage: "folder") }
                } label: {
                    Image(systemName: "plus").font(.system(size: 18, weight: .medium)).foregroundStyle(Color.primary).frame(width: 38, height: 38).contentShape(Circle())
                }.accessibilityLabel("Add attachment")
                TextField("Message agent…", text: $text, axis: .vertical).id(resetID).lineLimit(1...6).focused(focused).padding(.horizontal, 4).padding(.vertical, 8)
                if running {
                    Button(action: stop) {
                        Circle().fill(Color(.tertiarySystemFill)).frame(width: 36, height: 36)
                            .overlay(Image(systemName: "stop.fill").font(.callout.weight(.semibold)).foregroundStyle(.primary))
                            .overlay(Circle().stroke(Color.primary.opacity(0.12), lineWidth: 0.5))
                            .overlay(RunningRing().padding(-3))
                            .padding(1)
                    }.padding(.trailing, 4).accessibilityLabel("Stop agent")
                }
                Button { submit() } label: { Circle().fill(canSend ? Color.accentColor : Color.secondary.opacity(0.35)).frame(width: 38, height: 38).overlay { if sending { ProgressView().tint(.white) } else { Image(systemName: "arrow.up").font(.headline.bold()).foregroundStyle(.white) } } }.disabled(!canSend)
            }
            .padding(5)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).stroke(Color.primary.opacity(0.09), lineWidth: 0.5))
            .shadow(color: .black.opacity(0.07), radius: 10, y: 3)
            .padding(.horizontal, 12)
            if !injectText.isEmpty {
                Text("↳ \(injectText)\(injectEvery > 1 ? " · every \(injectEvery) turns" : "")")
                    .font(.system(size: 9.5)).foregroundStyle(.secondary).lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 58)
                    .accessibilityLabel("Prompt inject: \(injectText)")
            }
            if let importError { Text(importError).font(.caption2).foregroundStyle(.red).padding(.horizontal) }
        }
        .padding(.top, 6).padding(.bottom, 10)
        .onChange(of: photoItems) { _, items in Task { await loadPhotos(items) } }
        .onChange(of: initialText) { _, value in
            guard value != text else { return }
            text = value
        }
        .onChange(of: text) { _, value in
            updateMentionSuggestions()
            draftSaveTask?.cancel()
            draftSaveTask = Task {
                try? await Task.sleep(for: .milliseconds(350))
                guard !Task.isCancelled else { return }
                textChanged(value)
            }
        }
        .onDisappear {
            draftSaveTask?.cancel()
            textChanged(text)
        }
        .photosPicker(isPresented: $showingPhotos, selection: $photoItems, maxSelectionCount: max(1, 10 - attachments.count), matching: .images)
        .fullScreenCover(isPresented: $showingCamera) {
            CameraPicker { result in
                switch result {
                case .success(let attachment): if attachment.data.count <= 25 * 1024 * 1024 { attachments.append(attachment) } else { importError = "Photo must be at most 25 MB" }
                case .failure(let error): importError = error.localizedDescription
                }
            }.ignoresSafeArea()
        }
        .fileImporter(isPresented: $showingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in loadFiles(result) }
    }


    private func submit() {
        let value = text
        draftSaveTask?.cancel()
        guard !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty else { return }
        // The composer owns its draft state so typing does not invalidate the whole timeline.
        // Clear that local state before handing the value to the parent; a failed send restores
        // `initialText`, while a successful send keeps the field empty.
        text = ""
        mentionStart = nil
        mentionResults = []
        send(value)
    }

    private func mentionQuery() -> (start: String.Index, query: String)? {
        guard let regex = try? NSRegularExpression(pattern: #"(^|[^\w@.\/-])@([a-z0-9-]{0,64})$"#, options: [.caseInsensitive]) else { return nil }
        let ns = text as NSString
        guard let match = regex.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return nil }
        let range = match.range(at: 2)
        guard range.location != NSNotFound, let swiftRange = Range(range, in: text),
              let at = text.index(swiftRange.lowerBound, offsetBy: -1, limitedBy: text.startIndex) else { return nil }
        return (at, String(text[swiftRange]).lowercased())
    }



    private func updateMentionSuggestions() {
        guard let mention = mentionQuery() else { mentionStart = nil; mentionResults = []; return }
        mentionStart = mention.start
        if mentionPeople.isEmpty && !loadingMentionPeople {
            loadingMentionPeople = true
            Task {
                mentionPeople = (try? await APIClient(baseURL: baseURL).mentionPeople()) ?? []
                loadingMentionPeople = false
                updateMentionSuggestions()
            }
            return
        }
        let query = mention.query
        mentionResults = mentionPeople.filter { person in
            guard !query.isEmpty else { return true }
            let words = [person.id, person.name, person.email ?? ""]
                .joined(separator: " ").lowercased().split(whereSeparator: { " @.-".contains($0) })
            return person.id.lowercased().hasPrefix(query) || words.contains(where: { $0.hasPrefix(query) })
        }.prefix(8).map { $0 }
    }

    private func insertMention(_ person: MentionPerson) {
        guard let start = mentionStart else { return }
        text.replaceSubrange(start..<text.endIndex, with: "@\(person.id) ")
        mentionStart = nil
        mentionResults = []
        focused.wrappedValue = true
    }

    private func loadPhotos(_ items: [PhotosPickerItem]) async {
        for item in items.prefix(max(0, 10 - attachments.count)) {
            guard let data = try? await item.loadTransferable(type: Data.self), data.count <= 25 * 1024 * 1024 else { importError = "Each attachment must be at most 25 MB"; continue }
            let type = item.supportedContentTypes.first?.preferredMIMEType ?? "image/jpeg"
            let ext = item.supportedContentTypes.first?.preferredFilenameExtension ?? "jpg"
            attachments.append(.init(id: UUID(), name: "photo-\(attachments.count + 1).\(ext)", contentType: type, data: data))
        }
        photoItems = []
    }

    private func loadFiles(_ result: Result<[URL], Error>) {
        do {
            for url in try result.get().prefix(max(0, 10 - attachments.count)) {
                let access = url.startAccessingSecurityScopedResource(); defer { if access { url.stopAccessingSecurityScopedResource() } }
                let data = try Data(contentsOf: url); guard data.count <= 25 * 1024 * 1024 else { throw NSError(domain: "Hyper", code: 1, userInfo: [NSLocalizedDescriptionKey: "Each attachment must be at most 25 MB"]) }
                let type = (try? url.resourceValues(forKeys: [.contentTypeKey]).contentType?.preferredMIMEType) ?? "application/octet-stream"
                attachments.append(.init(id: UUID(), name: url.lastPathComponent, contentType: type, data: data))
            }
        } catch { importError = error.localizedDescription }
    }
}

/// A turning arc around the stop button while the agent works, as in the web composer (.w-send-wrap[data-running]).
private struct RunningRing: View {
    @State private var turning = false
    var body: some View {
        Circle()
            .strokeBorder(AngularGradient(stops: [
                .init(color: .clear, location: 0),
                .init(color: .clear, location: 0.4),
                .init(color: .accentColor, location: 1),
            ], center: .center), lineWidth: 2.5)
            .rotationEffect(.degrees(turning ? 360 : 0))
            .animation(.linear(duration: 1).repeatForever(autoreverses: false), value: turning)
            .onAppear { turning = true }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}
