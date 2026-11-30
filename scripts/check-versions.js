// Checks that the schema package version, the Android APP_VERSION_NAME and the CHANGELOG agree, and
// that a release tag (`1.2.0` or `v1.2.0`) names the same version. Usage: node scripts/check-versions.js [--tag <tag>]
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SECTION_HEADING = /^## \[(.+?)\]/
const LINK_REFERENCE = /^\[.+\]: /

/** Returns the body of `## [version]` in the changelog, or null when there is no such section. */
export function changelogSection(changelog, version) {
  const lines = changelog.split('\n')
  const start = lines.findIndex((line) => SECTION_HEADING.exec(line)?.[1] === version)
  if (start === -1) return null
  const body = []
  for (const line of lines.slice(start + 1)) {
    if (SECTION_HEADING.test(line) || LINK_REFERENCE.test(line)) break
    body.push(line)
  }
  return body.join('\n').trim()
}

/**
 * Compares the versions. `schema` and `app` are the two version strings, `changelog` the file contents,
 * and `tag` the release tag when one is pushed. Returns the version and a list of problems (empty when all agree).
 */
export function checkVersions({ schema, app, changelog, tag }) {
  const errors = []
  if (schema !== app) {
    errors.push(
      `packages/schema/package.json has ${schema} but APP_VERSION_NAME in android/gradle.properties is ${app}`,
    )
  }
  if (tag !== undefined) {
    const tagged = tag.replace(/^v/, '')
    if (tagged !== schema) {
      errors.push(`Tag ${tag} does not match packages/schema/package.json (${schema})`)
    }
  }
  const body = changelogSection(changelog, schema)
  if (body === null) {
    errors.push(`CHANGELOG.md has no ## [${schema}] section`)
  } else if (body === '') {
    errors.push(`CHANGELOG.md section ## [${schema}] is empty`)
  }
  return { version: schema, errors }
}

function readVersions(root) {
  const schema = JSON.parse(readFileSync(`${root}/packages/schema/package.json`, 'utf8')).version
  const properties = readFileSync(`${root}/android/gradle.properties`, 'utf8')
  const app = properties.match(/^APP_VERSION_NAME=(.*)$/m)?.[1].trim()
  const changelog = readFileSync(`${root}/CHANGELOG.md`, 'utf8')
  return { schema, app, changelog }
}

function main(argv) {
  const tagIndex = argv.indexOf('--tag')
  const tag = tagIndex === -1 ? undefined : argv[tagIndex + 1]
  if (tagIndex !== -1 && !tag) {
    console.error('--tag needs a value')
    return 2
  }
  const root = fileURLToPath(new URL('..', import.meta.url))
  const { version, errors } = checkVersions({ ...readVersions(root), tag })
  if (errors.length > 0) {
    for (const error of errors) console.error(error)
    return 1
  }
  console.log(`Versions agree: ${version}`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}
