import {Args, Command} from '@oclif/core'

import {parseSettingValue, writeSettings} from '../../lib/config.js'
import {successLine} from '../../lib/style.js'

export default class ConfigSet extends Command {
  static args = {
    key: Args.string({description: 'Setting name (public-dns-check)', required: true}),
    value: Args.string({description: 'on or off', required: true}),
  }
  static description = 'Change a CLI setting (stored next to your login in the CLI config file)'
  static examples = ['<%= config.bin %> <%= command.id %> public-dns-check off']

  async run(): Promise<void> {
    const {args} = await this.parse(ConfigSet)
    const parsed = parseSettingValue(args.key, args.value)
    if ('error' in parsed) this.error(parsed.error)

    await writeSettings(this.config.configDir, parsed)
    this.log(successLine(`${args.key} is now ${parsed.publicDnsCheck ? 'on' : 'off'}`))
  }
}
