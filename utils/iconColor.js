import 'gi://GdkPixbuf';
import St from 'gi://St';

const _cache = new Map();

// Main colour of an app's icon as "r, g, b", or null if it can't be read
export function iconColor(app) {
    let id = app.get_id();
    if (!_cache.has(id)) {
        let color = null;
        try {
            color = extract(new St.IconTheme().lookup_by_gicon(app.get_icon(), 64, 0).load_icon());
        } catch (e) {
            // Icon can't be read: keep the normal indicator colour
        }
        _cache.set(id, color);
    }
    return _cache.get(id);
}

export function clearIconColors() {
    _cache.clear();
}

// The same colour dash-to-panel picks: the average, with vivid pixels counting
// more, at a fixed brightness and saturation (grey icons stay near white)
function extract(pixbuf) {
    let pixels = pixbuf.get_pixels();
    let stride = pixbuf.get_rowstride(), channels = pixbuf.get_n_channels();
    let sum = [0, 0, 0];

    for (let y = 0; y < pixbuf.get_height(); y++) {
        for (let x = 0; x < pixbuf.get_width(); x++) {
            let i = y * stride + x * channels;
            let rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
            let alpha = channels === 4 ? pixels[i + 3] : 255;
            let vivid = Math.max(...rgb) - Math.min(...rgb);
            let weight = 0.1 * 255 * 255 + 0.9 * alpha * vivid;
            rgb.forEach((c, n) => (sum[n] += c * weight));
        }
    }

    let max = Math.max(...sum), range = max - Math.min(...sum);
    let saturation = max ? range / max : 0;
    if (saturation > 0.15)
        saturation = 0.65;
    return sum.map(c => Math.round(
        255 * 0.9 * (1 - (range ? saturation * (max - c) / range : 0)))).join(', ');
}
