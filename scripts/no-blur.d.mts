import type { Plugin } from 'vite'
export function stripBlur(css: string): string
export function hasBlur(css: string): boolean
export function frostedOutputs(bundle: Record<string, { type: 'asset'; source: string | Uint8Array } | { type: 'chunk'; code: string }>): string[]
export function noBlurPlugin(): Plugin
