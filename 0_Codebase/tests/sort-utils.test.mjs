import assert from 'node:assert/strict'
import { matchingDestinationFolders, nextDestinationNumber } from '../lib/sort-utils.ts'

const folders = ['Animemes', 'Nasuverse/Memes', 'Nasuverse/Memes/Fate', 'Other']
const modifiedAt = { Animemes: 10, 'Nasuverse/Memes': 5, 'Nasuverse/Memes/Fate': 20 }
assert.deepEqual(matchingDestinationFolders(folders, modifiedAt, ' memes '), ['Nasuverse/Memes/Fate', 'Animemes', 'Nasuverse/Memes'])
assert.deepEqual(matchingDestinationFolders(folders, modifiedAt, 'missing'), [])
assert.deepEqual(matchingDestinationFolders(folders, modifiedAt, ''), [])
assert.deepEqual(matchingDestinationFolders(folders, modifiedAt, '   '), [])
const characterFolders = ['Characters/Ryogi Shiki', 'Characters/Ryogi', 'Characters/Shiki', 'Characters/Other']
const characterModifiedAt = { 'Characters/Ryogi Shiki': 10, 'Characters/Ryogi': 30, 'Characters/Shiki': 20 }
const eitherCharacter = ['Characters/Ryogi', 'Characters/Shiki', 'Characters/Ryogi Shiki']
assert.deepEqual(matchingDestinationFolders(characterFolders, characterModifiedAt, 'Shiki Ryogi'), eitherCharacter)
assert.deepEqual(matchingDestinationFolders(characterFolders, characterModifiedAt, '  RYOGI   shiki  '), eitherCharacter)
assert.deepEqual(matchingDestinationFolders(characterFolders, characterModifiedAt, 'unknown Shiki'), ['Characters/Shiki', 'Characters/Ryogi Shiki'])
assert.equal(nextDestinationNumber('Fairy Knight Tristan (Baobhan Sith)', ['Fairy Knight Tristan (Baobhan Sith)_1.jpg', 'Fairy Knight Tristan (Baobhan Sith)_235.PNG', 'Fairy Knight Tristan (Baobhan Sith)_2.gif']), 236)
assert.equal(nextDestinationNumber('A.[B]+ (C)', ['A.[B]+ (C)_2.jpg', 'a.[b]+ (c)_10.webp', 'A.[B]+ (C)_invalid.jpg', 'Different_99.jpg']), 11)
assert.equal(nextDestinationNumber('Empty', []), 1)
console.log('Folder search ranks matching paths by modification time; numbering handles literal special characters and mixed extensions.')
