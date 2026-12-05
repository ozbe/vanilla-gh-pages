// How the reader looks, as the app's Reader Options menu sets it (`ReaderStyle.swift`): a theme,
// a typeface and a text size. Remembered in this browser, as the app remembers it on each device.

/// The app's themes (`ReaderTheme`). Automatic is the page's own colours, which follow light and
/// dark mode; the others are fixed, whatever the browser's appearance. Each is the app's palette.
export const THEMES = [
    { id: 'automatic', name: 'Automatic' },
    { id: 'light', name: 'Light', scheme: 'light', colors: {
        text: '#1C1C1E', secondary: '#6C6C70', tertiary: '#AEAEB2', fill: 'rgba(120, 120, 128, 0.12)',
        separator: 'rgba(60, 60, 67, 0.29)', background: '#FFFFFF', tint: '#0A6CDC', highlight: '#FFF0A8', row: '#FFFFFF',
    } },
    { id: 'sepia', name: 'Sepia', scheme: 'light', colors: {
        text: '#4B3A2A', secondary: '#6E5A45', tertiary: '#B3A18B', fill: 'rgba(91, 70, 54, 0.10)',
        separator: 'rgba(91, 70, 54, 0.25)', background: '#F4ECD8', tint: '#9A5B13', highlight: '#F5DE95', row: '#FAF4E6',
    } },
    // Automatic's dark colours (`Paper`), kept whatever the appearance.
    { id: 'cocoa', name: 'Cocoa', scheme: 'dark', colors: {
        text: '#EAE1D3', secondary: '#B2A694', tertiary: '#766A5A', fill: 'rgba(233, 220, 200, 0.12)',
        separator: 'rgba(233, 220, 200, 0.18)', background: '#1E1A16', tint: '#E0A458', highlight: '#4A3C12', row: '#2A241E',
    } },
    { id: 'dark', name: 'Dark', scheme: 'dark', colors: {
        text: '#E4E4E7', secondary: '#A1A1A8', tertiary: '#636368', fill: 'rgba(235, 235, 245, 0.14)',
        separator: 'rgba(84, 84, 88, 0.6)', background: '#1C1C1E', tint: '#4DA3FF', highlight: '#4A3C12', row: '#2C2C2E',
    } },
];

/// The app's typefaces (`ReaderFont`), each with what a browser without it falls back to.
export const FONTS = [
    { id: 'system', name: 'System', stack: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif' },
    { id: 'serif', name: 'Serif', stack: 'ui-serif, "New York", Georgia, serif' },
    { id: 'charter', name: 'Charter', stack: 'Charter, "Bitstream Charter", "Charis SIL", Georgia, serif' },
    { id: 'georgia', name: 'Georgia', stack: 'Georgia, serif' },
    { id: 'palatino', name: 'Palatino', stack: 'Palatino, "Palatino Linotype", "Book Antiqua", "URW Palladio L", serif' },
];

/// The sizes the menu offers (`ReaderStyle.scales`), multiplying the reader's usual size.
export const SCALES = [0.85, 1, 1.15, 1.3, 1.5, 1.75];

export const STANDARD = Object.freeze({ theme: 'automatic', font: 'system', scale: 1 });

/// A kept style, with anything missing or no longer offered read as its default.
export function readStyle(value) {
    const v = value && typeof value === 'object' ? value : {};
    return {
        theme: THEMES.some((t) => t.id === v.theme) ? v.theme : STANDARD.theme,
        font: FONTS.some((f) => f.id === v.font) ? v.font : STANDARD.font,
        scale: SCALES.includes(v.scale) ? v.scale : STANDARD.scale,
    };
}

export function isStandard(style) {
    return style.theme === STANDARD.theme && style.font === STANDARD.font && style.scale === STANDARD.scale;
}

/// One step up or down the sizes, stopping at the ends (`ReaderSettings.stepSize`).
export function stepScale(scale, direction) {
    const index = SCALES.indexOf(scale);
    if (index < 0) return 1;
    return SCALES[Math.min(Math.max(index + direction, 0), SCALES.length - 1)];
}

/// The CSS custom properties the reader pane takes for a style: a fixed theme's colours (none for
/// Automatic, which keeps the page's), the typeface and the size.
export function styleProperties(style) {
    const theme = THEMES.find((t) => t.id === style.theme);
    const font = FONTS.find((f) => f.id === style.font) ?? FONTS[0];
    const properties = { '--reader-font': font.stack, '--reader-scale': String(style.scale) };
    if (theme?.colors) {
        const c = theme.colors;
        Object.assign(properties, {
            '--background': c.background, '--row': c.row, '--text': c.text, '--secondary': c.secondary,
            '--tertiary': c.tertiary, '--fill': c.fill, '--separator': c.separator, '--tint': c.tint,
            '--on-tint': c.background, '--highlight': c.highlight,
        });
    }
    return { properties, scheme: theme?.scheme ?? null };
}

/// Every property `styleProperties` can set, to clear those a new style doesn't.
export const STYLE_PROPERTIES = ['--reader-font', '--reader-scale', '--background', '--row', '--text', '--secondary',
    '--tertiary', '--fill', '--separator', '--tint', '--on-tint', '--highlight'];
