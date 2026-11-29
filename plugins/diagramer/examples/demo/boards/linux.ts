/** Linux subsystems: user space, the system call boundary, the kernel subsystems and the hardware they drive. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const sk = ctx.fns.diagramer.sketch;

    const apps = sk.box({ id: "apps", label: "Приложения", note: "bash · nginx · postgres · браузер" });
    const libc = sk.box({ id: "libc", label: "glibc / musl", note: "open(), read(), malloc(), socket()" });
    const init = sk.box({ id: "init", label: "systemd", note: "PID 1, сервисы, журналы" });
    const user = sk.zone({ id: "user", title: "Пространство пользователя", child: sk.row({ gap: 40, children: [apps, libc, init] }) });

    const syscalls = sk.box({ id: "syscalls", label: "Интерфейс системных вызовов", note: "~400 вызовов: read, write, mmap, clone, ioctl…", tone: "blue" });

    const sched = sk.box({ id: "sched", label: "Процессы и планировщик", note: "fork/clone, EEVDF, сигналы", tone: "blue" });
    const mm = sk.box({ id: "mm", label: "Память", note: "виртуальная память, страницы, swap", tone: "blue" });
    const vfs = sk.box({ id: "vfs", label: "VFS", note: "единый интерфейс к файлам", tone: "blue" });
    const net = sk.box({ id: "net", label: "Сеть", note: "сокеты, TCP/IP, netfilter", tone: "blue" });
    const ipc = sk.box({ id: "ipc", label: "IPC", note: "pipe, futex, shm, eventfd", tone: "blue" });
    const sec = sk.box({ id: "sec", label: "Изоляция и защита", note: "namespaces, cgroups, LSM", tone: "blue" });

    const fs = sk.box({ id: "fs", label: "Файловые системы", note: "ext4, xfs, btrfs, procfs", tone: "purple" });
    const pageCache = sk.box({ id: "pageCache", label: "Page cache", note: "кэш файлов в RAM", tone: "purple" });
    const block = sk.box({ id: "block", label: "Блочный слой", note: "очереди I/O, планировщик дисков", tone: "purple" });
    const netdev = sk.box({ id: "netdev", label: "Сетевые устройства", note: "драйверы NIC, очереди пакетов", tone: "purple" });

    const kernel = sk.zone({ id: "kernel", title: "Ядро Linux", tone: "blue", child: sk.row({ gap: 28, children: [
        sk.column({ gap: 36, children: [sched, ipc, sec] }),
        sk.column({ gap: 36, children: [mm, pageCache] }),
        sk.column({ gap: 36, children: [vfs, fs, block] }),
        sk.column({ gap: 36, children: [net, netdev] }),
    ] }) });

    const drivers = sk.box({ id: "drivers", label: "Драйверы устройств и arch/", note: "прерывания, DMA, код под x86 · arm64", tone: "neutral" });

    const cpu = sk.box({ id: "cpu", label: "CPU", tone: "green" });
    const ram = sk.box({ id: "ram", label: "RAM", tone: "green" });
    const disk = sk.box({ id: "disk", label: "Диски", note: "NVMe · SSD", tone: "green" });
    const nic = sk.box({ id: "nic", label: "Сетевая карта", tone: "green" });
    const hw = sk.zone({ id: "hw", title: "Железо", tone: "green", child: sk.row({ gap: 60, children: [cpu, ram, disk, nic] }) });

    const root = sk.column({ gap: 44, children: [user, syscalls, kernel, drivers, hw] });

    const arrows = [
        sk.arrow({ from: apps, to: libc }),
        sk.arrow({ from: libc, to: syscalls, label: "syscall" }),
        sk.arrow({ from: syscalls, to: kernel }),
        sk.arrow({ from: mm, to: pageCache }),
        sk.arrow({ from: vfs, to: fs }),
        sk.arrow({ from: fs, to: block, label: "bio" }),
        sk.arrow({ from: net, to: netdev, label: "пакеты" }),
        sk.arrow({ from: kernel, to: drivers }),
        sk.arrow({ from: drivers, to: hw }),
    ];

    return d.board({ title: "Подсистемы Linux", body: await sk.render({ sheet: d.id, root, arrows, theme: "ibm" }) });
}
