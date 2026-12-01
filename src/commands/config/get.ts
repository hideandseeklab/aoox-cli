import {Args, Command} from '@oclif/core'

import {parseSettingValue, readSettings, SETTING_KEYS} from '../../lib/config.js'

export default class ConfigGet extends Command {
  static args = {
    key: Args.string({description: `Setting name (${SETTING_KEYS.join(', ')})`, required: true}),
  }
  static description = 'Print the value of a CLI setting'
  static examples = ['<%= config.bin %> <%= command.id %> public-dns-check']

  async run(): Promise<void> {
    const {args} = await this.parse(ConfigGet)
    const check = parseSettingValue(args.key, 'on')
    if ('error' in check) this.error(check.error)

    const settings = await readSettings(this.config.configDir)
    this.log(settings.publicDnsCheck ? 'on' : 'off')
  }
}
