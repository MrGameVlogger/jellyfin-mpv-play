import Cocoa

class AboutWindowController: NSWindowController {
    private var iconView: NSImageView!
    convenience init() {
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 420, height: 350),
            styleMask: [.titled, .closable],
            backing: .buffered,
            defer: false
        )
        window.title = "About Jellyfin MPV Play"
        window.center()
        window.isReleasedWhenClosed = false
        self.init(window: window)
        setupUI()
    }

    override func showWindow(_ sender: Any?) {
        super.showWindow(sender)
        updateIconForAppearance()
        window?.makeKeyAndOrderFront(nil)
    }

    // Pick light/dark icon from the CURRENT appearance at every show — the
    // window is cached (isReleasedWhenClosed = false), so an init-time choice
    // would stay stale when the system appearance changes.
    private func updateIconForAppearance() {
        guard let imageView = iconView else { return }
        let isDark = window?.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        let iconFilename = isDark ? "icon-dark.svg" : "icon-light.svg"
        let iconPath = ((Bundle.main.resourcePath ?? "") as NSString).appendingPathComponent(iconFilename)
        imageView.image = NSImage(contentsOfFile: iconPath) ?? NSApp.applicationIconImage ?? NSImage(named: "AppIcon")
    }

    private func setupUI() {
        guard let contentView = window?.contentView else { return }

        iconView = NSImageView(frame: NSRect(x: 180, y: 275, width: 60, height: 60))
        iconView.imageScaling = .scaleProportionallyUpOrDown
        contentView.addSubview(iconView)
        updateIconForAppearance()

        let title = NSTextField(labelWithString: "Jellyfin MPV Play")
        title.frame = NSRect(x: 0, y: 245, width: 420, height: 28)
        title.alignment = .center
        title.font = NSFont.boldSystemFont(ofSize: 20)
        contentView.addSubview(title)

        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "unknown"
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
        // The build number equals the version in release builds; showing it
        // only when it differs keeps the About line honest and uncluttered.
        let versionText = build == version ? "Version \(version)" : "Version \(version) (build \(build))"
        let versionLabel = NSTextField(labelWithString: versionText)
        versionLabel.frame = NSRect(x: 0, y: 223, width: 420, height: 18)
        versionLabel.alignment = .center
        versionLabel.font = NSFont.systemFont(ofSize: 13)
        versionLabel.textColor = .secondaryLabelColor
        contentView.addSubview(versionLabel)

        let separator = NSBox()
        separator.boxType = .separator
        separator.frame = NSRect(x: 40, y: 210, width: 340, height: 1)
        contentView.addSubview(separator)

        let desc = NSTextField(labelWithString: "Control MPV from Jellyfin's web interface.\nPlay movies and series with auto-resume,\nauto-play next episode, and your mpv configuration.")
        desc.frame = NSRect(x: 30, y: 155, width: 360, height: 48)
        desc.alignment = .center
        desc.font = NSFont.systemFont(ofSize: 12)
        desc.textColor = .secondaryLabelColor
        desc.maximumNumberOfLines = 3
        contentView.addSubview(desc)

        let features = "Native macOS menubar app  •  Bundled Node.js  •  Smart Resume"
        let featuresLabel = NSTextField(labelWithString: features)
        featuresLabel.frame = NSRect(x: 30, y: 135, width: 360, height: 18)
        featuresLabel.alignment = .center
        featuresLabel.font = NSFont.systemFont(ofSize: 11)
        featuresLabel.textColor = .tertiaryLabelColor
        contentView.addSubview(featuresLabel)

        let forkLabel = NSTextField(labelWithString: "Fork of JohnGlaus/Jellyfin_mpv_play")
        forkLabel.frame = NSRect(x: 0, y: 108, width: 420, height: 16)
        forkLabel.alignment = .center
        forkLabel.font = NSFont.systemFont(ofSize: 11)
        forkLabel.textColor = .tertiaryLabelColor
        contentView.addSubview(forkLabel)

        let linkButton = NSButton(title: "GitHub", target: self, action: #selector(openGitHub))
        linkButton.frame = NSRect(x: 120, y: 75, width: 70, height: 24)
        linkButton.bezelStyle = .inline
        linkButton.isBordered = false
        linkButton.focusRingType = .none
        linkButton.contentTintColor = .systemBlue
        contentView.addSubview(linkButton)

        let jellyfinButton = NSButton(title: "Jellyfin", target: self, action: #selector(openJellyfin))
        jellyfinButton.frame = NSRect(x: 190, y: 75, width: 70, height: 24)
        jellyfinButton.bezelStyle = .inline
        jellyfinButton.isBordered = false
        jellyfinButton.focusRingType = .none
        jellyfinButton.contentTintColor = .systemBlue
        contentView.addSubview(jellyfinButton)

        let mpvButton = NSButton(title: "MPV", target: self, action: #selector(openMpv))
        mpvButton.frame = NSRect(x: 260, y: 75, width: 50, height: 24)
        mpvButton.bezelStyle = .inline
        mpvButton.isBordered = false
        mpvButton.focusRingType = .none
        mpvButton.contentTintColor = .systemBlue
        contentView.addSubview(mpvButton)

        let separator2 = NSBox()
        separator2.boxType = .separator
        separator2.frame = NSRect(x: 40, y: 62, width: 340, height: 1)
        contentView.addSubview(separator2)

        let copyrightText = (Bundle.main.infoDictionary?["NSHumanReadableCopyright"] as? String) ?? "MIT License"
        let copyright = NSTextField(labelWithString: copyrightText)
        copyright.frame = NSRect(x: 0, y: 35, width: 420, height: 18)
        copyright.alignment = .center
        copyright.font = NSFont.systemFont(ofSize: 11)
        copyright.textColor = .quaternaryLabelColor
        contentView.addSubview(copyright)
    }

    @objc private func openGitHub() {
        if let url = URL(string: "https://github.com/MrGameVlogger/jellyfin-mpv-play") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func openJellyfin() {
        if let url = URL(string: "https://jellyfin.org") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func openMpv() {
        if let url = URL(string: "https://mpv.io") {
            NSWorkspace.shared.open(url)
        }
    }
}
