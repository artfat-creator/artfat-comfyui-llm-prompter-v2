// Artfat Refs Splitter -- canvas side.
// Shows only the connected inputs plus one free input (ref_1, ref_2 ... grow as you wire them), the
// same number of outputs, and paints the reference number on every wire leaving an output, so a
// reference fanned out to several conditioning nodes keeps its number in sight.
// Input N == output N == prompter reference N: the prompter numbers a `refs` wire by the trailing
// number of the input it lands on (orderedRefLinks in llm_prompter_v2.js), so the wire on ref_2
// carries <Image 2>.
import { app } from "../../scripts/app.js";

const NODE_TYPE = "ArtfatRefsSplitter";
const MAX = 10;
const NUM_RE = /^ref_(\d+)$/;

function isSplitter(node) {
    return !!node && (node.comfyClass === NODE_TYPE || node.type === NODE_TYPE);
}

function graphLink(graph, id) {
    if (!graph || id == null) return null;
    for (const links of [graph.links, graph._links]) {
        if (!links) continue;
        if (typeof links.get === "function") {
            const l = links.get(id) || links.get(String(id));
            if (l) return l;
        }
        const l = links[id] || links[String(id)];
        if (l) return l;
    }
    return null;
}

function refNum(slot) {
    const m = NUM_RE.exec(String((slot && slot.name) || ""));
    return m ? Number(m[1]) : 0;
}

// Keep inputs = connected + one free, outputs = one per connected input (at least 1).
function sync(node) {
    if (!node || node.__artfatSplitterSyncing) return;
    node.__artfatSplitterSyncing = true;
    try {
        const ins = node.inputs || [];
        let last = 0;
        for (const inp of ins) if (inp && inp.link != null) last = Math.max(last, refNum(inp));
        const wantIn = Math.min(MAX, last + 1);
        let wantOut = Math.max(1, last);
        // an output that still has wires keeps its place even if its input was unplugged
        (node.outputs || []).forEach((o) => {
            const n = refNum(o);
            if (n && Array.isArray(o.links) && o.links.length) wantOut = Math.max(wantOut, n);
        });
        wantOut = Math.min(MAX, wantOut);

        for (let i = (node.inputs || []).length - 1; i >= 0; i--) {
            const inp = node.inputs[i];
            if (refNum(inp) > wantIn && inp.link == null) node.removeInput(i);
        }
        for (let k = 1; k <= wantIn; k++) {
            if (!(node.inputs || []).some((s) => refNum(s) === k)) node.addInput(`ref_${k}`, "*");
        }
        for (let i = (node.outputs || []).length - 1; i >= 0; i--) {
            const out = node.outputs[i];
            const busy = Array.isArray(out.links) && out.links.length;
            if (refNum(out) > wantOut && !busy) node.removeOutput(i);
        }
        for (let k = 1; k <= wantOut; k++) {
            if (!(node.outputs || []).some((s) => refNum(s) === k)) node.addOutput(`ref_${k}`, "*");
        }
        for (const s of node.inputs || []) { const n = refNum(s); if (n) s.label = `ref ${n}`; }
        for (const s of node.outputs || []) { const n = refNum(s); if (n) s.label = `ref ${n}`; }
        const sz = node.computeSize ? node.computeSize() : null;
        if (sz && node.setSize) node.setSize([Math.max(node.size[0], sz[0]), sz[1]]);
        node.setDirtyCanvas && node.setDirtyCanvas(true, true);
    } finally {
        node.__artfatSplitterSyncing = false;
    }
}

// Paint the reference number on every wire that leaves a splitter output.
function drawNumbers(canvas, ctx) {
    const graph = (canvas && canvas.graph) || app.graph;
    if (!graph || !Array.isArray(graph._nodes)) return;
    if (((canvas.ds && canvas.ds.scale) || 1) < 0.6 || canvas.low_quality) return;
    const LG = globalThis.LiteGraph;
    if (LG && canvas.links_render_mode === LG.HIDDEN_LINK) return;
    for (const node of graph._nodes) {
        if (!isSplitter(node)) continue;
        for (const out of node.outputs || []) {
            const n = refNum(out);
            if (!n || !Array.isArray(out.links)) continue;
            for (const id of out.links) {
                const link = graphLink(graph, id);
                const pos = link && link._pos;
                if (!pos || !Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) continue;
                ctx.save();
                ctx.beginPath();
                ctx.arc(pos[0], pos[1], 7, 0, Math.PI * 2);
                ctx.fillStyle = link.color || "#64B5F6";
                ctx.fill();
                ctx.lineWidth = 1;
                ctx.strokeStyle = "rgba(0,0,0,0.55)";
                ctx.stroke();
                ctx.fillStyle = "#fff";
                ctx.font = "bold 9px sans-serif";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText(String(n), pos[0], pos[1] + 0.5);
                ctx.restore();
            }
        }
    }
}

// canvas.drawConnections is shared with the prompter and other packs: chain, never replace,
// guard with our own flag, paint after the original ran (that is when link._pos is fresh).
function patchCanvas() {
    const canvas = app.canvas;
    if (!canvas || typeof canvas.drawConnections !== "function") return false;
    if (canvas.__artfatSplitterPatched) return true;
    canvas.__artfatSplitterPatched = true;
    const original = canvas.drawConnections;
    canvas.drawConnections = function artfatSplitterDrawConnections(ctx) {
        const result = original ? original.apply(this, arguments) : undefined;
        try {
            const target = ctx || this.bgctx || this.ctx;
            if (target) drawNumbers(this, target);
        } catch (e) {}
        return result;
    };
    return true;
}

app.registerExtension({
    name: "artfat.refs_splitter",
    async setup() {
        try { patchCanvas(); } catch (e) {}
    },
    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== NODE_TYPE) return;
        const onCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const r = onCreated ? onCreated.apply(this, arguments) : undefined;
            try { patchCanvas(); } catch (e) {}
            setTimeout(() => sync(this), 0);
            return r;
        };
        const onConn = nodeType.prototype.onConnectionsChange;
        nodeType.prototype.onConnectionsChange = function () {
            const r = onConn ? onConn.apply(this, arguments) : undefined;
            setTimeout(() => sync(this), 0);
            return r;
        };
        const onConf = nodeType.prototype.onConfigure;
        nodeType.prototype.onConfigure = function () {
            const r = onConf ? onConf.apply(this, arguments) : undefined;
            setTimeout(() => sync(this), 0);
            return r;
        };
    },
});
