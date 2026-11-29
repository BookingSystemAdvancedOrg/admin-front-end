// No CSS blur anywhere in the built app (owner 2026-11-29: real glass only,
// src/shared/liquidGlass).
//
// KNOWN DEBT: the vendored source vendor/booqy-brand-0.1.0.tgz is still
// frosted. dist/brand.css and dist/static/brand-static-0.1.0.css carry
// blur() in .bq-glass, .bq-card--glass, .glass-refract, the glide track,
// .bq-skel-block and an @supports probe, and dist/index.js exports
// installGlassFilter (an feGaussianBlur SVG filter). @booqy/brand 0.2.0
// (customer-front-end/packages/brand, unreleased) removes all of it; repack
// the tgz from that release and point package.json at it, then this plugin
// stays as a guard only. Until then two layers keep the blur out of dist/:
//
//  1. transform: removes every blur declaration and the @supports blocks
//     that test for blur from any @booqy/brand stylesheet before bundling.
//  2. generateBundle: fails the build if any emitted CSS still contains
//     blur(), or any emitted JS contains a Gaussian blur primitive or the
//     old #booqy-glass filter (e.g. brand CSS reached through another path,
//     the static stylesheet, or someone importing installGlassFilter).
//
// The app's own sources have none (src/glassGuard.test.ts).

const BLUR = /blur\(/

/** Removes blur declarations and blur @supports blocks from (minified or not) CSS. */
export function stripBlur(css) {
  let out = css
  // @supports conditions that probe for blur, with their whole block.
  out = out.replace(/@supports[^{]*blur\([^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
  // backdrop-filter / -webkit-backdrop-filter values with blur().
  out = out.replace(/(?:-webkit-)?backdrop-filter\s*:[^;{}]*blur\([^;{}]*(;|(?=\}))/g, '')
  // filter: blur() (not part of backdrop-filter).
  out = out.replace(/(^|[;{\s])filter\s*:[^;{}]*blur\([^;{}]*(;|(?=\}))/g, '$1')
  return out
}

export function hasBlur(css) {
  return BLUR.test(css.replace(/\/\*[\s\S]*?\*\//g, ''))
}

/** Names of emitted files that still frost: CSS with blur(), JS with a Gaussian blur or #booqy-glass. */
export function frostedOutputs(bundle) {
  const bad = []
  for (const [name, out] of Object.entries(bundle)) {
    if (out.type === 'asset' && name.endsWith('.css')) {
      const css = typeof out.source === 'string' ? out.source : new TextDecoder().decode(out.source)
      if (hasBlur(css)) bad.push(name)
    } else if (out.type === 'chunk' && /feGaussianBlur|booqy-glass['"]/.test(out.code)) bad.push(name)
  }
  return bad
}

export function noBlurPlugin() {
  return {
    name: 'booqy-no-blur',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0]
      if (!/[\\/](@booqy[\\/]brand|booqy-brand[^\\/]*)[\\/].*\.css$/.test(file)) return null
      if (!BLUR.test(code)) return null
      return { code: stripBlur(code), map: null }
    },
    generateBundle(_options, bundle) {
      const bad = frostedOutputs(bundle)
      if (bad.length) this.error(`CSS blur in the build (real glass only, scripts/no-blur.mjs): ${bad.join(', ')}`)
    },
  }
}
