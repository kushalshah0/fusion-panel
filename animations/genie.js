import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import Cogl from 'gi://Cogl';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { followChange } from '../blur/wholeRedraw.js';

const MINIMIZE_MS = 420;
const RESTORE_MS = 340;

// GNOME 45/46 expose the hook on Shell, 47+ on Cogl
const FRAGMENT_HOOK = Shell.SnippetHook?.FRAGMENT ?? Cogl.SnippetHook.FRAGMENT;

const DECLARATIONS = `
uniform vec4 fp_window; // x, y, width, height
uniform vec3 fp_dock;   // left, right, y
uniform vec2 fp_stage;  // how far the sides are bent, how far the window slid
`;

// Looks up which spot of the window shows at each pixel: the sides curve from
// the window to its place in the dock, and the window slides down between them
const CODE = `
vec2 fp_p = cogl_tex_coord_in[0].xy;
float fp_way = max(fp_dock.z - fp_window.y, 0.001);
float fp_s = smoothstep(0.0, 1.0, clamp((fp_p.y - fp_window.y) / fp_way, 0.0, 1.0)) * fp_stage.x;
float fp_l = mix(fp_window.x, fp_dock.x, fp_s);
float fp_r = mix(fp_window.x + fp_window.z, fp_dock.y, fp_s);
vec2 fp_uv = vec2((fp_p.x - fp_l) / max(fp_r - fp_l, 0.0001),
                  (fp_p.y - fp_window.y - fp_stage.y * fp_way) / fp_window.w);
if (fp_uv.x < 0.0 || fp_uv.x > 1.0 || fp_uv.y < 0.0 || fp_uv.y > 1.0 ||
    fp_p.y > mix(1.0, fp_dock.z, fp_stage.x))
    cogl_color_out = vec4(0.0);
else
    cogl_color_out = texture2D(cogl_sampler0, fp_window.xy + fp_uv * fp_window.zw);
`;

const smooth = t => {
    t = Math.min(Math.max(t, 0), 1);
    return t * t * (3 - 2 * t);
};

const GenieEffect = GObject.registerClass(
class FusionGenieEffect extends Shell.GLSLEffect {
    setShape(window, dock, stage) {
        this._shape = { fp_window: window, fp_dock: dock, fp_stage: stage };
        this.queue_repaint();
    }

    vfunc_build_pipeline() {
        this.add_glsl_snippet(FRAGMENT_HOOK, DECLARATIONS, CODE, false);
    }

    vfunc_paint_target(node, paintContext) {
        Object.entries(this._shape ?? {}).forEach(([name, values]) =>
            this.set_uniform_float(this.get_uniform_location(name), values.length, values));
        super.vfunc_paint_target(node, paintContext);
    }
});

/**
 * The macOS genie effect: pours a window into the dock, or back out of it.
 * It draws a stand-in for the window, which exists only while it moves.
 *
 * getTarget() gives { x, width, y } of the place in the dock, in screen pixels.
 * Returns a function that ends the effect at once; onDone is called either way.
 */
export function playGenie(windowActor, monitor, getTarget, { restore = false, onDone }) {
    let overlay = new Clutter.Actor({
        name: 'fusionGenie',
        x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height,
        clip_to_allocation: true,
    });
    let buffer = windowActor.meta_window.get_buffer_rect();
    overlay.add_child(new Clutter.Clone({
        source: windowActor,
        x: buffer.x - monitor.x, y: buffer.y - monitor.y,
        width: buffer.width, height: buffer.height,
    }));
    let effect = new GenieEffect();
    overlay.add_effect(effect);
    // Over the windows, behind the dock
    Main.layoutManager.uiGroup.insert_child_above(overlay, global.window_group);

    let shape = [(buffer.x - monitor.x) / monitor.width, (buffer.y - monitor.y) / monitor.height,
        buffer.width / monitor.width, buffer.height / monitor.height];
    let draw = t => {
        let { x, width, y } = getTarget();
        effect.setShape(shape, [
            (x - monitor.x) / monitor.width,
            (x + width - monitor.x) / monitor.width,
            (y - monitor.y) / monitor.height,
        ], [smooth(t / 0.45), smooth((t - 0.15) / 0.85)]);
    };

    let duration = restore ? RESTORE_MS : MINIMIZE_MS;
    followChange(duration);
    let timeline = new Clutter.Timeline({ actor: overlay, duration });
    let finished = false;
    let finish = () => {
        if (finished)
            return;
        finished = true;
        timeline.stop();
        windowActor.disconnect(destroyId);
        overlay.destroy();
        onDone?.();
    };
    let destroyId = windowActor.connect('destroy', finish);
    timeline.connect('new-frame', () => {
        let t = timeline.get_progress();
        draw(restore ? 1 - t : t);
    });
    timeline.connect('completed', finish);
    draw(restore ? 1 : 0);
    timeline.start();
    return finish;
}
