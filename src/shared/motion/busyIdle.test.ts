import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// @booqy/brand 0.1.0 animerar strimmans våg även när den är dold.
it('the hidden busy bar runs no animation', () => {
  const style = document.createElement('style')
  const motion = readFileSync('src/shared/motion/motion.css', 'utf8')
  const rule = /[^{}]*\.bq-bar__wave[^{}]*\{[^}]*\}/.exec(motion.replace(/\/\*[\s\S]*?\*\//g, ''))?.[0] ?? ''
  style.textContent = `.bq-bar__wave { animation: 1.1s linear infinite bq-busy-wave }\n${rule}`
  document.head.appendChild(style)
  document.body.innerHTML = '<div class="bq-bar bq-bar--busy bq-bar--is-idle"><div class="bq-bar__wave"></div></div>'
  expect(getComputedStyle(document.querySelector('.bq-bar__wave')!).animation).toBe('none')
  document.body.innerHTML = '<div class="bq-bar bq-bar--busy bq-bar--is-busy"><div class="bq-bar__wave"></div></div>'
  expect(getComputedStyle(document.querySelector('.bq-bar__wave')!).animation).toContain('bq-busy-wave')
  style.remove()
})
