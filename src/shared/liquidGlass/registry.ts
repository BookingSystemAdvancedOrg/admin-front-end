import type { LiquidGlassOptions } from './engine'

/**
 * Every glass surface in admin, by CSS selector (the engine tags matching
 * elements with data-glass, also ones React or the update notice add later).
 *
 * over: 'content'  the surface floats over scrolling content (menus, sticky
 *                  bars, tooltips): Chromium bends the real content, WebKit
 *                  shows flat glass (tint, rim, RGB edge; no lens, no blur).
 * on: 'scrim'      a dialog over a scrim: the mirrored wallpaper is dimmed.
 *
 * Not glass on purpose: receipts (.auth-card, .stat-tile) are opaque white
 * paper; scrims (.modal-overlay, .palette-backdrop, .tab-detail-scrim,
 * .booqy-curtain) are a plain tint; sticky table header cells are a solid
 * tint (dozens of lenses per table would cost too much).
 */
const content = (selector: string) => ({ selector, over: 'content' as const })
const scrim = (selector: string) => ({ selector, on: 'scrim' as const })

export const ADMIN_GLASS: NonNullable<LiquidGlassOptions['registry']> = {
  panel: ['.admin-main', '.help-panel', '.layout-prep', '.bq-card--glass', '.bq-glass'],
  bar: [
    '.admin-sidebar',
    '.admin-topbar',
    '.admin-mobilebar',
    '.role-notice',
    '.dpa-banner',
    '.auth-logo',
    content('.bq-dock'),
    content('.bq-bar--stuck'),
    content('.modal-actions--pinned'),
    content('.to-menu-bar'),
    content('.to-sendbar'),
    content('.sk-filterbar'),
    content('.editor-toolbar'),
    content('.connection-notice'),
  ],
  pop: [
    scrim('.palette'),
    scrim('.modal'),
    scrim('.tab-detail'),
    scrim('.to-sheet'),
    scrim('.bq-more'),
    scrim('.lightbox'),
    content('.info-tooltip-panel'),
    content('.row-menu-list'),
    content('.b-select-pop'),
    content('.date-cal'),
    content('.chart-tip'),
    content('.bg-menu'),
    content('.stree-results'),
    content('.guide-bubble'),
    content('.shortcut-sheet'),
    content('.context-menu'),
    content('.booqy-update'),
    content('.booqy-updated'),
  ],
  control: [
    content("[data-glide='track']"),
    content("[data-bq-glide='track']"),
    content('.compact-select'),
    content('.sk-filters .sk-export.btn'),
    content('.help-launcher'),
    content('.lightbox-close'),
  ],
}
