/**
 * @jest-environment node
 */
// The data must never be deleted, only marked as deleted or added to. This
// reads the code that touches Firestore, and the security rules, so that a
// delete cannot slip in unnoticed.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = join(__dirname, '..', '..')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

describe('no deletes', () => {
  const firestoreFiles = sourceFiles(join(root, 'src')).filter((path) => {
    const source = readFileSync(path, 'utf8')
    return (
      source.includes('@google-cloud/firestore') ||
      source.includes('@/lib/firestore') ||
      source.includes("from './firestore'")
    )
  })

  it('finds the code that talks to Firestore', () => {
    expect(firestoreFiles.map((path) => relative(root, path))).toEqual(
      expect.arrayContaining(['src/lib/api.ts', 'src/lib/firestore.ts']),
    )
  })

  it.each(firestoreFiles.map((path) => [relative(root, path), path]))(
    '%s never deletes',
    (_, path) => {
      const source = readFileSync(path, 'utf8')
      expect(source).not.toMatch(/\.delete\s*\(/)
      expect(source).not.toMatch(/recursiveDelete\s*\(/)
      expect(source).not.toMatch(/FieldValue\.delete/)
      expect(source).not.toMatch(/\.set\s*\(/) // would replace a document whole
    },
  )

  it('lets no client read or write the database directly', () => {
    const rules = readFileSync(join(root, 'firestore.rules'), 'utf8')
    expect(rules).toMatch(/allow read, write: if false;/)
    expect(rules).not.toMatch(/if true/)
  })
})
