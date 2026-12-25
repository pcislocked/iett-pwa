import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const FORBIDDEN_LAZY_CHUNKS_RE =
  /(?:vendor-map|vendor-motion|useRouteRules|routeRulesEngine|StartupTracePanel)/

const STATIC_FORBIDDEN_IMPORT_RE =
  /\bimport\s*(?:[^"';()]*?\s*from\s*)?["'][^"']*(?:vendor-map|vendor-motion|useRouteRules|routeRulesEngine|StartupTracePanel)/

/**
 * Validate that Home's HTML shell and entry JS chunk do not eagerly preload or
 * statically import heavy lazy-route dependencies.
 *
 * @param {{ html: string; entryJs: string; entryRelPath?: string }} input
 */
export function assertHomeBundleIsolated({ html, entryJs, entryRelPath = 'index.js' }) {
  const tags = html.match(/<(?:script|link)\b[^>]*>/gi) ?? []
  for (const tag of tags) {
    if (/rel=["']modulepreload["']/i.test(tag) || /<script\b/i.test(tag)) {
      if (FORBIDDEN_LAZY_CHUNKS_RE.test(tag)) {
        throw new Error(`Home dist/index.html eagerly references forbidden lazy chunk in tag: ${tag}`)
      }
    }
  }

  if (STATIC_FORBIDDEN_IMPORT_RE.test(entryJs)) {
    throw new Error(
      `Home entry chunk (${entryRelPath}) contains a static ESM import to a forbidden lazy chunk`,
    )
  }
}

/**
 * Verify a built Vite `dist/` directory on disk. Fails hard if `dist/index.html`
 * or the referenced Home entry script is missing.
 *
 * @param {string} distDir
 */
export function verifyHomeBundle(distDir) {
  const indexHtmlPath = path.join(distDir, 'index.html')
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error(`Missing build output: ${indexHtmlPath} does not exist`)
  }

  const html = fs.readFileSync(indexHtmlPath, 'utf-8')
  const entryMatch = html.match(
    /<script[^>]*type=["']module["'][^>]*src=["'](\/assets\/index-[^"']+\.js)["']/i,
  )
  if (!entryMatch) {
    throw new Error(`Could not locate Home module entry <script> in ${indexHtmlPath}`)
  }

  const entryRelPath = entryMatch[1].replace(/^\//, '')
  const entryJsPath = path.join(distDir, entryRelPath)
  if (!fs.existsSync(entryJsPath)) {
    throw new Error(`Missing Home entry chunk on disk: ${entryJsPath}`)
  }

  const entryJs = fs.readFileSync(entryJsPath, 'utf-8')
  assertHomeBundleIsolated({ html, entryJs, entryRelPath })
}

const isDirectCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isDirectCli) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url))
  const defaultDistDir = path.resolve(scriptDir, '..', 'dist')
  const targetDistDir = process.argv[2] ? path.resolve(process.argv[2]) : defaultDistDir
  verifyHomeBundle(targetDistDir)
}
