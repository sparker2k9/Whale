import { describe, expect, it } from 'vitest'
import { journalSubmission, WHALE_SEND, PERSON_SEND } from './bot-journal-submission.test-fixture'
import { personSendsOf } from './bot-typed-in-whale'

// Hardcoded: `whale:q` is the journal item a send with client id `q` echoes as.
describe('a send read for the item it became', () => {
  it('is the earliest send naming it, by provider id or client key alike', () => {
    const adopted = { clientMessageId: 'a', providerItemId: 'whale:q' }
    const keyed = { clientMessageId: 'q' }
    expect(
      personSendsOf([
        journalSubmission({ ...adopted, ...WHALE_SEND }),
        journalSubmission({ ...keyed, ...PERSON_SEND })
      ])('whale:q')
    ).toBe(false)
    expect(
      personSendsOf([
        journalSubmission({ ...adopted, ...PERSON_SEND, queuedMessageId: 'card-1' }),
        journalSubmission({ ...keyed, ...PERSON_SEND })
      ])('whale:q')
    ).toBe(false)
    expect(
      personSendsOf([
        journalSubmission({ ...adopted, ...PERSON_SEND }),
        journalSubmission({ ...keyed, ...PERSON_SEND, queuedMessageId: 'card-1' })
      ])('whale:q')
    ).toBe(true)
  })

  it('finds a send by the item its client id echoes as, before any provider id names it', () => {
    expect(
      personSendsOf([journalSubmission({ clientMessageId: 'q', ...PERSON_SEND })])('whale:q')
    ).toBe(true)
    expect(
      personSendsOf([
        journalSubmission({ clientMessageId: 'q', ...WHALE_SEND }),
        journalSubmission({ clientMessageId: 'a', providerItemId: 'whale:q', ...PERSON_SEND })
      ])('whale:q')
    ).toBe(false)
  })

  it('reads a send from an older host that named no sender by who sent it there', () => {
    expect(
      personSendsOf([journalSubmission({ clientMessageId: 'q', origin: 'client' })])('whale:q')
    ).toBe(true)
    expect(
      personSendsOf([
        journalSubmission({ clientMessageId: 'q', origin: 'client', source: { kind: 'agent' } })
      ])('whale:q')
    ).toBe(false)
  })

  it('takes an empty provider id as an id', () => {
    const sends = personSendsOf([
      journalSubmission({ clientMessageId: 'a', providerItemId: '', ...PERSON_SEND }),
      journalSubmission({ clientMessageId: 'b', providerItemId: '', ...WHALE_SEND })
    ])
    expect(sends('')).toBe(true)
  })
})
