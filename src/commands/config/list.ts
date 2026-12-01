import {Command} from '@oclif/core'

import {readSettings} from '../../lib/config.js'

export default class ConfigList extends Command {
  static description = 'List CLI settings and their values (never prints tokens)'
  static examples = ['<%= config.bin %> <%= command.id %>']

  async run(): Promise<void> {
    const settings = await readSettings(this.config.configDir)
    this.log(`public-dns-check  ${settings.publicDnsCheck ? 'on' : 'off'}`)
  }
}
