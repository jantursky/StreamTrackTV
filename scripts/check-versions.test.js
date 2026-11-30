import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { changelogSection, checkVersions } from './check-versions.js'

const changelog = `# Changelog

## [Unreleased]

## [1.2.0] - 2026-12-01

### Added

- Something new.

## [1.1.0] - 2026-11-01

### Fixed

- Something older.

## [1.0.0] - 2026-10-01

[1.0.0]: https://example.com/compare
`

describe('checkVersions', () => {
  it('passes when schema, app and changelog agree', () => {
    const result = checkVersions({ schema: '1.2.0', app: '1.2.0', changelog })
    assert.deepEqual(result, { version: '1.2.0', errors: [] })
  })

  it('reports both values when the schema and app versions differ', () => {
    const { errors } = checkVersions({ schema: '1.2.0', app: '1.1.0', changelog })
    assert.equal(errors.length, 1)
    assert.match(errors[0], /1\.2\.0/)
    assert.match(errors[0], /1\.1\.0/)
  })

  it('accepts a tag with or without the v prefix when it names the schema version', () => {
    assert.deepEqual(checkVersions({ schema: '1.2.0', app: '1.2.0', changelog, tag: '1.2.0' }).errors, [])
    assert.deepEqual(checkVersions({ schema: '1.2.0', app: '1.2.0', changelog, tag: 'v1.2.0' }).errors, [])
  })

  it('reports a tag that names another version', () => {
    const { errors } = checkVersions({ schema: '1.2.0', app: '1.2.0', changelog, tag: 'v1.3.0' })
    assert.equal(errors.length, 1)
    assert.match(errors[0], /v1\.3\.0/)
  })

  it('reports a missing changelog section', () => {
    const { errors } = checkVersions({ schema: '1.3.0', app: '1.3.0', changelog })
    assert.deepEqual(errors, ['CHANGELOG.md has no ## [1.3.0] section'])
  })

  it('reports an empty changelog section, one that ends at the next heading', () => {
    const emptyBody = '## [1.2.1] - 2026-12-02\n\n## [1.2.0] - 2026-12-01\n\n- Something.\n'
    const { errors } = checkVersions({ schema: '1.2.1', app: '1.2.1', changelog: emptyBody })
    assert.deepEqual(errors, ['CHANGELOG.md section ## [1.2.1] is empty'])
  })

  it('keeps each section to its own entries', () => {
    assert.deepEqual(checkVersions({ schema: '1.1.0', app: '1.1.0', changelog }).errors, [])
    assert.deepEqual(changelogSection(changelog, '1.1.0'), '### Fixed\n\n- Something older.')
  })

  it('treats a section that ends at a link reference as empty', () => {
    const { errors } = checkVersions({ schema: '1.0.0', app: '1.0.0', changelog })
    assert.deepEqual(errors, ['CHANGELOG.md section ## [1.0.0] is empty'])
  })
})
