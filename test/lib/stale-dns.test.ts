import {expect} from 'chai'

import {checkPublicDns, compareAddresses} from '../../src/lib/stale-dns.js'

const never = () => new Promise<string[]>(() => {})

describe('stale-dns', () => {
  describe('compareAddresses', () => {
    it('is stale when the sets share no address', () => {
      expect(compareAddresses(['104.21.1.1'], ['203.0.113.10']).stale).to.equal(true)
    })

    it('is not stale on any overlap', () => {
      expect(compareAddresses(['1.1.1.1', '2.2.2.2'], ['2.2.2.2', '3.3.3.3']).stale).to.equal(false)
    })

    it('is never stale when one side is empty', () => {
      expect(compareAddresses([], ['1.1.1.1']).stale).to.equal(false)
      expect(compareAddresses(['1.1.1.1'], []).stale).to.equal(false)
      expect(compareAddresses([], []).stale).to.equal(false)
    })

    it('handles v4 + v6 mixes and case', () => {
      expect(compareAddresses(['1.1.1.1', '2606:4700::1'], ['2606:4700::1']).stale).to.equal(false)
      expect(compareAddresses(['2606:4700::A'], ['2606:4700::a']).stale).to.equal(false)
      expect(compareAddresses(['1.1.1.1'], ['2606:4700::1']).stale).to.equal(true)
    })
  })

  describe('checkPublicDns', () => {
    it('does not query for IP literals or localhost', async () => {
      let calls = 0
      const deps = {
        async local() {
          calls++
          return []
        },
        async public() {
          calls++
          return []
        },
      }
      expect(await checkPublicDns('127.0.0.1', deps)).to.equal(null)
      expect(await checkPublicDns('::1', deps)).to.equal(null)
      expect(await checkPublicDns('localhost', deps)).to.equal(null)
      expect(calls).to.equal(0)
    })

    it('compares the two resolvers', async () => {
      const r = await checkPublicDns('reg.example.com', {local: async () => ['1.1.1.2'], public: async () => ['9.9.9.9']})
      expect(r?.stale).to.equal(true)
      expect(r?.local).to.deep.equal(['1.1.1.2'])
    })

    it('never throws and treats failures as not stale', async () => {
      const r = await checkPublicDns('reg.example.com', {
        async local() {
          throw new Error('ENOTFOUND')
        },
        public: async () => ['9.9.9.9'],
      })
      expect(r).to.deep.equal({local: [], public: ['9.9.9.9'], stale: false})
    })

    it('gives up after the budget', async () => {
      const r = await checkPublicDns('reg.example.com', {local: never, public: never}, 20)
      expect(r?.stale).to.equal(false)
    })
  })
})
