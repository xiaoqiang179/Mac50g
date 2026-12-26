// Reviewer data stays outside the agent, scorer, device host and permission checks.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { suiteCards } from './score.mjs'

const rows = file => readFileSync(new URL(file, import.meta.url), 'utf8').trim().split(/\r?\n/).map(JSON.parse)
const text = value => typeof value === 'string' && value.trim() && !/\p{Script=Han}/u.test(value)

export function englishPath(original, notes) {
  const valid = (object, fields) => object && Object.keys(object).sort().join(',') === fields
  if (!valid(notes, 'id,note,source,turns') || notes.id !== original.id ||
      !text(notes.note) || !text(notes.source) || !Array.isArray(notes.turns) ||
      notes.turns.length !== original.turns.length) throw Error('Invalid English path for ' + original.id)
  const turns = original.turns.map((turn, index) => {
    const entry = notes.turns[index]
    if (!valid(entry, 'check,path') || !text(entry.check) || !Array.isArray(entry.path) ||
        !entry.path.every(text) || entry.path.length !== turn.path.length) {
      throw Error('Invalid English checkpoint for ' + original.id + ' turn ' + (index + 1))
    }
    // Only these two fields may vary by language. Keep empty segments and zero counts.
    return { ...turn, path: entry.path, check: entry.check }
  })
  return { ...original, note: notes.note, source: notes.source, turns }
}

export function references() {
  const cards = suffix => new Map(['full', 'sim'].flatMap(group => [...suiteCards(group + suffix).cases]))
  const originals = cards('')
  const translations = cards('-en')
  const paths = rows('paths.jsonl')
  const notes = rows('paths-en.jsonl')
  if (paths.length !== originals.size || notes.length !== paths.length ||
      new Set(paths.map(path => path.id)).size !== paths.length) throw Error('Missing or duplicate reference paths')
  return paths.map((path, i) => {
    const { id, turns } = path
    const card = originals.get(id)
    const translated = translations.get(id)
    if (card?.prompts.length !== turns.length || translated?.prompts.length !== turns.length) {
      throw Error('Missing or mismatched reference turns for ' + id)
    }
    return { id, en: { card: translated, path: englishPath(path, notes[i]) }, 'zh-Hans': { card, path } }
  })
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [id, ...extra] = process.argv.slice(2)
  const row = references().find(item => item.id === id)
  if (!row || extra.length) {
    console.error('Usage: node tools/evals/reference-paths.mjs CASE_ID')
    process.exitCode = 1
  } else console.log(JSON.stringify(row.en, null, 2))
}
