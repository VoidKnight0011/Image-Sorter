import assert from 'node:assert/strict'
import { matchingDestinationFolders, nextDestinationNumber } from '../lib/sort-utils.ts'

const folders = ['Animemes', 'Nasuverse/Memes', 'Nasuverse/Memes/Fate', 'Other']
const modifiedAt = { Animemes: 10, 'Nasuverse/Memes': 5, 'Nasuverse/Memes/Fate': 20 }
assert.deepEqual(matchingDestinationFolders(folders, modifiedAt, ' memes '), ['Animemes', 'Nasuverse/Memes'])
assert.deepEqual(matchingDestinationFolders(folders, modifiedAt, 'missing'), [])
assert.deepEqual(matchingDestinationFolders(folders, modifiedAt, ''), [])
assert.deepEqual(matchingDestinationFolders(folders, modifiedAt, '   '), [])
const characterFolders = ['Characters/Ryogi Shiki', 'Characters/Ryogi', 'Characters/Shiki', 'Characters/Other']
const characterModifiedAt = { 'Characters/Ryogi Shiki': 10, 'Characters/Ryogi': 30, 'Characters/Shiki': 20 }
assert.deepEqual(matchingDestinationFolders(characterFolders, characterModifiedAt, 'Shiki Ryogi'), ['Characters/Ryogi Shiki'])
assert.deepEqual(matchingDestinationFolders(characterFolders, characterModifiedAt, '  RYOGI   shiki  '), ['Characters/Ryogi Shiki'])
assert.deepEqual(matchingDestinationFolders(characterFolders, characterModifiedAt, 'unknown Shiki'), [])
const duplicateFolders = ['X/Memes', 'X/Memes/inside/Memes', 'X/Memes/inside/Mahoyo', 'Y/Memes']
assert.deepEqual(matchingDestinationFolders(duplicateFolders, { 'X/Memes': 1, 'X/Memes/inside/Memes': 3, 'Y/Memes': 2 }, 'memes'), ['X/Memes/inside/Memes', 'Y/Memes', 'X/Memes'])
assert.deepEqual(matchingDestinationFolders(duplicateFolders, { 'X/Memes': 1, 'X/Memes/inside/Memes': 3, 'Y/Memes': 4 }, 'memes'), ['Y/Memes', 'X/Memes/inside/Memes', 'X/Memes'])
assert.deepEqual(matchingDestinationFolders(duplicateFolders, {}, 'x mahoyo'), ['X/Memes/inside/Mahoyo'])
assert.equal(nextDestinationNumber('Fairy Knight Tristan (Baobhan Sith)', ['Fairy Knight Tristan (Baobhan Sith)_1.jpg', 'Fairy Knight Tristan (Baobhan Sith)_235.PNG', 'Fairy Knight Tristan (Baobhan Sith)_2.gif']), 236)
assert.equal(nextDestinationNumber('A.[B]+ (C)', ['A.[B]+ (C)_2.jpg', 'a.[b]+ (c)_10.webp', 'A.[B]+ (C)_invalid.jpg', 'Different_99.jpg']), 11)
assert.equal(nextDestinationNumber('Empty', []), 1)
console.log('Folder search ranks matching paths by modification time; numbering handles literal special characters and mixed extensions.')
