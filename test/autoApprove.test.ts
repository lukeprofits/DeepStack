import { describe, expect, it } from 'vitest'
import { pickApproval } from '../src/server/autoApprove'

const screen = (...l: string[]) => ['', 'some earlier output', '', ...l, '']

describe('pickApproval', () => {
  it('picks "don\'t ask again" on a bash permission', () => {
    expect(
      pickApproval(
        screen(
          ' Bash command',
          '   npm run test',
          ' Do you want to proceed?',
          ' ❯ 1. Yes',
          "   2. Yes, and don't ask again for npm run test commands in /repo",
          '   3. No, and tell Claude what to do differently (esc)'
        )
      )
    ).toBe('2')
  })

  it('picks "allow all edits" on an edit permission', () => {
    expect(
      pickApproval(
        screen(
          ' Do you want to make this edit to foo.ts?',
          ' ❯ 1. Yes',
          '   2. Yes, allow all edits during this session (shift+tab)',
          '   3. No, and tell Claude what to do differently (esc)'
        )
      )
    ).toBe('2')
  })

  it('picks plain Yes when there is no always option', () => {
    expect(pickApproval(screen(' Do you want to proceed?', ' ❯ 1. Yes', '   2. No'))).toBe('1')
  })

  it('handles a boxed prompt', () => {
    expect(pickApproval(screen('│ Do you want to proceed?   │', '│ ❯ 1. Yes                  │', '│   2. No                   │'))).toBe('1')
  })

  it('leaves a question with its own answers alone', () => {
    expect(pickApproval(screen(' Which library?', ' ❯ 1. React', '   2. Vue', '   3. Type something.'))).toBeNull()
  })

  it('leaves a yes/no question that also takes typed answers alone', () => {
    expect(pickApproval(screen(' Ship it?', ' ❯ 1. Yes', '   2. No', '   3. Type something.'))).toBeNull()
  })

  it('leaves the plan review alone', () => {
    expect(
      pickApproval(
        screen(' Would you like to proceed?', ' ❯ 1. Yes, and auto-accept edits', '   2. Yes, manually approve edits', '   3. No, keep planning')
      )
    ).toBeNull()
  })

  it('approves a Bash ask-rule prompt in auto mode', () => {
    expect(
      pickApproval(
        screen(
          ' Part of this command (a variable) cannot be checked in advance',
          ' Ask rule Bash(rm:*) overrides auto mode for this command.',
          ' /permissions to let auto mode decide',
          '',
          ' Do you want to proceed?',
          ' ❯ 1. Yes',
          '   2. No',
          '',
          ' Esc to cancel · Tab to amend'
        )
      )
    ).toBe('1')
  })

  it('ignores a screen with no menu', () => {
    expect(pickApproval(screen('> type your answer here'))).toBeNull()
  })
})
