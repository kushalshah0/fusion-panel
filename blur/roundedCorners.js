import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import Cogl from 'gi://Cogl';

// GNOME 45/46 expose the hook on Shell, 47+ on Cogl
const FRAGMENT_HOOK = Shell.SnippetHook?.FRAGMENT ?? Cogl.SnippetHook.FRAGMENT;

const DECLARATIONS = `
uniform vec2 fp_size;
uniform float fp_radius;
`;

// Signed distance to a rounded rectangle, anti-aliased over one pixel
const CODE = `
vec2 fp_p = cogl_tex_coord_in[0].xy * fp_size;
vec2 fp_q = abs(fp_p - fp_size * 0.5) - (fp_size * 0.5 - vec2(fp_radius));
float fp_d = length(max(fp_q, 0.0)) + min(max(fp_q.x, fp_q.y), 0.0) - fp_radius;
cogl_color_out *= clamp(0.5 - fp_d, 0.0, 1.0);
`;

// Masks an actor to a rounded rectangle (Clutter can only clip to plain rectangles)
export const RoundedCornersEffect = GObject.registerClass(
class RoundedCornersEffect extends Shell.GLSLEffect {
    _init(radius = 0) {
        super._init();
        this._radius = radius;
    }

    setRadius(radius) {
        this._radius = radius;
        this.queue_repaint();
    }

    vfunc_build_pipeline() {
        this.add_glsl_snippet(FRAGMENT_HOOK, DECLARATIONS, CODE, false);
    }

    vfunc_paint_target(node, paintContext) {
        const actor = this.get_actor();
        if (actor) {
            const width = Math.max(actor.width, 1);
            const height = Math.max(actor.height, 1);
            const radius = Math.min(this._radius, width / 2, height / 2);
            this.set_uniform_float(this.get_uniform_location('fp_size'), 2, [width, height]);
            this.set_uniform_float(this.get_uniform_location('fp_radius'), 1, [radius]);
        }
        super.vfunc_paint_target(node, paintContext);
    }
});
