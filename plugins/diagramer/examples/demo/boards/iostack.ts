/** The Linux I/O Stack Diagram, v1.0 (2012-06-20, kernel 3.3) by Werner Fischer and Georg Schönberger, Thomas-Krenn, CC-BY-SA 3.0 — composed with diagramer.kit: parts are functions, sizes come from the text. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const k = ctx.fns.diagramer.kit({ fontSize: 15 });
    const { box, chip, row, col, wrap, text, space, place, under, link, wire, fan } = k;
    const small = 13;

    // ---- parts ----
    /** A group of modules: title at the top-left, chips flowing inside. */
    const group = (id: string, title: string, names: string[], tone: types.diagramer.sketch.Tone, width: number) =>
        box(title, { id, titleAlign: "start", body: wrap(names.map(n => chip(n, { tone, size: small })), { width, gap: 5 }) });
    const fsGroup = (id: string, title: string, names: string[], width = 150) => group(id, title, names, "green", width);
    const layer = (id: string, title: string, chips: types.diagramer.Shape) => box(title, { id, bold: true, body: chips });
    const chips = (names: string[], tone: types.diagramer.sketch.Tone, ids: string[] = []) =>
        row(names.map((n, i) => chip(n, { tone, id: ids[i] })), { gap: 6 });

    // ---- VFS with direct I/O and the page cache at its sides ----
    const vfs = box("VFS", { id: "vfs", tone: "plain", dashed: true, bold: true, round: 12, body: row([
        box("", { tone: "plain", body: row([
            fsGroup("blockFs", "block based FS", ["ext2", "ext3", "ext4", "xfs", "btrfs", "ifs", "iso9660", "gfs", "ocfs", "…"], 170),
            fsGroup("netFs", "Network FS", ["NFS", "coda", "smbfs", "…"], 110),
        ], { align: "start" }) }),
        box("", { tone: "plain", body: row([
            fsGroup("pseudoFs", "pseudo FS", ["proc", "sysfs", "pipefs", "futexfs", "usbfs", "…"], 140),
            fsGroup("specialFs", "special purpose FS", ["tmpfs", "ramfs", "devtmpfs"], 140),
        ], { align: "start" }) }),
    ], { gap: 14, align: "start" }) });
    const direct = box("direct I/O\n(O_DIRECT)", { id: "direct", w: 140, h: vfs.h });
    const cache = box("Page\nCache", { id: "cache", w: 140, h: vfs.h });

    const calls = ["read(2)", "write(2)", "open(2)", "stat(2)", "chmod(2)", "…"].map((s, i) => text(s, { id: `call${i}`, size: small, rotate: -90 }));
    const apps = box("Applications (Processes)", { id: "apps", w: vfs.w });
    const top = col([apps, row(calls, { gap: 44, align: "end" }), row([direct, vfs, cache], { gap: 36 })], { gap: 10 });

    // ---- Block I/O layer ----
    const stackable = box("optional stackable devices on top\nof “normal” block devices – work on bios", { id: "stackable", body: row([
        chip("mdraid", { tone: "blue" }), chip("device\nmapper", { tone: "blue" }), chip("drbd", { tone: "blue" }), chip("…", { tone: "blue" }),
    ], { gap: 12, align: "start" }) });
    const schedTitle = text("I/O Scheduler", { id: "schedTitle", bold: true });
    const scheduler = box("maps bios to requests", { id: "scheduler", body: chips(["cfq", "deadline", "noop"], "yellow") });
    const block = box("Block I/O Layer", { id: "block", tone: "plain", dashed: true, bold: true, round: 12, pad: 16,
        body: col([stackable, space(0, 46), schedTitle, scheduler], { gap: 6 }) });

    // ---- below the block layer: SCSI stack, virtio, fio, hooked-in drivers ----
    const dm = box("request-based\ndevice mapper targets", { id: "dm", body: chip("dm-multipath", { tone: "blue" }) });
    const upper = layer("upper", "SCSI upper layer", chips(["/dev/sda", "/dev/sdb", "…"], "blue"));
    const mid = box("SCSI mid layer", { id: "mid", bold: true, w: 180 });
    const ahci = box("", { id: "ahciGrp", tone: "plain", pad: 5, round: 12, body: chips(["ahci", "ata_piix", "…"], "purple") });
    const low = box("SCSI low layer", { id: "low", bold: true, body: col([
        chips(["libata", "megaraid sas", "aacraid", "qla2xxx", "lpfc", "iscsi_tcp", "…"], "purple", ["libata", "megaraid", "aacraid", "qla", "lpfc", "iscsi"]),
        ahci,
    ], { gap: 12, align: "start" }) });
    const transport = box("Transport Classes", { id: "transport", bold: true, body: col(
        ["scsi_transport_fc", "scsi_transport_sas", "scsi_transport_…"].map(n => chip(n, { tone: "purple", size: small })), { gap: 5, align: "start" }) });
    const sysfs = text("sysfs\n(transport attributes)", { id: "sysfs", size: small, muted: true });
    const vdCol = col([chip("/dev/vd*", { id: "vd", tone: "blue" }), space(0, 40), chip("virtio_blk", { id: "virtio", tone: "purple" })]);
    const fioCol = col([chip("/dev/fio*", { id: "fio", tone: "blue" }), space(0, 40), chip("iomemory-vsl", { id: "iomem", tone: "purple" })]);
    const hooked = box("hooked in Device Drivers\n(hook in similar like stacked\ndevices like mdraid/device mapper do)", { id: "hooked", tone: "plain", dashed: true, round: 12, size: small,
        body: col([
            row([col([chip("/dev/fio*", { tone: "blue" }), chip("iomemory-vsl", { id: "iomemHook", tone: "purple" })]),
                col([chip("/dev/rssd*", { tone: "blue" }), chip("mtip32xx", { id: "mtip", tone: "purple" })])], { gap: 30 }),
            col([chip("/dev/nvme#n#", { tone: "blue" }), chip("nvme", { id: "nvme", tone: "purple" })]),
        ], { gap: 14 }) });

    // Where things go: the SCSI column sets the rows, the rest hangs off its measurements.
    const g = 44, lowY = upper.h + g + mid.h + g;
    const left = Math.max(dm.w, transport.w) + 40, scsiX = left, sideX = scsiX + upper.w + 40;
    const lower = place([
        [dm, 0, 0],
        [sysfs, (transport.w - sysfs.w) / 2, lowY - sysfs.h - 34],
        [transport, 0, lowY],
        [upper, scsiX, 50],
        [mid, scsiX + (upper.w - mid.w) / 2, 50 + upper.h + g],
        [low, scsiX, 50 + lowY],
        [vdCol, sideX, 60],
        [fioCol, sideX + vdCol.w + 40, 60],
        [hooked, Math.max(scsiX + low.w + 40, sideX + vdCol.w + fioCol.w + 120), 0],
    ]);

    // Each device stands under the driver that talks to it.
    const hwNames: [string, string, string | null][] = [["hdd", "HDD", "ahciGrp.s@0.15"], ["ssd", "SSD", null], ["dvd", "DVD\ndrive", null], ["lsi", "LSI\nRAID", "megaraid.s"],
        ["adaptec", "Adaptec\nRAID", "aacraid.s"], ["qlogic", "Qlogic\nHBA", "qla.s"], ["emulex", "Emulex\nHBA", "lpfc.s"], ["hwMore", "…", null],
        ["fusion", "Fusion-io\nPCIe Card", "iomem.s"], ["nvmeDev", "nvme\ndevice", "nvme.s"], ["micron", "Micron\nPCIe Card", "mtip.s"]];
    const hw = box("", { id: "hw", body: col([under(hwNames.map(([id, n, a]) => [chip(n, { id, tone: "red", h: 46 }), a]), { w: lower.w, gap: 10 }), text("Physical devices", { bold: true, size: 18 })], { gap: 10 }) });

    const credit = text("The Linux I/O Stack Diagram (version 1.0, 2012-06-20) · thomas-krenn.com/en/oss/linux-io-stack-diagram.html\nCreated by Werner Fischer and Georg Schönberger · License: CC-BY-SA 3.0", { size: 11, muted: true, align: "start" });
    const root = col([col([top, block, lower], { gap: 40 }), hw, credit], { gap: 70, align: "start" });

    // ---- wires, by name ----
    const wires = [
        ...calls.map((_, i) => wire([`call${i}.e+(4,0) |- apps.s`, `call${i}.e+(4,0) |- vfs.n`])),
        link("apps.e@0.3", "cache.n@0.7", "-|", { label: "mmap (anonymous pages)", labelAt: "apps.e@0.3+(12,-6)" }),
        link("apps.e@0.75", "cache.n@0.35", "-|", { label: "malloc", labelAt: "apps.e@0.75+(12,16)" }),
        wire(["direct.e", "vfs.w"], { head: "none" }), wire(["vfs.e", "cache.w"], { head: "none" }),
        wire(["netFs.s", "netFs.s+(0,28)", "netFs.s+(40,28)"], { label: "network", labelAt: "netFs.s+(46,32)" }),
        link("direct.s", "block.w@0.3", "|-"),
        link("cache.s", "block.e@0.3", "|-", { label: "BIOs (Block I/O)", labelAt: "block.e@0.3+(20,-8)" }),
        wire(["stackable.w@0.7", "stackable.w@0.7+(-30,0)", "stackable.nw+(-30,-34)", "stackable.nw+(50,-34)", "stackable.nw+(50,0)"], { label: "stackable", labelAt: "stackable.nw+(-110,-30)" }),
        link("stackable.s", "schedTitle.n"),
        link("stackable.s+(0,22)", "hooked.n", "-|", { head: "end" }),
        fan("scheduler.s", ["dm.n", "upper.n", "vd.n", "fio.n"]),
        link("dm.s", "upper.w@0.6", "|-"),
        link("upper.s", "mid.n"), link("mid.s", "mid.s |- low.n"),
        link("vd.s", "virtio.n"), link("fio.s", "iomem.n"),
        link("transport.n", "sysfs.s"),
        link("transport.s", "low.w@0.75", "|-", { head: "both" }),
        link("libata.s", "ahciGrp.n@0.1"),
        ...["hdd", "ssd", "dvd"].map(t => link("ahciGrp.s", `${t}.n`)),
        ...([["megaraid", "lsi"], ["aacraid", "adaptec"], ["qla", "qlogic"], ["lpfc", "emulex"], ["iomem", "fusion"], ["iomemHook", "fusion"], ["nvme", "nvmeDev"], ["mtip", "micron"]] as const)
            .map(([a, b]) => link(`${a}.s`, `${b}.n`, "|-|", { mid: -1 })),
        wire(["iscsi.s", "iscsi.s+(0,60)", "iscsi.s+(30,60)"], { label: "network", labelAt: "iscsi.s+(36,64)" }),
    ];

    return d.board({ title: "The Linux I/O Stack Diagram · kernel 3.3", body: k.render({ sheet: d.id, root, wires }) });
}
