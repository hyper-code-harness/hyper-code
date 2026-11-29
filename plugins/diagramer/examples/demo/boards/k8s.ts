/** A Kubernetes Deployment from `kubectl apply` to running pods, drawn with diagramer.draw; all sizes are grid steps of 8 px. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const g = ctx.fns.diagramer.draw;
    const font = 15;

    // ── parts
    const card = (label: string, note: string | undefined, tone: types.diagramer.draw.Piece["tone"], id?: string) => g.chip({ label, note, tone, font, noteWidth: 18, id });
    const folder = (title: string, body: types.diagramer.draw.Piece, tone?: types.diagramer.draw.Piece["tone"], w?: number) => g.box({ title, body, font, tone, w });

    // ── who asks
    const dev = card("kubectl apply", "deployment.yaml", "neutral", "kubectl");

    // ── control plane
    const api = card("kube-apiserver", "единственный вход", "blue", "api");
    const etcd = g.drum({ label: "etcd", note: "желаемое состояние", id: "etcd" });
    const cm = card("controller-manager", "Deployment и ReplicaSet контроллеры", "blue", "cm");
    const sched = card("kube-scheduler", "выбирает узел для пода", "blue", "scheduler");
    const plane = folder("Control plane", g.row({ items: [g.row({ items: [etcd, api], gap: g.gap({ label: "хранит" }) }), cm, sched], gap: 4 }), "blue");

    // ── objects: the Deployment owns ReplicaSets, a rolling update moves pods from the old one to the new one
    const deploy = card("Deployment web", "replicas: 3\nimage: web:v2", "purple", "deployment");
    const rs2 = card("ReplicaSet v2", "3 / 3 пода", "purple", "rs2");
    const rs1 = card("ReplicaSet v1", "0 / 0 — старая версия", "neutral", "rs1");
    const objects = folder("Объекты API", g.tree({ parent: deploy, children: [rs2, rs1], gap: 3 }), "purple");

    // ── nodes: kubelet starts the pods the scheduler put there
    const pod = (n: number) => card(`pod web-${n}`, "web:v2", "green", `pod${n}`);
    const p1 = pod(1), p2 = pod(2), p3 = pod(3);
    const kubelet = (n: number) => card("kubelet", "запускает контейнеры", "neutral", `kubelet${n}`);
    const node = (n: number, pods: types.diagramer.draw.Piece[]) => folder(`node-${n}`, g.row({ items: [kubelet(n), ...pods], gap: 2 }), "green");
    const nodes = folder("Узлы", g.row({ items: [node(1, [p1, p2]), node(2, [p3])], gap: 3 }), "plain");

    // ── traffic in
    const users = card("пользователи", undefined, "yellow", "users");
    const ingress = card("Ingress", "web.example.com", "yellow", "ingress");
    const svc = card("Service web", "selector app=web", "yellow", "service");
    const traffic = g.row({ items: [users, ingress, svc], gap: 8 });

    // ── assembly: top to bottom; the traffic row is centred under the nodes
    const root = g.col({ items: [dev, plane, objects, nodes, traffic], gap: 6 });
    const L = g.layout({ root, hints: [
        g.align({ axis: "x", pieces: [api, dev] }),       // kubectl right above the API server
        g.align({ axis: "x", pieces: [cm, objects] }),    // the objects under their controllers
    ] });

    const wires = [
        g.link({ layout: L, from: dev, to: api, label: "POST Deployment" }),
        g.link({ layout: L, from: api, to: etcd, label: "хранит" }),
        g.link({ layout: L, from: cm, to: objects, label: "следит, создаёт" }),
        g.fan({ layout: L, from: deploy, to: [rs2, rs1], label: "rolling update" }),
        g.fan({ layout: L, from: rs2, to: [p1, p2, p3], label: "создаёт поды" }),
        g.link({ layout: L, from: sched, to: nodes, label: "назначает узел" }),
        g.link({ layout: L, from: users, to: ingress, label: "HTTPS" }),
        g.link({ layout: L, from: ingress, to: svc }),
        g.fan({ layout: L, from: svc, to: [p1, p2, p3], label: "балансирует", dashed: true }),
    ];

    const problems = g.check({ layout: L, wires, maxWidth: 175 });
    const note = problems.length ? `<pre style="color:#da1e28;font-size:12px;white-space:pre-wrap">${problems.map(p => "• " + p).join("\n").replace(/</g, "&lt;")}</pre>` : "";
    return d.board({ title: "Kubernetes · Deployment", body: g.render({ sheet: d.id, layout: L, wires }) + note });
}
