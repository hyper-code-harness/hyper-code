/** Lobby: check camera and mic before entering a room. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const body = `<div class="rm-center" style="width:420px">
<b ${id("room")}><i class='w-icon ph ph-speaker-high' aria-hidden='true'></i> Daily · 3 people now</b>
<div class="rm-preview" ${id("preview")}>Camera preview</div>
<div class="rm-ctrl"><span class="rm-btn" ${id("mic")}><i class='w-icon ph ph-microphone' aria-hidden='true'></i> Mic</span><span class="rm-btn" ${id("cam")}><i class='w-icon ph ph-video-camera' aria-hidden='true'></i> Camera</span><span class="rm-btn" ${id("devices")}><i class='w-icon ph ph-gear-six' aria-hidden='true'></i> Devices</span></div>
<div class="rm-btn pri" ${id("enter")} style="text-align:center">Join room</div>
</div>`;
    return d.parts.shell({ title: "Daily — before you join", active: "daily", body });
}
